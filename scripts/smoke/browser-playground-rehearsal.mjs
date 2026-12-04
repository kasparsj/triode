import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium, firefox } from "playwright";

const browserName = process.argv.includes("--firefox") ? "firefox" : "chromium";
const browser = await (browserName === "firefox" ? firefox : chromium).launch(
  browserName === "chromium" ? { channel: "chrome" } : { firefoxUserPrefs: { "dom.webgpu.enabled": false, "webgl.force-enabled": true } },
);
const page = await browser.newPage({ viewport: { width: 1280, height: 980 } });
const url = process.env.TRIODE_PLAYGROUND_URL ?? "http://127.0.0.1:8773/playground/";
const evidence = process.env.TRIODE_REHEARSAL_OUTPUT ?? ".omx/evidence/triode-playground-r3f";
await mkdir(evidence, { recursive: true });
await page.addInitScript(() => {
  window.observeTriodePlayground = (runtime, host) => {
    let frame = 0;
    const tick = runtime.tick.bind(runtime);
    const { canvas, synth, o } = runtime;
    const rendering = runtime.rendering;
    const sample = document.createElement('canvas');
    sample.width = sample.height = 1;
    const context = sample.getContext('2d', { willReadFrequently: true });
    context.globalCompositeOperation = 'copy';
    let samples;
    const published = new Map();
    runtime.tick = (dt) => {
      tick(dt);
      frame++;
      samples = [0.12, 0.5].map((fraction) => {
        context.drawImage(canvas, Math.round(canvas.width * fraction), Math.round(canvas.height * (1 - fraction)),
          1, 1, 0, 0, 1, 1);
        return Array.from(context.getImageData(0, 0, 1, 1).data);
      });
    };
    window.rehearsalState = () => {
      return {
        frame, time: synth.time, samples,
        size: [canvas.width, canvas.height], display: runtime.output.label,
        scene: host.inspect(synth.o2),
        targets: o.map(({ history }) => [history.read.texture.uuid, history.write.texture.uuid].sort()),
        renderer: rendering,
      };
    };
    const run = host.run;
    host.run = (...args) => run(...args).then((id) => {
      published.set(id, window.rehearsalState());
      return id;
    });
    window.rehearsalPublication = (id) => published.get(id);
  };
});

try {
  await page.goto(url);
  const status = page.locator("#status");
  const editor = page.getByLabel("Scene cue");
  const state = () => page.evaluate(() => window.rehearsalState());
  const waitStatus = (message) => page.waitForFunction(
    (text) => document.querySelector("#status").textContent.includes(text), message,
  );
  await waitStatus("Scene committed");
  const bundle = await page.locator('script[type="module"]').getAttribute("src");
  const js = await (await page.request.get(new URL(bundle, page.url()).href)).body();
  // This rehearsal needs a foreground on o2 regardless of the default preset.
  const material = "osc().rotateDeg(noise(1).mult(45))";
  const starter = `const cube = React.createRef();
renderScene(<>
  <ambientLight intensity={0.65} />
  <directionalLight position={[2, 3, 4]} intensity={0.9} />
  <mesh ref={cube}>
    <boxGeometry />
    <TriodeMaterial signal={${material}} lighting="phong" />
  </mesh>
  <Spin target={cube} y={0.8} />
</>, o2, { clearAlpha: 0, controls: true });`;
  const previous = await status.textContent();
  await editor.fill(starter);
  await editor.press("Control+Shift+Enter");
  await page.waitForFunction((before) => {
    const text = document.querySelector("#status").textContent;
    return text.startsWith("Scene committed") && text !== before;
  }, previous);
  const start = Date.now();
  const initial = await state();
  assert.equal(new Set(initial.targets.flat()).size, 8);
  assert.ok(initial.scene.mesh);
  const records = [];
  async function at(second) {
    const remaining = start + second * 1000 - Date.now();
    if (remaining > 0) await page.waitForTimeout(remaining);
  }
  async function cue(second, label, source, expected = "Scene committed", verify = () => {}) {
    await at(second);
    await editor.fill(source);
    const before = await state();
    const initiated = Date.now() - start;
    await editor.press("Control+Shift+Enter");
    await waitStatus(expected);
    if (expected === "Parse:") {
      await page.waitForFunction((startFrame) => window.rehearsalState().frame > startFrame + 2, before.frame);
    }
    const message = await status.textContent();
    const commit = Number(message.match(/Scene committed \((\d+)\)/)?.[1]);
    const after = Number.isFinite(commit)
      ? await page.evaluate((id) => window.rehearsalPublication(id), commit)
      : await state();
    assert.ok(after.frame > before.frame);
    verify(before, after);
    records.push({
      label, initiated, observed: Date.now() - start, status: message,
      firstPresentedFrame: Number.isFinite(commit) ? after.frame : null, before, after,
    });
  }

  await cue(0, "Moving background", "osc(12, 0.1).modulate(noise(3), 0.15).out(o1); render(o1);",
    "Scene committed", (_, after) => assert.equal(after.display, "o1"));
  await cue(10, "Audience palette input 7", "osc(7, 0.12).color(0.2, 0.5, 0.95).out(o1);",
    "Scene committed", (_, after) => assert.equal(after.display, "o1"));
  await cue(20, "Material edit", starter.replace(material, "src(o1).color(0.8, 1, 0.4)"),
    "Scene committed", (before, after) => assert.equal(after.scene.mesh, before.scene.mesh));
  await cue(30, "Foreground composite with trails",
    "src(o1).layer(src(o2)).blend(src(o0), 0.15).out(o0); render(o0);",
    "Scene committed", (_, after) => assert.equal(after.display, "o0"));
  await cue(40, "Motion edit", starter.replace("y={0.8}", "y={1.4}"),
    "Scene committed", (before, after) => {
      assert.equal(after.scene.mesh, before.scene.mesh);
      assert.ok(after.scene.rotation > before.scene.rotation);
    });
  await cue(50, "Broken JSX", "// @cue writes=o2\nrenderScene(<mesh>, o2);", "Parse:", (before, after) => {
    assert.equal(after.scene.commit, before.scene.commit);
    assert.equal(after.scene.mesh, before.scene.mesh);
    assert.ok(after.time > before.time);
  });
  await page.screenshot({ path: path.join(evidence, "rehearsal-" + browserName + "-broken.png") });
  await at(60);
  await page.evaluate(() => {
    window.rehearsalGate = new Promise((resolve) => { window.releaseRehearsal = resolve; });
  });
  await editor.fill("await window.rehearsalGate;\n" + starter);
  await editor.press("Control+Shift+Enter");
  await waitStatus("Preparing cue");
  await cue(65, "Newer overlapping take", starter.replace("y={0.8}", "y={1.8}"),
    "Scene committed", (before, after) => assert.equal(after.scene.mesh, before.scene.mesh));
  const newest = await state();
  await page.evaluate(() => window.releaseRehearsal());
  await at(75);
  assert.equal((await state()).scene.commit, newest.scene.commit);
  await cue(85, "Prepared ending", "solid(0.03, 0.04, 0.18).out(o1); render(o1);",
    "Scene committed", (_, after) => {
      assert.equal(after.display, "o1");
      assert.ok(after.samples.every(([r, g, b]) => b > g && g > r), JSON.stringify(after.samples));
    });
  await page.screenshot({ path: path.join(evidence, "rehearsal-" + browserName + "-ending.png") });
  await at(90);
  const ending = await state();
  assert.deepEqual(ending.targets, initial.targets);
  assert.equal(ending.scene.mesh, initial.scene.mesh);
  assert.equal(ending.scene.camera, initial.scene.camera);
  assert.equal(records.length, 8);
  console.log(JSON.stringify({
    browserName, version: browser.version(), bundle,
    sha256: createHash("sha256").update(js).digest("hex"),
    elapsedMs: Date.now() - start, initial, ending, records, staleCommit: false,
  }, null, 2));
} finally {
  await browser.close();
}

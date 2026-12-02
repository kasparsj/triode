import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const directory = process.env.TRIODE_REHEARSAL_OUTPUT ?? ".omx/evidence/mesh-motion";
const base = process.env.TRIODE_PLAYGROUND_URL ?? "http://127.0.0.1:8773/playground/";
await mkdir(directory, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.00001, `${a} vs ${b}`);

async function rehearse(backend, preset) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
  await page.addInitScript(() => {
    window.observeTriodePlayground = (runtime, host) => {
      const tick = runtime.tick.bind(runtime);
      const mixIds = new WeakMap();
      let nextMixId = 0;
      runtime.tick = () => tick(0);
      window.motionSample = frames => {
        for (let i = 0; i < frames; i++) tick(1000 / 60);
        tick(0);
        const [mix, scene] = runtime.o;
        if (!mixIds.has(mix.passes)) mixIds.set(mix.passes, ++nextMixId);
        const pass = scene.passes[0];
        const group = pass.scene.children.find(object => object.isGroup);
        const canvas = document.createElement("canvas");
        canvas.width = runtime.canvas.width;
        canvas.height = runtime.canvas.height;
        canvas.getContext("2d").drawImage(runtime.canvas, 0, 0);
        return { renderer: runtime.rendering, scene: host.inspect(scene).commit, group: group.uuid,
          mix: mixIds.get(mix.passes), display: runtime.output.label,
          pose: [...pass.camera.position.toArray(), ...pass.camera.quaternion.toArray()], camera: pass.camera.uuid,
          x: group.rotation.x, y: group.rotation.y, size: group.scale.x, time: runtime.synth.time,
          image: canvas.toDataURL("image/png").split(",")[1] };
      };
    };
  });
  const url = new URL(base);
  url.searchParams.set("example", preset + "-jsx");
  if (backend === "webgl2") url.searchParams.set("backend", backend);
  await page.goto(url.href);
  const editor = page.getByLabel("Scene cue");
  const status = page.locator("#status");
  await page.waitForFunction(() => document.querySelector("#status").textContent.startsWith("Scene committed"));
  let source = await editor.inputValue();
  const records = {};
  async function sample(label, frames = 0) {
    const { image, ...state } = await page.evaluate(n => window.motionSample(n), frames);
    const png = Buffer.from(image, "base64");
    state.pixels = createHash("sha256").update(png).digest("hex");
    await writeFile(path.join(directory, [preset, backend, label].join("-") + ".png"), png);
    records[label] = state;
    assert.equal(state.renderer.backend, backend);
    if (backend === "webgpu") assert.equal(state.renderer.adapter.isFallbackAdapter, false);
    return state;
  }
  async function run(next, marker, rejected = false) {
    source = next;
    await editor.fill(source);
    const at = source.indexOf(marker);
    assert.ok(at >= 0, marker);
    await editor.evaluate((field, at) => field.setSelectionRange(at, at), at);
    const before = await status.textContent();
    await editor.press("Alt+Enter");
    await page.waitForFunction(({ before, rejected }) => {
      const text = document.querySelector("#status").textContent;
      return text !== before && (rejected ? text.includes("motion rehearsal error") : text.startsWith("Scene committed"));
    }, { before, rejected }, { timeout: 8000 }).catch(async error => { throw new Error(await status.textContent(), { cause: error }); });
  }
  const spin = page.getByRole("slider", { name: "Spin", exact: true });
  const initialRate = Number(await spin.inputValue()) * 60;
  const initial = await sample("initial");
  const running = await sample("running", 24);
  near(running.y - initial.y, initialRate * .4);
  assert.notEqual(initial.pixels, running.pixels);
  await spin.press("Home");
  const stopped = await sample("stopped", 12);
  near(stopped.y, running.y);
  assert.equal(stopped.scene, running.scene);
  const box = await page.locator("#playground-canvas").boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 32, box.y + box.height / 2 + 12, { steps: 4 });
  await page.mouse.up();
  await spin.press("ArrowRight");
  const resumedRate = Number(await spin.inputValue()) * 60;
  assert.ok(resumedRate > 0);
  const turned = await sample("camera", 3);
  near(turned.y - stopped.y, resumedRate * 3 / 60);
  assert.notDeepEqual(turned.pose, stopped.pose);
  const torus = preset === "torus-pulse";
  const formula = torus ? "pulse() * Math.sin" : "* 0.25";
  assert.ok(source.includes(formula));
  await run(source.replace(formula, torus ? "2 * pulse() * Math.sin" : "* 0.5"), "<Motion");
  const edited = await sample("edited");
  near(edited.y, turned.y);
  near(torus ? edited.size - 1 : edited.x, 2 * (torus ? turned.size - 1 : turned.x));
  assert.equal(edited.camera, turned.camera);
  edited.pose.forEach((v, i) => near(v, turned.pose[i]));
  assert.equal(edited.mix, turned.mix);
  assert.notEqual(edited.scene, turned.scene);
  near(edited.time, turned.time);
  const moving = await sample("edited-moving", 12);
  near(moving.y - edited.y, resumedRate * .2);
  await run(source.replace("src(o1).out(o0)", "src(o1).kaleid(3).out(o0)"), "kaleid(3)");
  const mixed = await sample("mix");
  assert.notEqual(mixed.mix, edited.mix);
  assert.equal(mixed.group, edited.group);
  assert.equal(mixed.display, "o0");
  near(mixed.time, moving.time);
  near(mixed.y, moving.y);
  assert.notEqual(mixed.pixels, moving.pixels);
  const mixing = await sample("mix-moving", 12);
  near(mixing.y - mixed.y, resumedRate * .2);
  for (const [from, to] of [["o0", "o1"], ["o1", "o0"]]) {
    const display = "render(" + to + ")";
    await run(source.replace("render(" + from + ")", display), display);
    const switched = await sample("display-" + to);
    near(switched.time, mixing.time);
    near(switched.y, mixing.y);
    assert.equal(switched.display, to);
    assert.equal(switched.group, mixing.group);
    assert.equal(switched.scene, mixing.scene);
    assert.equal(switched.mix, mixing.mix);
    assert.equal(switched.camera, mixing.camera);
    assert.deepEqual(switched.pose, mixing.pose);
    assert.notEqual(switched.pixels, from === "o0" ? mixing.pixels : records["display-o1"].pixels);
  }
  await spin.press("ArrowRight");
  const rate = Number(await spin.inputValue()) * 60;
  assert.ok(rate > 0);
  await run(source.replace("spin() * 60", '(() => { throw Error("motion rehearsal error") })()'), "<Motion", true);
  const rejected = await sample("rejected");
  near(rejected.y, mixing.y);
  assert.equal(rejected.group, mixed.group);
  assert.equal(rejected.mix, mixed.mix);
  assert.deepEqual(rejected.pose, mixed.pose);
  const continued = await sample("continued", 30);
  near(continued.y - rejected.y, rate / 2);
  assert.notEqual(continued.pixels, rejected.pixels);
  await spin.press("Home");
  near((await sample("restopped", 12)).y, continued.y);
  await writeFile(path.join(directory, preset + "-" + backend + ".json"), JSON.stringify(records, null, 2));
  console.log(preset, backend, "passed");
  await page.close();
}

try {
  for (const backend of ["webgpu", "webgl2"]) {
    for (const preset of ["torus-pulse", "orbit-cluster"]) await rehearse(backend, preset);
  }
} finally {
  await browser.close();
}

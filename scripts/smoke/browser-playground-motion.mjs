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
      const passIds = new WeakMap();
      let nextPassId = 0;
      const run = host.run;
      let failReplacement = false;
      window.failNextMotionReplacement = () => { failReplacement = true; };
      window.waitForMotionEdit = () => new Promise(resolve => { window.releaseMotionEdit = resolve; });
      host.run = (lease, evaluate, options) => {
        if (!failReplacement) return run(lease, evaluate, options).catch(error => {
          if (error.message.includes("previous motion preset")) window.rejectedStaleMotionEdit = true;
          throw error;
        });
        failReplacement = false;
        return run(lease, scope => {
          const render = scope.renderScene;
          scope.renderScene = (_, output, settings) => render(scope.React.createElement(function FailedReplacement() {
            scope.useFrame(() => { throw Error("replacement rehearsal error"); });
            return null;
          }), output, settings);
          return evaluate(scope);
        }, options);
      };
      let previousCamera;
      const pose = camera => camera && [...camera.position.toArray(), ...camera.quaternion.toArray()];
      const identify = passes => {
        if (!passIds.has(passes)) passIds.set(passes, ++nextPassId);
        return passIds.get(passes);
      };
      runtime.tick = () => tick(0);
      window.motionSample = frames => {
        for (let i = 0; i < frames; i++) tick(1000 / 60);
        tick(0);
        const [mix, scene] = runtime.o;
        const camera = scene.passes[0]?.camera;
        const group = scene.passes[0]?.scene?.children.find(object => object.isGroup);
        if (group) previousCamera = camera;
        const canvas = document.createElement("canvas");
        canvas.width = runtime.canvas.width;
        canvas.height = runtime.canvas.height;
        canvas.getContext("2d").drawImage(runtime.canvas, 0, 0);
        return { renderer: runtime.rendering, scene: host.inspect(scene).commit, group: group?.uuid,
          mix: identify(mix.passes), display: runtime.output.label,
          pose: pose(camera), camera: camera?.uuid,
          x: group?.rotation.x, y: group?.rotation.y, size: group?.scale.x, time: runtime.synth.time,
          outputPasses: scene.passes.length, outputGraph: identify(scene.passes),
          previousPose: pose(previousCamera), mixPose: pose(mix.passes[0]?.camera),
          image: canvas.toDataURL("image/png").split(",")[1] };
      };
    };
  });
  const url = new URL(base);
  url.searchParams.set("example", preset + "-jsx");
  if (backend === "webgl2") url.searchParams.set("backend", backend);
  await page.goto(url.href);
  page.on("dialog", dialog => dialog.accept());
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
  async function submit(next, marker) {
    source = next;
    await editor.fill(source);
    const at = source.indexOf(marker);
    assert.ok(at >= 0, marker);
    await editor.evaluate((field, at) => field.setSelectionRange(at, at), at);
    const before = await status.textContent();
    await editor.press("Alt+Enter");
    return before;
  }
  async function run(next, marker, rejected = false) {
    const before = await submit(next, marker);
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
  const workingSource = source;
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
  const picker = page.getByRole("combobox", { name: "Example", exact: true });
  async function publish(action, expected = "Scene committed") {
    const before = await status.textContent();
    await action();
    await page.waitForFunction(({ before, expected }) => {
      const text = document.querySelector("#status").textContent;
      return text !== before && text.includes(expected);
    }, { before, expected });
  }
  const boxId = "textured-box-jsx";
  await spin.press("ArrowRight");
  await run(workingSource.replace(torus ? "2 * pulse() * Math.sin" : "* 0.5",
    torus ? "0.5 * pulse() * Math.sin" : "* 0.125"), "<Motion");
  const owned = await sample("picker-edited", 6);
  assert.notEqual(owned.scene, continued.scene);
  assert.ok(owned.y > continued.y);
  await page.evaluate(() => window.failNextMotionReplacement());
  await publish(() => picker.selectOption(boxId), "replacement rehearsal error");
  const failed = await sample("picker-rejected", 6);
  assert.equal(failed.scene, owned.scene);
  assert.equal(failed.outputGraph, owned.outputGraph);
  assert.ok(failed.y > owned.y);

  // The rejected selection already changed the picker to Box. Reset runs its stock cue again.
  await publish(() => page.getByRole("button", { name: "Reset sketch", exact: true }).click());
  const replaced = await sample("picker-replaced");
  assert.equal(replaced.scene, undefined);
  assert.equal(replaced.outputPasses, 0);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 25, box.y + box.height / 2 + 20, { steps: 4 });
  await page.mouse.up();
  const dragged = await sample("picker-dragged", 3);
  assert.deepEqual(dragged.previousPose, replaced.previousPose);
  assert.notDeepEqual(dragged.mixPose, replaced.mixPose);

  await publish(() => picker.selectOption(preset + "-jsx"));
  const deferred = "await window.waitForMotionEdit();\n" + await editor.inputValue();
  await submit(deferred, "waitForMotionEdit");
  await page.waitForFunction(() => window.releaseMotionEdit);
  await publish(() => picker.selectOption(boxId));
  const pending = await sample("picker-pending-retired");
  assert.equal(pending.outputPasses, 0);
  await page.evaluate(() => window.releaseMotionEdit());
  await page.waitForFunction(() => window.rejectedStaleMotionEdit);
  const stale = await sample("picker-stale-edit-rejected");
  assert.equal(stale.outputPasses, 0);
  assert.equal(stale.mix, pending.mix);

  await publish(() => picker.selectOption(preset + "-jsx"));
  const disjoint = "solid(0.2, 0.1, 0.3).out(o1);";
  await run(disjoint, disjoint);
  const independent = await sample("picker-independent");
  assert.equal(independent.outputPasses, 1);
  await publish(() => picker.selectOption(boxId));
  const preserved = await sample("picker-preserved");
  assert.equal(preserved.outputGraph, independent.outputGraph);
  assert.equal(preserved.outputPasses, 1);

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

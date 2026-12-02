import { Buffer } from "node:buffer";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const directory = process.env.TRIODE_REHEARSAL_OUTPUT ?? ".omx/evidence/playable-drawing";
const base = process.env.TRIODE_PLAYGROUND_URL ?? "http://127.0.0.1:8773/playground/";
await mkdir(directory, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });

async function rehearse(backend) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
  await page.addInitScript(() => {
    window.observeTriodePlayground = (runtime, host) => {
      const tick = runtime.tick.bind(runtime);
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d", { willReadFrequently: true });
      const ids = new WeakMap();
      let next = 0;
      const masks = new Map();
      runtime.tick = () => {
        if (!document.querySelector("#status").textContent.startsWith("Scene committed")) tick(0);
      };
      window.recordDrawing = (label, reference, frames, delta) => {
        for (let i = 0; i < frames; i++) tick(delta);
        canvas.width = runtime.canvas.width;
        canvas.height = runtime.canvas.height;
        context.drawImage(runtime.canvas, 0, 0);
        const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
        const mask = new Uint8Array(data.length / 4);
        const previous = masks.get(reference);
        let visible = 0, different = 0, retained = 0, retainedEnergy = 0;
        for (let i = 0; i < mask.length; i++) {
          const offset = i * 4;
          const value = Math.max(data[offset], data[offset + 1], data[offset + 2]);
          mask[i] = Number(value > 12);
          visible += mask[i];
          if (previous) {
            different += Number(mask[i] !== previous[i]);
            if (previous[i]) { retained += mask[i]; retainedEnergy += value; }
          }
        }
        masks.set(label, mask);
        const passes = runtime.o.map(output => {
          if (!ids.has(output.passes)) ids.set(output.passes, ++next);
          return ids.get(output.passes);
        });
        return { visible, different, retained, retainedEnergy, passes, scene: host.inspect(runtime.o[1]).commit,
          time: runtime.synth.time, renderer: runtime.rendering, png: canvas.toDataURL("image/png").split(",")[1] };
      };
    };
  });
  const url = new URL(base);
  url.searchParams.set("example", "polygon-rings-jsx");
  if (backend === "webgl2") url.searchParams.set("backend", backend);
  await page.goto(url.href);
  await page.waitForFunction(() => window.recordDrawing);
  const editor = page.getByLabel("Scene cue");
  const status = page.locator("#status");
  const original = await editor.inputValue();
  assert.ok(original.includes('draw("loop", 3'));
  let source = original;
  const records = {};
  async function run(next, marker, gesture = "Alt+Enter", invalid = false) {
    source = next;
    await editor.fill(source);
    const caret = source.indexOf(marker);
    assert.ok(caret >= 0);
    await editor.evaluate((field, at) => field.setSelectionRange(at, at), caret);
    const before = await status.textContent();
    const revision = await status.getAttribute("data-source-revision");
    await editor.press(gesture);
    await page.waitForFunction(({ before, revision, invalid }) => {
      const status = document.querySelector("#status");
      const message = status.textContent;
      const changed = message !== before || status.getAttribute("data-source-revision") !== revision;
      return changed && (invalid ? /^(Evaluation|Draw|Runtime|Prepare|Parse):/.test(message) : message.startsWith("Scene committed"));
    }, { before, revision, invalid }, { timeout: 8000 }).catch(async error => {
      throw new Error(marker + " — " + await status.textContent(), { cause: error });
    });
  }
  async function capture(label, reference, frames = 2, delta = 0) {
    const { png, ...record } = await page.evaluate(([label, ref, count, dt]) => window.recordDrawing(label, ref, count, dt), [label, reference, frames, delta]);
    await writeFile(path.join(directory, backend + "-" + label + ".png"), Buffer.from(png, "base64"));
    records[label] = record;
    assert.equal(record.renderer.backend, backend);
    assert.ok(record.visible > 0, label);
    return record;
  }
  await run(original, "draw(", "Control+Shift+Enter");
  await capture("triangle");
  await run(source.replace('"loop", 3', '"loop", 5'), "draw(");
  assert.ok((await capture("pentagon", "triangle")).different > 50);
  await run(source.replace('"loop", 5', '"loop", 100'), "draw(");
  await capture("ring", "pentagon");
  await run(source.replace("harmonic = 0", "harmonic = 0.12"), "draw(");
  assert.ok((await capture("harmonic", "ring")).different > 50);
  await run(source.replace('"loop"', '"dots"'), "draw(");
  const dots = await capture("dots", "harmonic");
  assert.ok(dots.different > 50);
  const mix = "noise(3).mult(.25).add(src(o1)).out(o0)";
  await run(source + "\n\n" + mix, mix);
  await run(source.replace("render(o1)", "render(o0)"), "render(o0)", "Control+Enter");
  const mixed = await capture("mix", "dots");
  assert.ok(mixed.visible > dots.visible * 2 && mixed.retained > dots.visible * .9);
  assert.equal(mixed.scene, dots.scene);
  const trail = "trail(o1, { fade: .05 }).out(o2)";
  await run(source + "\n\n" + trail, trail);
  await run(source.replace(mix, mix.replace("src(o1)", "src(o2)")), "noise(3)");
  await capture("trail-mix", "mix");
  await run(source.replace("render(o0)", "render(o2)"), "render(o2)");
  const history = await capture("history", "dots", 8);
  await run(source.replace("position: path", "position: solid(.5,.5)"), "draw(");
  const moved = await capture("after-move", "dots");
  assert.ok(moved.retained > dots.visible * .5, "old drawing remains in history");
  assert.equal(moved.passes[0], history.passes[0]);
  assert.equal(moved.passes[2], history.passes[2]);
  await run(source.replace("fade: .05", "fade: () => .8"), "trail(");
  const faded = await capture("fade", "dots", 8);
  assert.ok(faded.retainedEnergy < moved.retainedEnergy * .1, "old marks fade");
  const workingTrail = source;
  for (const [label, invalidTrail, message] of [
    ["throwing-fade", 'trail(o1, { fade: () => { throw Error("bad fade"); } }).out(o2)', /bad fade/],
    ["nan-fade", 'trail(o1, { fade: () => NaN }).out(o2)', /finite number from 0 to 1/],
    ["oversized-fade", 'trail(o1, { fade: () => 1.5 }).out(o2)', /finite number from 0 to 1/],
    ["aliased-trail", 'trail(o1, { fade: 1 }).out(o1)', /different source and destination/],
  ]) {
    await run(workingTrail.replace(/trail\(o1,[^\n]+/, invalidTrail), "trail(", "Alt+Enter", true);
    assert.match(await status.textContent(), message);
    const retained = await capture(label, "fade");
    assert.deepEqual(retained.passes, faded.passes);
    assert.equal(retained.scene, faded.scene);
    assert.equal(retained.different, 0);
  }
  source = workingTrail;
  await run(source.replace('"dots", 100', '"dots", -1'), "draw(", "Alt+Enter", true);
  const rejected = await capture("rejected", "fade");
  assert.deepEqual(rejected.passes, faded.passes);
  assert.equal(rejected.scene, faded.scene);
  assert.equal(rejected.different, 0);
  assert.match(await status.textContent(), /positive count/);
  await run(source.replace('"dots", -1', '"dots", 100')
    .replace("position: solid(.5,.5)", "position: path.scrollX(0, .35)"), "draw(");
  const moving = await capture("moving-trail");
  await run(source.replace("fade: () => .8", "fade: .25"), "trail(");
  await run(source.replace("render(o2)", "render(o1)"), "render(o1)");
  const motionStart = await capture("motion-start", undefined, 1, 1000 / 60);
  const motionEnd = await capture("motion-end", "motion-start", 10, 1000 / 60);
  assert.notEqual(moving.passes[2], motionStart.passes[2]);
  for (const sample of [motionStart, motionEnd]) {
    assert.equal(sample.scene, moving.scene);
    assert.equal(sample.passes[1], moving.passes[1]);
  }
  assert.ok(motionEnd.time > motionStart.time && motionEnd.different > 50);
  await writeFile(path.join(directory, backend + ".json"), JSON.stringify(records, null, 2));
  console.log(backend, records.dots.renderer, "passed", Object.keys(records));
  await page.close();
}
try {
  for (const backend of ["webgpu", "webgl2"]) await rehearse(backend);
} finally {
  await browser.close();
}

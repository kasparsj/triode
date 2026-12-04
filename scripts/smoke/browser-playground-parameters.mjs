import assert from "node:assert/strict";
import { chromium, firefox } from "playwright";
import { mandelbrotSketchUrl } from "../../site/playground-r3f/example-ports.js";

function observeParameters() {
  window.observeTriodePlayground = (runtime, host, _, { DataUtils }) => {
    const attempts = [];
    let next;
    let frames = 0;
    const tick = runtime.tick.bind(runtime);
    runtime.tick = (delta) => {
      tick(delta);
      frames++;
    };
    const run = host.run.bind(host);
    host.run = (lease, evaluate, options) => {
      const fixture = next;
      next = undefined;
      const attempt = { params: options.params, prepared: false };
      attempts.push(attempt);
      return run(
        lease,
        async (scope) => {
          await evaluate(scope);
          attempt.prepared = true;
          await fixture?.gate;
          if (fixture?.fail) throw new Error("parameter fixture failure");
        },
        options,
      );
    };
    const passIds = new WeakMap();
    let nextPass = 0;
    const identify = (pass) => {
      if (!passIds.has(pass)) passIds.set(pass, ++nextPass);
      return passIds.get(pass);
    };
    const outputs = () =>
      runtime.o.map((output) => {
        const scene = output.passes.find((pass) => pass.scene)?.scene;
        const motionGroup = scene?.getObjectByName("preset-motion") ?? scene?.children.find(object => object.isGroup);
        const motionMesh = motionGroup?.getObjectByProperty("type", "Mesh");
        let spriteCount;
        scene?.traverse((object) => {
          if (object.isSprite) spriteCount = object.count;
        });
        return {
          ...host.inspect(output),
          passes: output.passes.map(identify),
          targets: [
            output.history.read.texture.uuid,
            output.history.write.texture.uuid,
          ].sort(),
          geometry: scene?.children.find(({ isMesh }) => isMesh)?.geometry
            .parameters,
          groupRotation: motionGroup?.rotation.y,
          motionMesh: motionMesh?.uuid,
          motionGeometry: motionMesh?.geometry.parameters,
          spriteCount,
        };
      });
    const sample = async (index, x) => {
      const target = runtime.o[index].history.read;
      const pixels = await runtime.renderer.readRenderTargetPixelsAsync(
        target,
        Math.floor(target.width * x),
        Math.floor(target.height / 2),
        1,
        1,
      );
      return Array.from(pixels.subarray(0, 4), DataUtils.fromHalfFloat);
    };
    window.parameterProbe = {
      inspect: () => ({
        attempts,
        frames,
        time: runtime.synth.time,
        outputs: outputs(),
        sourceVersions: runtime.s.map((source) => source.tex?.version),
        view: runtime.output.label,
        rendering: runtime.rendering,
      }),
      sample,
      holdNext: (fail) => {
        next = {
          fail,
          gate: new Promise((resolve) => {
            window.releaseParameter = resolve;
          }),
        };
      },
    };
  };
}

const url =
  process.env.TRIODE_PLAYGROUND_URL ?? "http://127.0.0.1:8772/playground/";
const useFirefox = process.argv.includes("--firefox");
const headed = process.argv.includes("--headed");
const forceWebGL = useFirefox || process.argv.includes("--force-webgl2");
const native = process.argv.includes("--native");
const browser = await (useFirefox ? firefox : chromium).launch(
  useFirefox
    ? {
        headless: !headed,
        firefoxUserPrefs: {
          "dom.webgpu.enabled": false,
          "webgl.force-enabled": true,
        },
      }
    : {
        channel: "chrome",
        headless: !headed,
        ...(headed &&
          process.platform === "linux" && {
            args: [
              "--enable-unsafe-webgpu",
              "--enable-features=Vulkan",
              "--use-angle=vulkan",
              "--disable-vulkan-surface",
              "--enable-webgl-developer-extensions",
            ],
          }),
      },
);
const page = await browser.newPage({ viewport: { width: 900, height: 780 } });
await page.addInitScript(observeParameters);
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const status = (pattern) =>
  page.locator("#status").filter({ hasText: pattern }).waitFor();
const read = () => page.evaluate(() => window.parameterProbe.inspect());
const sample = (index, x = 0.5) =>
  page.evaluate(
    ([slot, at]) => window.parameterProbe.sample(slot, at),
    [index, x],
  );
const waitForFrames = async (count = 6) => {
  const { frames } = await read();
  await page.waitForFunction(
    (wanted) => window.parameterProbe.inspect().frames >= wanted,
    frames + count,
  );
};
const editor = page.getByLabel("Scene cue");
const numeric = (name) =>
  page.getByRole("spinbutton", { name: name + " value", exact: true });
const spin = numeric("Spin");
const pending = (control) =>
  page
    .locator("#parameter-status")
    .filter({ hasText: new RegExp(`Parameters pending.*${control}`) })
    .waitFor();
const runBuffer = () => editor.press("Control+Shift+Enter");
const runBlock = async (needle) => {
  const offset = (await editor.inputValue()).indexOf(needle);
  assert.ok(offset >= 0, needle);
  await editor.evaluate(
    (input, start) => input.setSelectionRange(start, start),
    offset,
  );
  await editor.press("Alt+Enter");
};
const open = async (id, params) => {
  const target = new URL(url);
  target.searchParams.set("example", id);
  if (params) target.searchParams.set("params", JSON.stringify(params));
  if (forceWebGL) target.searchParams.set("backend", "webgl2");
  await page.goto(target.href);
  await status("Scene committed (1)");
  const { rendering } = await read();
  if (forceWebGL) assert.equal(rendering.backend, "webgl2");
  else if (native) {
    assert.equal(rendering.backend, "webgpu");
    assert.equal(rendering.adapter.isFallbackAdapter, false);
  }
  return rendering;
};
const assertSpin = async (before, speed) => {
  await waitForFrames();
  const after = await read();
  const rate =
    (after.outputs[0].rotation - before.outputs[0].rotation) /
    (after.time - before.time);
  assert.ok(Math.abs(rate - speed * 60) < 0.001, String(rate));
};
const assertSamePasses = (before, after) => {
  assert.deepEqual(
    after.outputs.map(({ passes }) => passes),
    before.outputs.map(({ passes }) => passes),
  );
};

async function checkDraft() {
  const spinY = numeric("Spin Y");
  const rendering = await open("textured-box-jsx");
  console.log("Playground renderer", JSON.stringify(rendering));
  const initial = await read();
  const draft = "window.parameterDraftExecuted = true; solid(0, 1, 0).out(o1);";
  await waitForFrames();
  assert.ok((await read()).outputs[0].rotation > initial.outputs[0].rotation);
  await editor.fill(draft);
  await spinY.fill("0");
  const paused = await read();
  await assertSpin(paused, 0);
  assertSamePasses(initial, paused);
  assert.equal(paused.outputs[0].mesh, initial.outputs[0].mesh);
  assert.equal(paused.outputs[0].commit, initial.outputs[0].commit);

  await spinY.evaluate((number) => {
    for (const value of ["0.01", "0.02", "", "0.09", "0.04", "0.04"]) {
      number.value = value;
      number.dispatchEvent(new window.Event("input", { bubbles: true }));
    }
  });
  const burst = await read();
  assert.equal(burst.attempts.length, 1);
  assertSamePasses(paused, burst);
  await assertSpin(burst, 0.04);
  await page.waitForURL(
    (href) => href.searchParams.get("params") === '{"spinY":0.04}',
  );
  await spinY.fill("");
  assert.equal(await spinY.inputValue(), "");
  await spinY.press("Tab");
  assert.equal(await spinY.inputValue(), "0.04");
  assert.equal(await editor.inputValue(), draft);
  assert.equal(
    await page.evaluate(() => window.parameterDraftExecuted),
    undefined,
  );

  await page.reload();
  await status("Shared sketch loaded");
  assert.equal(await editor.inputValue(), draft);
  assert.equal(await spinY.inputValue(), "0.04");
  await spinY.fill("0.03");
  await pending("Spin Y");
  assert.equal((await read()).attempts.length, 0);
  assert.equal(
    await page.evaluate(() => window.parameterDraftExecuted),
    undefined,
  );
  await runBuffer();
  await status("Scene committed (1)");
  assert.equal(await page.evaluate(() => window.parameterDraftExecuted), true);
  console.log(
    "Live spin protected the draft. Reopened source and parameters waited for Run.",
  );
}

async function checkStagedReaders() {
  const spinY = numeric("Spin Y");
  await open("textured-box-jsx");
  const stock = await editor.inputValue();
  // Give an unrelated output a real graph to retain through both scene edits.
  await editor.fill(stock + "\n\nsolid(0.2, 0.4, 0.6).out(o1);");
  await runBlock("solid(");
  await status("Scene committed (2)");
  for (const { noise, speed, fail, outcome } of [
    { noise: 2, speed: 0.03, fail: false, outcome: "Scene committed (3)" },
    { noise: 3, speed: 0.01, fail: true, outcome: "parameter fixture failure" },
  ]) {
    const before = await read();
    await page.evaluate(
      (reject) => window.parameterProbe.holdNext(reject),
      fail,
    );
    await editor.fill(stock.replace("noise(params.noiseScale)", `noise(${noise})`));
    await runBlock(`noise(${noise})`);
    await page.waitForFunction(
      (index) => window.parameterProbe.inspect().attempts[index]?.prepared,
      before.attempts.length,
    );
    await status("Preparing cue");
    await spinY.fill(String(speed));
    const staged = await read();
    assertSamePasses(before, staged);
    assert.equal(staged.outputs[0].liveParams.spinY, speed);
    await assertSpin(staged, speed);
    await page.evaluate(() => window.releaseParameter());
    await status(outcome);
    const settled = await read();
    assert.deepEqual(settled.outputs[1].passes, before.outputs[1].passes);
    assert.equal(settled.outputs[0].liveParams.spinY, speed);
    if (fail) {
      assertSamePasses(before, settled);
      assert.equal(settled.outputs[0].commit, before.outputs[0].commit);
    } else {
      assert.notEqual(settled.outputs[0].commit, before.outputs[0].commit);
    }
    await assertSpin(settled, speed);
  }
  const retained = await read();
  await spinY.fill("0.02");
  const changed = await read();
  assertSamePasses(retained, changed);
  assert.equal(changed.outputs[0].liveParams.spinY, 0.02);
  await assertSpin(changed, 0.02);
  console.log(
    "The live spin reader stayed active through a successful edit and a rejected edit.",
  );
}

async function checkBridge() {
  await open("scene-texture-bridge-jsx");
  const initial = await read();
  assert.equal(initial.outputs[2].geometry.radius, 0.8);
  assert.ok((await sample(2, 0.575))[3] > 0.95);
  const texture = await sample(1, 0.55);
  await page
    .getByRole("slider", { name: "Sphere Radius", exact: true })
    .press("Home");
  await numeric("Grid").fill("50");
  await pending("Sphere Radius");
  await pending("Grid");
  await waitForFrames();
  const waiting = await read();
  assert.equal(waiting.attempts.length, 1);
  assert.equal(waiting.outputs[2].geometry.radius, 0.8);
  assertSamePasses(initial, waiting);

  await runBlock("sphereGeometry");
  await status("Scene committed (2)");
  await pending("Grid");
  assert.doesNotMatch(
    await page.locator("#parameter-status").textContent(),
    /Sphere Radius/,
  );
  const compact = await read();
  assert.equal(compact.outputs[2].geometry.radius, 0.2);
  assert.equal(compact.view, "o2");
  assert.deepEqual(compact.outputs[1].passes, initial.outputs[1].passes);
  assert.deepEqual(compact.outputs[1].targets, initial.outputs[1].targets);
  assert.deepEqual(await sample(1, 0.55), texture);
  assert.equal((await sample(2, 0.575))[3], 0);

  await runBlock("<PointField");
  await status("Scene committed (3)");
  const cropped = await read();
  assert.equal(await page.locator("#parameter-status").textContent(), "");
  assert.equal(cropped.outputs[1].spriteCount, 50 * 50);
  assert.notDeepEqual(cropped.outputs[1].passes, compact.outputs[1].passes);
  assert.deepEqual(cropped.outputs[2].passes, compact.outputs[2].passes);
  assert.equal(cropped.outputs[2].geometry.radius, 0.2);
  assert.equal(cropped.view, "o2");
  console.log(
    "Scene Texture Bridge applied its pending geometry edits only in their respective cues.",
  );
}

async function checkStructuralTorus() {
  await open("torus-pulse-jsx");
  await page.waitForFunction(
    () => window.parameterProbe.inspect().outputs[1].groupRotation > 0.24,
  );
  let before = await read();
  for (const [label, radius, property, commit] of [
    ["Ring Radius", 1.1, "radius", 2],
    ["Tube Radius", 0.4, "tube", 3],
  ]) {
    await numeric(label).fill(String(radius));
    await pending(label);
    await waitForFrames();
    const waiting = await read();
    assert.equal(waiting.outputs[1].motionMesh, before.outputs[1].motionMesh);
    assert.equal(
      waiting.outputs[1].motionGeometry[property],
      before.outputs[1].motionGeometry[property],
    );
    assert.ok(waiting.outputs[1].groupRotation > before.outputs[1].groupRotation);
    assert.equal(waiting.attempts.length, before.attempts.length);
    await runBlock("torusGeometry");
    await status(`Scene committed (${commit})`);
    const after = await read();
    assert.equal(after.outputs[1].motionGeometry[property], radius);
    assert.notEqual(after.outputs[1].motionMesh, before.outputs[1].motionMesh);
    before = after;
  }
  console.log("Torus Pulse kept rotating until its pending radius edits ran.");
}

async function checkPrecision() {
  await open("textured-box-jsx", { frequency: 11.04 });
  const frequency = numeric("Frequency");
  const slider = page.getByRole("slider", { name: "Frequency", exact: true });
  assert.equal(await frequency.inputValue(), "11.04");
  assert.equal(await slider.inputValue(), "11");
  const initial = await read();
  assert.equal(initial.attempts[0].params.frequency, 11.04);
  assert.equal(initial.outputs[0].liveParams.frequency, 11.04);
  await frequency.fill("11.13");
  assert.equal(await frequency.inputValue(), "11.13");
  assert.equal(await slider.inputValue(), "11");
  await frequency.press("Tab");
  assert.equal(await frequency.inputValue(), "11.04");
  await waitForFrames();
  const unchanged = await read();
  assert.equal(unchanged.attempts.length, 1);
  assert.equal(unchanged.outputs[0].liveParams.frequency, 11.04);
  assert.equal(
    new URL(page.url()).searchParams.get("params"),
    '{"frequency":11.04}',
  );

  await frequency.fill("11.1");
  await status("Parameters applied (live)");
  await waitForFrames();
  const live = await read();
  assert.equal(live.attempts.length, 1);
  assert.equal(live.outputs[0].commit, initial.outputs[0].commit);
  assert.equal(live.outputs[0].liveParams.frequency, 11.1);
  assertSamePasses(initial, live);
  await page.waitForURL(
    (href) => href.searchParams.get("params") === '{"frequency":11.1}',
  );
  await runBlock('osc(liveParam("frequency"');
  await status("Scene committed (2)");
  assert.equal(await slider.inputValue(), "11.1");
  assert.equal((await read()).attempts[1].params.frequency, 11.1);
  for (const [id, label, param, value] of [
    ["line-loop-thread-jsx", "Segments", "segments", 128],
    ["noise-lines-jsx", "Color Scale", "colorScale", 400],
    ["dots-storm-jsx", "Color Scale", "colorScale", 480],
  ]) {
    await open(id);
    assert.equal(await numeric(label).inputValue(), String(value));
    assert.equal((await read()).attempts[0].params[param], value);
  }
  for (const [id, grid, spriteCount] of [
    ["points-trail-jsx", 60.5, 60 * 60],
    ["dots-storm-jsx", 40.75, 40 * 40],
  ]) {
    await open(id, { grid });
    const { attempts, outputs } = await read();
    assert.equal(await numeric("Grid").inputValue(), String(grid), id);
    assert.equal(attempts[0].params.grid, grid, id);
    assert.equal(outputs[1].commit, 1, id);
    assert.equal(outputs[1].spriteCount, spriteCount, id);
  }
  console.log("Saved precision and off-step defaults reached Run unchanged.");
}

async function checkGroupSpin() {
  for (const id of ["orbit-cluster-jsx", "world-fog-lattice-jsx"]) {
    const output = id === "orbit-cluster-jsx" ? 1 : 0;
    await open(id);
    await waitForFrames();
    const before = await read();
    assert.ok(before.outputs[output].groupRotation > 0);
    await spin.fill("0");
    await status("Parameters applied (live)");
    const frozen = await read();
    assertSamePasses(before, frozen);
    assert.equal(frozen.attempts.length, before.attempts.length);
    assert.ok(
      frozen.outputs[output].groupRotation >= before.outputs[output].groupRotation,
      id,
    );
    await waitForFrames();
    assert.equal(
      (await read()).outputs[output].groupRotation,
      frozen.outputs[output].groupRotation,
      id,
    );
  }
}

async function checkRepeatPlane() {
  await open("repeat-plane-jsx", { mixAmt: 0 });
  const points = [0.41, 0.45, 0.5, 0.56, 0.62];
  const pixels = () => Promise.all(points.map((x) => sample(0, x)));
  const texture = await pixels();
  const before = await read();
  assert.ok(new Set(texture.map((pixel) => pixel[0])).size > 2);
  await numeric("Overlay Freq").fill("8");
  await status("Parameters applied (live)");
  await waitForFrames();
  const live = await read();
  assertSamePasses(before, live);
  assert.equal(live.attempts.length, before.attempts.length);
  assert.deepEqual(await pixels(), texture);

  await runBlock("const pixels");
  await status("Scene committed (2)");
  await waitForFrames();
  const rerun = await read();
  assert.notDeepEqual(rerun.outputs[1].passes, live.outputs[1].passes);
  assert.deepEqual(rerun.outputs[0].passes, live.outputs[0].passes);
  assert.deepEqual(await pixels(), texture);
  console.log(
    "Repeat Plane preserved its seeded pixels through a live edit and a producer Run.",
  );
}

async function checkMandelbrot() {
  // Use a deterministic hosted sketch to check what the Playground sends and displays.
  await page.route(mandelbrotSketchUrl, (route) => route.fulfill({
    contentType: "text/html",
    body: `<!doctype html><script>
      window.addEventListener('message', ({source, data, ports}) => {
        if (source !== window.parent || data.type !== 'triode-extension-connect') return;
        const [port] = ports;
        port.onmessage = async ({data}) => {
          if (data.type !== 'render') return;
          const {iterations, zoom, centerX, centerY, palette} = data.parameters;
          if (palette !== 'smooth') {
            port.postMessage({type: 'error', message: 'Expected the smooth palette.'});
            return;
          }
          if (iterations === 0) {
            const bitmap = await createImageBitmap(new ImageData(2, 2));
            port.postMessage({type: 'frame', bitmap}, [bitmap]);
            return;
          }
          const bytes = new Uint8ClampedArray([
            iterations / 4, zoom * 48, 96 + centerX * 24 + centerY * 48, 255,
          ]);
          const bitmap = await createImageBitmap(new ImageData(bytes, 1, 1));
          port.postMessage({type: 'frame', bitmap}, [bitmap]);
        };
      });
    </script>`,
  }));
  await open("mandelbrot", { iterations: 100, zoom: 2, centerX: -1, centerY: 0 });
  await waitForFrames();
  const before = await read();
  const colorBytes = async () => (await sample(0)).map((value) => Math.round(value * 255));
  assert.deepEqual(await colorBytes(), [25, 96, 72, 255]);
  await waitForFrames();
  assert.equal((await read()).sourceVersions[0], before.sourceVersions[0]);

  await numeric("Iterations").fill("200");
  await numeric("Zoom").fill("0.5");
  await numeric("Center X").fill("0");
  await numeric("Center Y").fill("1");
  await status("Parameters applied (live)");
  await page.waitForFunction(async () => {
    const color = await window.parameterProbe.sample(0, 0.5);
    return color.every((value, i) => Math.round(value * 255) === [50, 24, 144, 255][i]);
  });
  const after = await read();
  assert.deepEqual(after.outputs[0].liveParams, {
    iterations: 200,
    zoom: 0.5,
    centerX: 0,
    centerY: 1,
  });
  assertSamePasses(before, after);
  assert.equal(after.attempts.length, before.attempts.length);
  assert.ok(after.sourceVersions[0] > before.sourceVersions[0]);
  const extension = page.locator('iframe[title="Triode extension"]');
  assert.equal(await extension.count(), 1);

  const zoomSlider = page.locator("#param-zoom");
  await zoomSlider.press("Home");
  assert.equal(Number(await numeric("Zoom").inputValue()), 5);
  await zoomSlider.press("End");
  assert.equal(Number(await numeric("Zoom").inputValue()), 1e-8);
  await zoomSlider.press("ArrowLeft");
  const firstStep = Number(await numeric("Zoom").inputValue());
  assert.ok(firstStep > 1e-8 && firstStep < 1.03e-8);
  await zoomSlider.press("ArrowLeft");
  const secondStep = Number(await numeric("Zoom").inputValue());
  assert.ok(Math.abs(secondStep / firstStep - firstStep / 1e-8) < 1e-12);
  await zoomSlider.press("ArrowRight");
  assert.equal(Number(await numeric("Zoom").inputValue()), firstStep);
  await numeric("Zoom").fill("0.5");
  await numeric("Zoom").press("ArrowUp");
  assert.equal(await numeric("Zoom").inputValue(), "0.501");
  await numeric("Zoom").press("ArrowDown");
  assert.equal(await numeric("Zoom").inputValue(), "0.5");

  const canvas = page.locator("#playground-canvas");
  const { x, y, width, height } = await canvas.boundingBox();
  const liveView = async () => (await read()).outputs[0].liveParams;
  const waitForShare = (view) =>
    page.waitForFunction((wanted) => {
      const shared = JSON.parse(
        new URL(window.location.href).searchParams.get("params"),
      );
      return Object.entries(wanted).every(
        ([name, value]) => shared?.[name] === value,
      );
    }, view);
  await page.mouse.move(x + width * 0.75, y + height * 0.25);
  await page.mouse.wheel(0, -120);
  await page.waitForFunction(
    () => window.parameterProbe.inspect().outputs[0].liveParams.zoom < 0.5,
  );
  const zoomed = await liveView();
  const inward = 0.5 - zoomed.zoom;
  assert.ok(Math.abs(zoomed.centerX - inward * 0.5) < 0.003);
  assert.ok(Math.abs(zoomed.centerY - (1 + inward * 0.375)) < 0.003);

  await page.mouse.move(x + width * 0.5, y + height * 0.5);
  await page.mouse.down();
  await page.mouse.move(x + width * 0.625, y + height * 0.625, { steps: 4 });
  const panned = await liveView();
  assert.ok(
    Math.abs(panned.centerX - (zoomed.centerX - zoomed.zoom * 0.25)) < 0.006,
  );
  assert.ok(
    Math.abs(panned.centerY - (zoomed.centerY + zoomed.zoom * 0.1875)) < 0.006,
  );
  await page.mouse.move(x + width + 10, y + height * 0.625);
  const outside = await liveView();
  assert.ok(outside.centerX < panned.centerX);
  await page.mouse.up();
  await page.mouse.move(x + width * 0.5, y + height * 0.5);
  assert.deepEqual(await liveView(), outside);
  for (const [label, name] of [
    ["Zoom", "zoom"],
    ["Center X", "centerX"],
    ["Center Y", "centerY"],
  ]) {
    assert.equal(Number(await numeric(label).inputValue()), outside[name]);
  }
  await waitForShare(outside);
  const expected = Uint8ClampedArray.of(
    50,
    outside.zoom * 48,
    96 + outside.centerX * 24 + outside.centerY * 48,
    255,
  );
  await page.waitForFunction(async (bytes) => {
    const color = await window.parameterProbe.sample(0, 0.5);
    return color.every((value, i) => Math.round(value * 255) === bytes[i]);
  }, Array.from(expected));
  const navigated = await read();
  assert.equal(navigated.attempts.length, before.attempts.length);
  assertSamePasses(before, navigated);

  await numeric("Iterations").fill("0");
  await status(
    "Media: The hosted sketch stopped. Run the cue to reconnect. The hosted sketch changed its frame size.",
  );
  assert.deepEqual(await colorBytes(), Array.from(expected));
  assert.equal(await extension.count(), 0);
  await numeric("Iterations").fill("100");
  await runBuffer();
  await status("Scene committed (2)");
  assert.equal(await extension.count(), 1);
  assert.deepEqual(await colorBytes(), [25, ...expected.slice(1)]);

  await page.getByRole("button", { name: "Miniature Mandelbrot" }).click();
  assert.deepEqual(await liveView(), {
    iterations: 300,
    zoom: 0.027,
    centerX: -1.754877666,
    centerY: 0,
  });
  await page.getByRole("button", { name: "Full set" }).click();
  assert.deepEqual(await liveView(), {
    iterations: 100,
    zoom: 2,
    centerX: -1,
    centerY: 0,
  });
  await page.getByRole("button", { name: "Seahorse Valley" }).press("Enter");
  assert.deepEqual(await liveView(), {
    iterations: 300,
    zoom: 0.001,
    centerX: -0.743643887037151,
    centerY: 0.13182590420533,
  });
  await numeric("Zoom").fill("2.345678901234567e-8");
  // A change smaller than the shared epsilon must also survive when it is near the preset default.
  await numeric("Center Y").fill("8.76543210987654e-12");
  const deep = await liveView();
  assert.equal(deep.zoom, 2.345678901234567e-8);
  assert.equal(deep.centerY, 8.76543210987654e-12);
  await waitForShare(deep);
  await canvas.scrollIntoViewIfNeeded();
  const rect = await canvas.boundingBox();
  const cursorX = Math.floor(rect.x + rect.width * 0.75);
  const cursorY = Math.floor(rect.y + rect.height * 0.25);
  const normalizedX = 2 * ((cursorX - rect.x) / rect.width - 0.5);
  const normalizedY = 1.5 * (0.5 - (cursorY - rect.y) / rect.height);
  await page.mouse.move(cursorX, cursorY);
  await page.mouse.wheel(0, -120);
  await page.waitForFunction(
    (width) =>
      window.parameterProbe.inspect().outputs[0].liveParams.zoom < width,
    deep.zoom,
  );
  const deepZoom = await liveView();
  assert.ok(
    Math.abs(
      deepZoom.centerX +
        normalizedX * deepZoom.zoom -
        (deep.centerX + normalizedX * deep.zoom),
    ) < 5e-16,
  );
  assert.ok(
    Math.abs(
      deepZoom.centerY +
        normalizedY * deepZoom.zoom -
        (deep.centerY + normalizedY * deep.zoom),
    ) < 5e-16,
  );
  await page.mouse.down();
  for (let pixels = 1; pixels <= 3; pixels++) {
    await page.mouse.move(cursorX + pixels, cursorY + pixels);
    const moved = await liveView();
    assert.ok(moved.centerX < deepZoom.centerX);
    assert.ok(moved.centerY > deepZoom.centerY);
    assert.ok(
      Math.abs(
        moved.centerX -
          (deepZoom.centerX - (2 * pixels * deepZoom.zoom) / rect.width),
      ) < 5e-16,
    );
    assert.ok(
      Math.abs(
        moved.centerY -
          (deepZoom.centerY + (1.5 * pixels * deepZoom.zoom) / rect.height),
      ) < 5e-16,
    );
  }
  await page.mouse.up();
  const deepPanned = await liveView();
  await waitForShare(deepPanned);
  await page.goto(page.url());
  await status("Scene committed (1)");
  assert.deepEqual(await liveView(), deepPanned);

  await editor.fill("s0.clear();\nsolid().out(o0);");
  await runBuffer();
  await status("Scene committed (2)");
  assert.equal(await extension.count(), 0);
  await page.unroute(mandelbrotSketchUrl);
  console.log(
    "Mandelbrot palette, logarithmic keyboard zoom, landmarks, and exact deep navigation and share links passed.",
  );
}

try {
  await checkMandelbrot();
  await checkDraft();
  await checkStagedReaders();
  await checkBridge();
  await checkStructuralTorus();
  await checkPrecision();
  await checkGroupSpin();
  await checkRepeatPlane();
  assert.deepEqual(errors, []);
  console.log(
    `Playground parameter smoke passed (${browser.browserType().name()} ${browser.version()})`,
  );
} finally {
  await browser.close();
}

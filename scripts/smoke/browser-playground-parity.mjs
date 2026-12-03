import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium, firefox } from "playwright";
import { editorExamples } from "../../site/playground-r3f/example-ports.js";

const browserName = process.argv.includes("--firefox") ? "firefox" : "chromium";
const url = process.env.TRIODE_PLAYGROUND_URL ?? "http://127.0.0.1:8773/playground/";
const site = new URL("../", url);
const archive = new URL("glsl-playground/", site);
const forceWebGL = new URL(url).searchParams.get('backend') === 'webgl2';
const columnControls = [
  ["count", 100, 50000, 100, 50000],
  ["heightMin", -5, 0, 0.05, -2],
  ["heightMax", 1, 12, 0.1, 5],
  ["noiseScale", 0.05, 2, 0.01, 1],
  ["width", 0.01, 0.3, 0.01, 0.02],
  ["depth", 0.01, 0.3, 0.01, 0.02],
].map(([control, min, max, step, value]) => ({
  name: "component:o0:column-field:Columns:" + control, min, max, step, value,
}));
const snapshotDirectory = process.env.TRIODE_PARITY_OUTPUT;
if (snapshotDirectory) await mkdir(snapshotDirectory, { recursive: true });
const browser = await (browserName === "firefox" ? firefox : chromium).launch(
  browserName === "firefox"
    ? { firefoxUserPrefs: { "dom.webgpu.enabled": false, "webgl.force-enabled": true,
      "media.navigator.streams.fake": true, "media.navigator.permission.disabled": true } }
    : { channel: "chrome", args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
);
const viewport = { width: 1260, height: 900 };
const context = await browser.newContext({ viewport });
const offlineViolations = new Set();
await context.route("**/*", (route) => {
  const requestedUrl = new URL(route.request().url());
  if (requestedUrl.origin === site.origin) return route.continue();
  offlineViolations.add(requestedUrl.href);
  return route.abort();
});

function installObservation() {
  const fixed = new URLSearchParams(window.location.search).has("fixedPreset");
  let driving = false;
  function setupFixedPreset(runtime, archived) {
    const tick = runtime.tick.bind(runtime);
    let seed = 17;
    runtime.synth.random.setfn(() => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 0x100000000;
    });
    if (archived) runtime._loop.stop();
    else {
      runtime.tick = (time) => {
        if (driving) tick(time);
        else if (!document.querySelector("#status").textContent.startsWith("Scene committed")) tick(0);
      };
    }
    window.stepPreset = (count) => {
      for (let frame = 0; frame < count; frame++) tick(1000 / 60);
    };
    window.resumePreset = () => {
      if (archived) runtime._loop.start();
      else driving = true;
    };
  }
  if (fixed && window.location.pathname.includes("/legacy-playground/")) {
    let runtime;
    Object.defineProperty(window, "__playgroundTriode", {
      get: () => runtime,
      set(next) {
        if (runtime !== next && next) setupFixedPreset(next, true);
        runtime = next;
      },
    });
  }
  window.observeTriodePlayground = (runtime, host) => {
    if (fixed) setupFixedPreset(runtime, false);
    const owner = runtime.presentation ?? runtime.composer;
    const method = runtime.presentation ? 'draw' : 'render';
    const draw = owner[method].bind(owner);
    const { canvas } = runtime;
    const sample = document.createElement('canvas');
    sample.width = sample.height = 1;
    const colors = sample.getContext('2d', { willReadFrequently: true });
    colors.globalCompositeOperation = 'copy';
    const full = document.createElement('canvas');
    const pixels = full.getContext('2d', { willReadFrequently: true });
    let rgba, scan;
    owner[method] = (...args) => {
      draw(...args);
      rgba = [0.23, 0.5, 0.77].map(fraction => {
        colors.drawImage(canvas, Math.floor(canvas.width * fraction), Math.floor(canvas.height * (1 - fraction)),
          1, 1, 0, 0, 1, 1);
        return Array.from(colors.getImageData(0, 0, 1, 1).data);
      });
      if (scan) {
        scan(window.readFullFrame());
        scan = null;
      }
    };
    window.readFullFrame = () => {
      Object.assign(full, { width: canvas.width, height: canvas.height });
      pixels.drawImage(canvas, 0, 0);
      const bytes = pixels.getImageData(0, 0, full.width, full.height).data;
      let visible = 0;
      const rgbSum = [0, 0, 0];
      for (let i = 0; i < bytes.length; i += 4) {
        if (bytes[i] || bytes[i + 1] || bytes[i + 2]) visible++;
        rgbSum.forEach((_, channel) => { rgbSum[channel] += bytes[i + channel]; });
      }
      return { bytes, visible, rgbSum };
    };
    window.countColoredPixels = () => new Promise(resolve => { scan = frame => resolve(frame.visible); });
    window.readPlayground = () => {
      const { renderer, synth, o, s } = runtime;
      const resourceTypes = ['geometries', 'textures', 'programs'];
      return {
        rgba, time: synth.time, scenes: [host.inspect(o[0]), host.inspect(o[2])],
        renderer: runtime.rendering ?? { backend: 'webgl2', adapter: renderer.getContext().getParameter(
          renderer.getContext().getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? renderer.getContext().RENDERER
        ) },
        resources: Object.fromEntries(resourceTypes.map(key => [key, renderer.info.memory[key] ?? renderer.info.programs.length])),
        targets: o.map(({ history, composer }) => (history ? [history.read, history.write] : [composer.renderTarget1, composer.renderTarget2]).map(target => target.texture.uuid).sort()),
        passes: o.map(({ passes, composer }) => (passes ?? composer.passes).length),
        media: s.map(({ src, tex }) => ({ id: tex?.uuid, width: src?.videoWidth, tracks: src?.srcObject?.getTracks().map(track => track.readyState) })),
      };
    };
    window.cameraTrack = () => runtime.s[0].src.srcObject.getTracks()[0];
    window.fixtureRuntime = runtime;
  };
}
await context.addInitScript(installObservation);
const page = await context.newPage();
const archivePage = await context.newPage();
const editor = page.getByLabel("Scene cue");
const get = () => page.evaluate(() => window.readPlayground());
const waitStatus = (message) => page.waitForFunction(
  (text) => document.querySelector("#status").textContent.includes(text),
  message, { timeout: 12000 },
);
async function cue(source, shortcut = "Control+Shift+Enter", expected = "Scene committed") {
  await editor.fill(source);
  await editor.press(shortcut);
  await waitStatus(expected);
  return get();
}

async function loadStage(tab, href, dimensions) {
  if (dimensions) {
    // Match the archived render target before Vite starts the editor or commits its first cue.
    const [width, height] = dimensions;
    await tab.route((target) => target.href === href, async (route) => {
      const response = await route.fetch();
      const html = await response.text();
      const sizing = `<style id="parity-stage-size">#stage-frame { width: ${width}px; height: ${height}px; }</style>`;
      await route.fulfill({ response, body: html.replace("</head>", sizing + "</head>") });
    }, { times: 1 });
  }
  await tab.goto(href);
}

async function waitForNativeStage() {
  await page.waitForFunction(() => {
    const { width, height } = document.querySelector("#stage-frame").getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    return window.fixtureRuntime.width === Math.floor(width * dpr)
      && window.fixtureRuntime.height === Math.floor(height * dpr);
  });
  // The target resizes before the next draw refreshes its mipmapped source texture.
  const { time } = await get();
  await page.waitForFunction((previous) => window.readPlayground().time > previous, time);
}

async function releaseStageSize() {
  await page.evaluate(() => document.getElementById("parity-stage-size").remove());
  await waitForNativeStage();
}

try {
  const twoD = "shape(4, 0.4, 0.01).rotate(23).color(0.3, 0.8, 0.5).out(o0);";
  const baselineUrl = new URL("playground/?" + new URLSearchParams({ code: twoD }), archive);
  await archivePage.goto(baselineUrl.href);
  await archivePage.waitForFunction(() => document.querySelector("#status").textContent.includes("Shared sketch loaded"));
  await archivePage.getByLabel("Scene cue").press("Control+Shift+Enter");
  await archivePage.waitForFunction(() => document.querySelector("#status").textContent.startsWith("Scene committed"));
  const { baseline, baselineDimensions } = await archivePage.evaluate(() => {
    const { width, height } = window.fixtureRuntime.canvas;
    return { baseline: window.readPlayground().rgba, baselineDimensions: [width, height] };
  });
  await loadStage(page, url, baselineDimensions);
  await waitStatus("Scene committed");
  const script = await page.locator('script[type="module"]').getAttribute("src");
  const js = await (await page.request.get(new URL(script, page.url()).href)).body();
  const sha256 = createHash("sha256").update(js).digest("hex");
  const initial = await get();
  assert.deepEqual(await page.locator("#playground-canvas").evaluate(({ width, height }) => [width, height]),
    baselineDimensions);
  const parity = [];
  for (const shortcut of ["Control+Enter", "Alt+Enter", "Control+Shift+Enter"]) {
    const observed = await cue(twoD, shortcut);
    assert.deepEqual(observed.rgba, baseline, "static shader matches the final GLSL build");
    parity.push({ shortcut, rgba: observed.rgba });
  }

  const bridgeInputs = [
    { grid: 140, tileSize: 4, sat: 6, radius: 0.8 },
    { grid: 90, tileSize: 6, sat: 3, radius: 0.7 },
  ];
  async function presetSnapshot(tab, root, id, params, status, name = id, { frames = 12, dimensions } = {}) {
    const query = new URLSearchParams({ example: id, params: JSON.stringify(params), fixedPreset: "1" });
    if (forceWebGL && root === site) query.set('backend', 'webgl2');
    await loadStage(tab, new URL("playground/?" + query, root).href, dimensions);
    await tab.waitForFunction((text) => document.querySelector("#status").textContent.startsWith(text), status);
    const controls = await tab.locator('input[type="range"]')
      .evaluateAll((inputs) => inputs.map(({ id, min, max, step, value }) => ({ id, min, max, step, value })));
    const image = await tab.evaluate((frames) => {
      const { canvas, synth, o } = window.fixtureRuntime;
      if (frames === 1) for (const output of o) output.clearNow();
      window.stepPreset(frames);
      const { bytes, visible, rgbSum } = window.readFullFrame();
      let encoded = '';
      for (let i = 0; i < bytes.length; i += 0x4000) {
        encoded += String.fromCharCode(...bytes.subarray(i, i + 0x4000));
      }
      return { dimensions: [canvas.width, canvas.height], visible, rgbSum, time: synth.time,
        bytes: window.btoa(encoded) };
    }, frames);
    const { bytes, ...stats } = image;
    let screenshot;
    if (snapshotDirectory) {
      screenshot = browserName + "-" + name + ".png";
      await tab.locator("#playground-canvas").screenshot({ path: path.join(snapshotDirectory, screenshot) });
    }
    await tab.evaluate(() => window.resumePreset());
    return { controls, image: stats, pixels: Buffer.from(bytes, "base64"), screenshot };
  }
  function compareImages(old, current) {
    assert.deepEqual(current.image.dimensions, old.image.dimensions);
    const { pixels: expected, ...baseline } = old;
    const { pixels: actual, ...candidate } = current;
    let changed = 0;
    let squaredSum = 0;
    let absoluteSum = 0;
    let unionPixels = 0;
    let maxChannelError = 0;
    for (let i = 0; i < expected.length; i += 4) {
      let changedPixel = false;
      let visiblePixel = false;
      for (let channel = 0; channel < 3; channel++) {
        const a = expected[i + channel];
        const b = actual[i + channel];
        const error = Math.abs(a - b);
        changedPixel ||= error > 1;
        visiblePixel ||= a !== 0 || b !== 0;
        squaredSum += error ** 2;
        absoluteSum += error;
        maxChannelError = Math.max(maxChannelError, error);
      }
      changed += Number(changedPixel);
      unionPixels += Number(visiblePixel);
    }
    return { old: baseline, current: candidate, changedPixels: changed, unionPixels,
      meanAbsoluteRgbError: absoluteSum / (expected.length * 0.75),
      visibleRgbError: absoluteSum / Math.max(1, unionPixels * 3),
      rmsRgbError: Math.sqrt(squaredSum / (expected.length * 0.75)), maxChannelError };
  }
  const bridgeComparison = [];
  for (const [index, inputs] of bridgeInputs.entries()) {
    const old = await presetSnapshot(archivePage, archive, "scene-texture-bridge-jsx", inputs, "Scene committed", "bridge-" + index + "-archive");
    const current = await presetSnapshot(
      page, site, "scene-texture-bridge-jsx", inputs, "Scene committed", "bridge-" + index + "-candidate",
      { dimensions: old.image.dimensions },
    );
    assert.deepEqual(current.controls, old.controls, "bridge retains the original controls and overrides");
    assert.equal(current.controls.length, 4);
    assert.deepEqual(current.image.dimensions, old.image.dimensions);
    assert.ok(current.image.visible > 0 && old.image.visible > 0);
    const comparison = compareImages(old, current);
    // Sprite rasterization and GPU rounding can shift a small part of the lit sphere.
    assert.ok(comparison.visibleRgbError < 4 && comparison.meanAbsoluteRgbError < 0.25 &&
      Math.abs(current.image.visible / old.image.visible - 1) < 0.01,
      "bridge image differs from archive: " + JSON.stringify(comparison));
    bridgeComparison.push({ inputs, ...comparison });
  }
  const sceneConsumer = () => page.evaluate(() => {
    const { o } = window.fixtureRuntime;
    const producer = o[1].passes[0].scene;
    const consumer = o[2].passes[0].scene;
    const mesh = consumer.children.find(({ isMesh }) => isMesh);
    const input = mesh.material.userData.mipmappedTexture;
    return {
      producer: producer.children[0].type,
      consumer: mesh.uuid,
      texture: { id: input.uuid,
        mipmaps: input.generateMipmaps,
        size: [input.image.width, input.image.height] },
      outputSize: [o[1].history.read.width, o[1].history.read.height],
      center: window.readPlayground().rgba[1],
    };
  });
  const points = await sceneConsumer();
  assert.equal(points.producer, "Sprite");
  assert.equal(points.texture.mipmaps, true);
  assert.deepEqual(points.texture.size, points.outputSize);
  await releaseStageSize();
  const nativeBridge = await sceneConsumer();
  assert.notDeepEqual(nativeBridge.outputSize, points.outputSize);
  assert.deepEqual(nativeBridge.texture.size, nativeBridge.outputSize);
  assert.equal(nativeBridge.texture.id, points.texture.id);
  assert.equal(nativeBridge.consumer, points.consumer);
  await page.setViewportSize({ width: 1120, height: 840 });
  await waitForNativeStage();
  const resizedBridge = await sceneConsumer();
  assert.notDeepEqual(resizedBridge.outputSize, nativeBridge.outputSize);
  assert.deepEqual(resizedBridge.texture.size, resizedBridge.outputSize);
  assert.equal(resizedBridge.texture.id, points.texture.id);
  assert.equal(resizedBridge.consumer, points.consumer);
  await page.setViewportSize(viewport);
  await waitForNativeStage();
  assert.deepEqual((await sceneConsumer()).outputSize, nativeBridge.outputSize);
  const solidScene = (color) => `renderScene(<mesh><planeGeometry args={[20, 20]} /><meshBasicMaterial color="${color}" /></mesh>, o1);`;
  await cue(solidScene("red"));
  const red = await sceneConsumer();
  await cue(solidScene("green"));
  const green = await sceneConsumer();
  assert.equal(red.consumer, points.consumer);
  assert.equal(green.consumer, points.consumer);
  assert.equal(red.texture.id, points.texture.id);
  assert.equal(green.texture.id, points.texture.id);
  assert.ok(red.center[0] > red.center[1] && green.center[1] > green.center[0], JSON.stringify({ red, green }));

  const lineArchive = await presetSnapshot(
    archivePage, archive, "line-loop-thread-jsx", { trail: 0.03 }, "Scene committed", "line-first-archive", { frames: 1 },
  );
  const lineCandidate = await presetSnapshot(
    page, site, "line-loop-thread-jsx", {}, "Scene committed", "line-first-candidate",
    { frames: 1, dimensions: lineArchive.image.dimensions },
  );
  const lineFirstFrame = compareImages(lineArchive, lineCandidate);
  assert.ok(lineFirstFrame.unionPixels > 0, "first line frame must contain visible pixels");

  const lineShorterTrail = await presetSnapshot(
    page, site, "line-loop-thread-jsx", { trail: 0.08 }, "Scene committed", "line-shorter-trail-candidate",
    { dimensions: lineArchive.image.dimensions },
  );
  const lineLongerTrail = await presetSnapshot(
    page, site, "line-loop-thread-jsx", { trail: 0.17 }, "Scene committed", "line-longer-trail-candidate",
    { dimensions: lineArchive.image.dimensions },
  );
  const lineTrailResponse = compareImages(lineLongerTrail, lineShorterTrail);
  assert.ok(lineCandidate.image.visible > 100, "Line Loop Thread draws a visible first stroke");
  assert.ok(lineLongerTrail.image.visible > lineCandidate.image.visible * 2,
    "Line Loop Thread retains multiple strokes");
  const dotsFirst = await presetSnapshot(
    page, site, "dots-storm-jsx", {}, "Scene committed", "dots-first-candidate",
    { frames: 1, dimensions: lineArchive.image.dimensions },
  );
  assert.equal(await page.locator("#param-colorScale").getAttribute("max"), "480");
  function countBlueDots({ pixels }) {
    let count = 0;
    for (let offset = 0; offset < pixels.length; offset += 4) {
      if (Math.abs(pixels[offset] - 38) <= 1 &&
        Math.abs(pixels[offset + 1] - 59) <= 1 &&
        Math.abs(pixels[offset + 2] - 189) <= 1) count++;
    }
    return count;
  }
  const dotsLarge = await presetSnapshot(
    page, site, "dots-storm-jsx", {}, "Scene committed", "dots-large-first",
    { frames: 1, dimensions: [1200, 900] },
  );
  for (const sample of [dotsFirst, dotsLarge]) {
    assert.ok(countBlueDots(sample) > sample.image.visible * 0.5,
      "Dots Storm keeps its blue palette across stage sizes");
    const dimensions = sample.image.dimensions;
    const palette = await presetSnapshot(
      page, site, "dots-storm-jsx", { colorScale: 120 }, "Scene committed", "dots-color-scale-" + dimensions.join("x"),
      { frames: 1, dimensions },
    );
    assert.ok(countBlueDots(palette) < palette.image.visible * 0.25,
      "Dots Storm Color Scale adds other colors at both stage sizes");
  }
  assert.ok(dotsFirst.image.visible < dotsFirst.image.dimensions.reduce((w, h) => w * h) * 0.12,
    "Dots Storm leaves open space around its sprites");
  const dotsLonger = await presetSnapshot(
    page, site, "dots-storm-jsx", { trail: 0.17 }, "Scene committed", "dots-longer-trail",
    { frames: 60, dimensions: lineArchive.image.dimensions },
  );
  const dotsShorter = await presetSnapshot(
    page, site, "dots-storm-jsx", { trail: 0.08 }, "Scene committed", "dots-shorter-trail",
    { frames: 60, dimensions: lineArchive.image.dimensions },
  );
  assert.ok(dotsShorter.image.rgbSum[2] < dotsLonger.image.rgbSum[2] * 0.85,
    "Increasing Trail makes Dots Storm's trail longer");
  assert.ok(lineTrailResponse.changedPixels > 0, "Trail changes the accumulated image");
  assert.ok(lineTrailResponse.current.image.rgbSum[0] < lineTrailResponse.old.image.rgbSum[0] * 0.85,
    "Increasing Trail makes Line Loop Thread's trail longer");

  const pointsFirst = await presetSnapshot(
    page, site, "points-trail-jsx", {}, "Scene committed", "points-first-frame",
    { frames: 1, dimensions: [351, 263] },
  );
  assert.ok(pointsFirst.image.visible > 100 && pointsFirst.image.visible < 351 * 263 * 0.2,
    "Points Trail draws individual points on the first tick with cleared history");
  const trailResponses = {};
  for (const id of ["points-trail-jsx", "noise-lines-jsx"]) {
    const sampleTrail = async (trail) => {
      const { image } = await presetSnapshot(
        page, site, id, { trail }, "Scene committed", id + "-trail-" + trail,
        { frames: 60, dimensions: [351, 263] },
      );
      return image;
    };
    const shorter = await sampleTrail(0.08);
    const longer = await sampleTrail(0.18);
    assert.ok(shorter.rgbSum[2] < longer.rgbSum[2] * 0.90,
      `${id} retains more history at higher Trail (${shorter.rgbSum[2]} vs ${longer.rgbSum[2]})`);
    trailResponses[id] = { shorter, longer };
  }

  await presetSnapshot(page, site, "instanced-columns-jsx", {}, "Scene committed", "columns-before-terrain",
    { dimensions: lineArchive.image.dimensions });
  assert.equal(await page.locator('[data-component="Columns"] [data-control="heightMin"] input[type="range"]').getAttribute("max"), "0");
  const retainedOutputCamera = (slot) => page.evaluate((slot) => {
    const { camera } = window.fixtureRuntime.o[slot].passes[0];
    return { position: camera.position.toArray(), zoom: camera.zoom };
  }, slot);
  const columnsCamera = await retainedOutputCamera(0);
  assert.ok(columnsCamera.position[0] > 2, "Columns starts with an oblique orthographic camera");
  page.once("dialog", dialog => dialog.accept());
  await page.locator("#example-select").selectOption("terrain-displacement-jsx");
  await page.waitForFunction(() => {
    const status = document.querySelector("#status").textContent;
    return /^Scene committed/.test(status) &&
      window.fixtureRuntime.o[1].passes[0]?.scene?.children.some(object => object.isSprite);
  }).catch(async error => {
    throw new Error("Columns to Terrain cue: " + await page.locator("#status").textContent(), { cause: error });
  });
  const terrainTextureCamera = await retainedOutputCamera(1);
  assert.deepEqual(terrainTextureCamera, { position: [0, 0, 1], zoom: 1 },
    "Terrain bakes the color map from its own pose after switching from Columns");
  const terrainSource = await editor.inputValue();
  await page.evaluate(() => { window.parityTerrainPass = window.fixtureRuntime.o[0].passes[0]; });
  await cue("renderScene(<mesh><planeGeometry /><DisplacedMaterial source={null} amount={1} /></mesh>, o0);",
    "Control+Shift+Enter", "JSX:");
  assert.match(await page.locator("#error").textContent(), /DisplacedMaterial source must be a texture or output/);
  assert.equal(await page.evaluate(() => window.fixtureRuntime.o[0].passes[0] === window.parityTerrainPass), true,
    "A malformed displaced material leaves the published plane pass intact");
  assert.deepEqual(await retainedOutputCamera(1), terrainTextureCamera,
    "A malformed displaced material leaves the last committed color output intact");
  await cue(terrainSource);

  async function selectPreset(id, status = "Scene committed") {
    const previous = await page.locator("#status").textContent();
    const accept = dialog => dialog.accept();
    page.on("dialog", accept);
    try {
      await page.locator("#example-select").selectOption(id);
      await page.waitForFunction(({ previous, status }) => {
        const current = document.querySelector("#status").textContent;
        return current !== previous && current.startsWith(status);
      }, { previous, status });
    } finally {
      page.off("dialog", accept);
    }
  }

  const stageSample = () => page.evaluate(() => {
    window.stepPreset(1);
    const { bytes, visible } = window.readFullFrame();
    return { corner: Array.from(bytes.slice(0, 3)), visible };
  });
  const trailSwitch = {};
  for (const id of ["line-loop-thread-jsx", "dots-storm-jsx"]) {
    if (await page.locator("#example-select").inputValue() !== "terrain-displacement-jsx") {
      await selectPreset("terrain-displacement-jsx");
    }
    await selectPreset(id);
    trailSwitch[id] = await stageSample();
    assert.deepEqual(trailSwitch[id].corner, [0, 0, 0], id + " begins with clean history after Terrain");
    assert.ok(trailSwitch[id].visible > 0, id + " draws immediately after the switch");
  }

  await selectPreset("line-loop-thread", "Original sketch loaded");
  await cue("solid(0.9, 0.2, 0.3).out(o2); render(o2);");
  assert.ok((await stageSample()).corner[0] > 200, "The custom cue writes a colored history");
  const beforeBack = await page.locator("#status").textContent();
  await page.goBack();
  await page.waitForFunction(previous => {
    const current = document.querySelector("#status").textContent;
    return current !== previous && current.startsWith("Scene committed");
  }, beforeBack);
  trailSwitch.historyBack = await stageSample();
  assert.deepEqual(trailSwitch.historyBack.corner, [0, 0, 0], "Back restores the stock trail with clean history");

  await page.getByRole("spinbutton", { name: "Trail value", exact: true }).fill("0.17");
  await waitStatus("Parameters applied");
  await selectPreset("line-loop-thread", "Original sketch loaded");
  await page.evaluate(() => {
    window.trailCueGate = new Promise(resolve => { window.releaseTrailCue = resolve; });
  });
  await editor.fill("await window.trailCueGate; solid(0, 1, 0).out(o2); render(o2);");
  await editor.press("Control+Shift+Enter");
  await waitStatus("Preparing cue");
  await page.goBack();
  await waitStatus("Shared sketch loaded");
  await page.evaluate(() => window.releaseTrailCue());
  await page.waitForFunction(() => window.readPlayground().rgba?.[0]?.[1] > 250);
  assert.match(await page.locator("#status").textContent(), /^Shared sketch loaded/);
  await editor.press("Control+Shift+Enter");
  await waitStatus("Scene committed");
  trailSwitch.delayedBack = await stageSample();
  assert.deepEqual(trailSwitch.delayedBack.corner, [0, 0, 0], "A late publishing cue cannot seed the restored trail");

  await selectPreset("instanced-columns-jsx");
  for (const control of ["width", "depth"]) {
    const row = page.locator(`[data-component="Columns"] [data-control="${control}"]`);
    await row.getByRole("spinbutton").fill("0.3");
    assert.equal(await row.getAttribute("data-parameter-state"), "pending");
  }
  await editor.press("Control+Shift+Enter");
  await waitStatus("Scene committed");
  const columnDepths = await page.evaluate(() => {
    const { o, synth } = window.fixtureRuntime;
    const { scene, camera } = o[0].passes[0];
    const mesh = scene.children.find(object => object.isInstancedMesh);
    mesh.computeBoundingBox();
    const { min, max } = mesh.boundingBox;
    const boundsInView = (view) => {
      const depths = [];
      for (const x of [min.x, max.x]) for (const y of [min.y, max.y]) for (const z of [min.z, max.z]) {
        depths.push(-synth.vec3(x, y, z).applyMatrix4(mesh.matrixWorld).applyMatrix4(view.matrixWorldInverse).z);
      }
      return { closest: Math.min(...depths), furthest: Math.max(...depths) };
    };
    const horizontal = camera.clone();
    const diagonal = camera.position.length() / Math.sqrt(2);
    horizontal.position.set(diagonal, 0, diagonal);
    horizontal.lookAt(0, 0, 0);
    horizontal.updateMatrixWorld(true);
    return { near: camera.near, far: camera.far, elevated: boundsInView(camera), horizontal: boundsInView(horizontal),
      position: camera.position.toArray() };
  });
  assert.ok(columnDepths.position[0] > 28, JSON.stringify(columnDepths));
  for (const { closest, furthest } of [columnDepths.elevated, columnDepths.horizontal]) {
    assert.ok(closest > columnDepths.near && furthest < columnDepths.far,
      "The 50,000-column landscape fits between clipping planes at maximum Width and Depth");
  }

  async function audioTrace(targetPage, bundle) {
    await targetPage.goto(new URL("../index.html", bundle).href);
    return targetPage.evaluate(async (src) => {
      if (!window.Triode) {
        const script = document.createElement("script");
        await new Promise((resolve, reject) => {
          script.onload = resolve;
          script.onerror = reject;
          script.src = src;
          document.head.append(script);
        });
      }
      const canvas = document.createElement("canvas");
      Object.assign(canvas, { width: 64, height: 48 });
      document.body.append(canvas);
      const inputs = [0.125, 0.5, 0.875];
      let index = 0;
      const detector = { fft: [0], tick() { this.fft[0] = inputs[index++]; } };
      const options = { canvas, autoLoop: false, detectAudio: true, makeGlobal: false, enableStreamCapture: false,
        adapters: { createAudio: () => detector }, forceWebGL: src.includes('forceWebGL') };
      const runtime = window.Triode.create ? await window.Triode.create(options) : new window.Triode(options);
      const { solid, a, o0, render } = runtime.synth;
      solid(a.bin(0), 0, 0, 1).out({ to: o0 });
      render(o0);
      const readCanvas = document.createElement('canvas');
      readCanvas.width = readCanvas.height = 1;
      const context = readCanvas.getContext('2d');
      context.globalCompositeOperation = 'copy';
      const values = inputs.map(() => {
        runtime.tick(16);
        context.drawImage(canvas, 32, 24, 1, 1, 0, 0, 1, 1);
        return { rgba: Array.from(context.getImageData(0, 0, 1, 1).data), time: runtime.synth.time };
      });
      runtime.dispose();
      return { values, samples: index };
    }, bundle.href);
  }
  const archivedExamples = new Set(await archivePage.locator("#example-select option")
    .evaluateAll(options => options.map(option => option.value)));
  assert.ok(archivedExamples.has("scene-texture-bridge-jsx"));
  const oldAudio = await audioTrace(archivePage, new URL("dist/triode.js", archive));
  const newAudio = await audioTrace(archivePage, new URL("dist/triode.js" + (forceWebGL ? "?forceWebGL" : ""), site));
  assert.deepEqual(newAudio, oldAudio);
  assert.ok(newAudio.values.every(({ rgba }, index) => Math.abs(rgba[0] - [32, 128, 223][index]) <= 1),
    JSON.stringify(newAudio.values));
  const ports = {};
  for (const { id: example, params } of editorExamples) {
    if (!archivedExamples.has(example)) continue;
    const defaults = Object.fromEntries(params.map(({ name, value }) => [name, value]));
    const original = example;
    const old = await presetSnapshot(archivePage, archive, original, defaults, "Scene committed", original + "-archive");
    const current = await presetSnapshot(
      page, site, example, defaults, "Scene committed", original + "-candidate",
      { dimensions: old.image.dimensions },
    );
    const columns = example === "instanced-columns-jsx";
    const sliders = [...(columns ? columnControls : []), ...params.filter(({ options }) => !options)];
    if (["terrain-displacement-jsx", "instanced-columns-jsx", "line-loop-thread-jsx", "dots-storm-jsx", "points-trail-jsx",
      "points-waves-jsx", "dynamic-instancing-jsx", "afterimage-jsx"].includes(example)) {
      const expected = sliders.map(({ name, min, max, step, value }) => ({
        id: "param-" + name, min: String(min), max: String(max), step: String(step), value: String(value),
      }));
      const sorted = (controls) => controls.toSorted((a, b) => a.id.localeCompare(b.id));
      assert.deepEqual(columns ? sorted(current.controls) : current.controls,
        columns ? sorted(expected) : expected, example + " exposes the restored preset controls");
    } else {
      assert.deepEqual(current.controls, old.controls, example + " retains the original controls");
    }
    assert.equal(current.controls.length, sliders.length);
    const first = await get();
    await page.waitForFunction((time) => window.readPlayground().time > time + 0.15, first.time);
    const second = await get();
    const coloredPixels = await page.evaluate(() => window.countColoredPixels());
    if (old.image.visible > 0) assert.ok(coloredPixels > 0, example + " must render visible pixels");
    const control = sliders[0];
    const changed = String(control.value === control.min ? control.max : control.min);
    await page.locator(`[id="param-${control.name}"]`).evaluate((slider, value) => {
      slider.value = value;
      slider.dispatchEvent(new window.Event("input", { bubbles: true }));
    }, changed);
    const parameterState = await page.locator(`[data-parameter="${control.name}"]`).getAttribute("data-parameter-state");
    if (parameterState === "pending") {
      await editor.press("Control+Shift+Enter");
      await waitStatus("Scene committed");
    } else {
      assert.equal(parameterState, "live");
      await waitStatus("Parameters applied (live)");
    }
    const edited = await get();
    const editedPixels = await page.evaluate(() => window.countColoredPixels());
    ports[example] = { ...compareImages(old, current), first, second, coloredPixels,
      control: control.name, changed, edited, editedPixels };
  }
  await archivePage.close();
  await releaseStageSize();

  const mediaUrl = await page.evaluate(() => new Promise((resolve, reject) => {
    const canvas = document.createElement("canvas");
    Object.assign(canvas, { width: 32, height: 32 });
    const context = canvas.getContext("2d");
    const stream = canvas.captureStream(20);
    const recorder = new window.MediaRecorder(stream);
    const data = [];
    recorder.addEventListener("dataavailable", (event) => { data.push(event.data); });
    recorder.addEventListener("error", reject, { once: true });
    recorder.addEventListener("stop", () => {
      stream.getTracks().forEach((track) => track.stop());
      resolve(URL.createObjectURL(new Blob(data, { type: recorder.mimeType })));
    }, { once: true });
    recorder.start();
    let frame = 0;
    const timer = setInterval(() => {
      context.fillStyle = frame % 2 ? "#ee1010" : "#cc2020";
      context.fillRect(0, 0, 32, 32);
      if (++frame === 7) {
        clearInterval(timer);
        recorder.stop();
      }
    }, 55);
  }));
  await cue("s0.initVideo(" + JSON.stringify(mediaUrl) + "); src(s0).out(o0); render(o0);");
  const video = await get();
  assert.equal(video.media[0].width, 32);
  assert.ok(video.rgba.every(([r, g, b]) => r > 150 && g < 65 && b < 65), JSON.stringify(video.rgba));
  await cue("s0.clear();");
  await page.evaluate((url) => URL.revokeObjectURL(url), mediaUrl);

  await cue("s0.initCam(); src(s0).out(o0); render(o0);");
  const granted = await get();
  assert.ok(granted.media[0].width > 0);
  assert.deepEqual(granted.media[0].tracks, ["live"]);
  await page.evaluate(() => { window.grantedTrack = window.cameraTrack(); });
  await cue("s0.clear();");
  assert.equal(await page.evaluate(() => window.grantedTrack.readyState), "ended");

  // The browser enforces permission policy on the generated HTML response.
  const denyBrowser = browserName === "firefox" ? await firefox.launch({
    firefoxUserPrefs: {
      "media.navigator.streams.fake": true,
      "media.navigator.permission.fake": true,
      "media.navigator.permission.disabled": false,
      "permissions.default.camera": 2,
    },
  }) : null;
  const deniedPage = denyBrowser ? await denyBrowser.newPage({ viewport }) : await context.newPage();
  let denied;
  try {
    if (denyBrowser) {
      await deniedPage.addInitScript(installObservation);
    } else {
      await deniedPage.route((candidateUrl) => candidateUrl.href === url, async (route) => {
        const response = await route.fetch();
        await route.fulfill({ response, headers: { ...response.headers(), "permissions-policy": "camera=()" } });
      });
    }
    await deniedPage.goto(url);
    const deniedEditor = deniedPage.getByLabel("Scene cue");
    await deniedPage.waitForFunction(() => document.querySelector("#status").textContent.startsWith("Scene committed"));
    await deniedEditor.fill("s0.initCam(); solid(1, 0, 0).out(o0);");
    await deniedEditor.press("Control+Shift+Enter");
    await deniedPage.waitForFunction(() => document.querySelector("#status").textContent.startsWith("Media:"),
      null, { timeout: 12000 });
    denied = await deniedPage.locator("#status").textContent();
    assert.equal((await deniedPage.evaluate(() => window.readPlayground())).media[0].id, undefined);
  } finally {
    await deniedPage.close();
    await denyBrowser?.close();
  }

  const capture = page.waitForEvent("download");
  await cue("screencap();");
  const download = await capture;
  assert.ok(download.suggestedFilename().endsWith(".png"));

  await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    Object.assign(canvas, { width: 48, height: 32 });
    const context = canvas.getContext("2d");
    let frame = 0;
    const paint = () => {
      context.fillStyle = ++frame % 2 ? "#29b967" : "#1ea958";
      context.fillRect(0, 0, 48, 32);
    };
    paint();
    const stream = canvas.captureStream(15);
    window.screenTimer = window.setInterval(paint, 65);
    window.screenTrack = stream.getVideoTracks()[0];
    Object.defineProperty(navigator.mediaDevices, "getDisplayMedia", {
      configurable: true,
      value: async (constraints) => {
        window.screenConstraints = constraints;
        return stream;
      },
    });
  });
  await cue("s0.initScreen(); src(s0).out(o0); render(o0);");
  await page.waitForFunction(() => window.readPlayground().rgba.every(([r, g, b]) => g > r && g > b));
  const screen = await get();
  assert.equal(screen.media[0].width, 48);
  assert.ok(screen.rgba.every(([r, g, b]) => g > r && g > b), JSON.stringify(screen.rgba));
  await cue("s0.clear();");
  await page.evaluate(() => window.clearInterval(window.screenTimer));
  assert.equal(await page.evaluate(() => window.screenTrack.readyState), "ended");
  const screenConstraints = await page.evaluate(() => window.screenConstraints);
  assert.deepEqual(screenConstraints, { video: true });

  await cue("vidRecorder.start();");
  const recording = await page.evaluate(() => window.fixtureRuntime.synth.vidRecorder.mediaRecorder.state);
  assert.equal(recording, "recording");
  await cue("osc(8, 0.2, 0.5).out(o0); render(o0);");
  await page.waitForTimeout(400);
  const recorded = page.waitForEvent("download");
  await cue("vidRecorder.stop();");
  const recordingDownload = await recorded;
  assert.ok(recordingDownload.suggestedFilename().endsWith(".webm"));
  const recordedBytes = [];
  for await (const chunk of await recordingDownload.createReadStream()) recordedBytes.push(chunk);
  const webm = Buffer.concat(recordedBytes);
  assert.ok(webm.length > 100 && webm.subarray(0, 4).toString("hex") === "1a45dfa3");

  assert.deepEqual([...offlineViolations], []);
  console.log(JSON.stringify({
    browser: browserName, version: browser.version(), viewport, script, sha256,
    renderer: initial.renderer, baseline, baselineDimensions, parity, audio: newAudio, ports,
    bridge: { comparison: bridgeComparison, points, native: nativeBridge, resized: resizedBridge, red, green },
    lineLoop: { firstFrame: lineFirstFrame, trailResponse: lineTrailResponse },
    dotsStorm: { firstFrame: dotsFirst.image, largeFirstFrame: dotsLarge.image, longerTrail: dotsLonger.image, shorterTrail: dotsShorter.image },
    pointsTrail: { firstFrame: pointsFirst.image, trailResponse: trailResponses["points-trail-jsx"] },
    noiseLines: { trailResponse: trailResponses["noise-lines-jsx"] },
    terrainTextureCamera: { before: columnsCamera, after: terrainTextureCamera }, trailSwitch, columnDepths,
    mediaPermissions: { granted: granted.media[0], denied, tracksStoppedOnClear: true },
    video: { width: video.media[0].width, rgba: video.rgba },
    capture: {
      screenshot: download.suggestedFilename(),
      screen: { fixture: "canvas capture stream", screenConstraints, rgba: screen.rgba, trackEnded: true },
      recording: { filename: recordingDownload.suggestedFilename(), bytes: webm.length },
    },
    externalRequests: [...offlineViolations],
  }, null, 2));
} finally {
  await browser.close();
}

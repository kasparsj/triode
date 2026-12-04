import assert from "node:assert/strict";
import { createServer } from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, firefox } from "playwright";
import { playgroundExamples } from "../../site/playground/examples.js";
import {
  editorExamples, fluidBlueSketchUrl, imagePaletteSketchUrl, textureLayoutSketchUrl, waveformScopeSketchUrl,
} from "../../site/playground-r3f/example-ports.js";
import { cueDestinations, cueRange } from "../../site/playground-r3f/cue-source.js";
import { checkLiveCueRehearsals } from "./live-cue-rehearsals.mjs";
import { checkTerrainComponentPilot } from "./terrain-component-pilot.mjs";
import { checkColumnFields } from "./column-fields.mjs";
import { checkBandLimitedFbm } from "./band-limited-fbm.mjs";
import { checkAudioBandHistory } from "./audio-band-history.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..", "..");
const siteDistDir = path.resolve(rootDir, process.env.SITE_OUT_DIR || "site-dist");

const PAGE_TIMEOUT_MS = 45000;
const RENDER_SETTLE_MS = 450;
const PLAYGROUND_SETTLE_MS = 300;
const texturedBoxId = "textured-box-jsx";
const upstreamExamples = "https://github.com/mrdoob/three.js/blob/181e04eea8b569dc09048f9dc644310ed6b745a6/examples/";
const forcedWebgl2 = process.argv.includes("--force-webgl2");
const expectedBackend = forcedWebgl2 ? "webgl2"
  : process.argv.includes("--require-webgpu") ? "webgpu" : undefined;
const hostedTestUrls = [
  [textureLayoutSketchUrl, process.env.TRIODE_TEXTURE_LAYOUT_TEST_URL],
  [waveformScopeSketchUrl, process.env.TRIODE_WAVEFORM_SCOPE_TEST_URL],
  [fluidBlueSketchUrl, process.env.TRIODE_FLUID_BLUE_TEST_URL],
  [imagePaletteSketchUrl, process.env.TRIODE_IMAGE_PALETTE_TEST_URL],
].filter(([, local]) => local);

function hostedAssetUrl(url) {
  const [hosted, local] = hostedTestUrls.find(([prefix]) => url.startsWith(prefix)) ?? [];
  return local ? new URL(url.slice(hosted.length), local).href : url;
}

async function routeHostedAssets(page) {
  for (const [hosted] of hostedTestUrls) {
    await page.route(`${hosted}**`, async (route) => {
      const response = await route.fetch({ url: hostedAssetUrl(route.request().url()) });
      await route.fulfill({ response });
    });
  }
}

function checkRenderer(rendering) {
  if (!expectedBackend) return;
  assert.equal(rendering?.backend, expectedBackend);
  if (expectedBackend === "webgpu") assert.equal(rendering.adapter.isFallbackAdapter, false);
}

function selectedBackend(url) {
  if (forcedWebgl2) url.searchParams.set("backend", "webgl2");
  return url;
}


const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};

const resolvePath = (requestPath) => {
  const cleanPath = requestPath.split("?")[0];
  // The archived GUI fixture checks the repository's vendored copy first.
  if (cleanPath === "/vendor/dat.gui.min.js") {
    return path.join(rootDir, "vendor/dat.gui.min.js");
  }
  const relativePath = decodeURIComponent(cleanPath).replace(/^\/+/, "");
  const filePath = path.resolve(siteDistDir, relativePath);

  if (!filePath.startsWith(siteDistDir + path.sep)) {
    return null;
  }

  return filePath;
};

const server = createServer(async (req, res) => {
  try {
    const urlPath = req.url || "/";
    const filePath = resolvePath(
      urlPath === "/" ? "/examples/index.html" : urlPath,
    );
    if (!filePath) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }

    const data = await fs.readFile(filePath);
    const ext = path.extname(filePath);
    res.writeHead(200, {
      "content-type": contentTypes[ext] || "application/octet-stream",
      "cache-control": "no-store",
      // This legacy fixture loads dat.gui, which saves settings on unload.
      ...(urlPath === "/legacy-playground/examples/cmp-stack.html"
        ? { "permissions-policy": "unload=(self)" }
        : {}),
    });
    res.end(data);
  } catch (_error) {
    res.writeHead(404);
    res.end("Not found");
  }
});

const listen = () =>
  new Promise((resolve, reject) => {
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
    server.on("error", reject);
  });

const closeServer = () =>
  new Promise((resolve) => {
    server.close(() => resolve());
  });

const collectExamplePages = async () => {
  const examplesDir = path.join(siteDistDir, "examples");
  const files = [];
  const queue = [examplesDir];

  while (queue.length > 0) {
    const current = queue.shift();
    const entries = await fs.readdir(current, { withFileTypes: true });

    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index];
      const absolutePath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        queue.push(absolutePath);
        continue;
      }
      if (entry.isFile() && entry.name.endsWith(".html")) {
        const relativePath = path
          .relative(siteDistDir, absolutePath)
          .split(path.sep)
          .join("/");
        if (relativePath !== "examples/index.html") {
          files.push(relativePath);
        }
      }
    }
  }

  return files.sort((left, right) => left.localeCompare(right));
};

const attachErrorCollectors = (page, siteUrl) => {
  const runtimeErrors = [];
  const implicitFavicon = new URL("/favicon.ico", siteUrl).href;

  page.on("pageerror", (error) => {
    runtimeErrors.push(`pageerror: ${error.message}`);
  });

  page.on("console", (msg) => {
    if (msg.type() !== "error") {
      return;
    }
    const message = msg.text();
    const { url } = msg.location();
    const missingResource = /status of 404\b/.test(message);
    if (missingResource ? url === implicitFavicon : /dat\.gui/i.test(message)) return;
    runtimeErrors.push(`console error: ${message}${url ? ` (${url})` : ""}`);
  });

  return runtimeErrors;
};

const runGeneratedExampleChecks = async (browser, baseUrl, pages) => {
  const failures = [];

  for (let index = 0; index < pages.length; index += 1) {
    const relativePage = pages[index];
    const page = await browser.newPage();
    const runtimeErrors = attachErrorCollectors(page, baseUrl);

    try {
      await page.goto(`${baseUrl}/${relativePage}`, {
        waitUntil: "load",
        timeout: PAGE_TIMEOUT_MS,
      });
      await page.waitForSelector("canvas", { timeout: PAGE_TIMEOUT_MS });
      await page.waitForTimeout(RENDER_SETTLE_MS);

      const diagnostics = await page.evaluate(() => {
        const canvas = document.querySelector("canvas");
        const errorBanner = document.getElementById("error-banner");
        return {
          canvasWidth: canvas ? canvas.width : 0,
          canvasHeight: canvas ? canvas.height : 0,
          errorBannerText: errorBanner ? errorBanner.textContent.trim() : "",
        };
      });

      assert.ok(
        diagnostics.canvasWidth > 0 && diagnostics.canvasHeight > 0,
        "canvas dimensions are invalid",
      );
      assert.equal(
        diagnostics.errorBannerText,
        "",
        "example error banner is populated",
      );
      assert.deepEqual(
        runtimeErrors,
        [],
        `runtime errors:\n${runtimeErrors.join("\n")}`,
      );
    } catch (error) {
      failures.push(
        `- ${relativePage}: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      await page.close();
    }
  }

  return failures;
};

const runPlaygroundPresetChecks = async (browser, playgroundUrl, presetIds, readyStatus) => {
  const failures = [];

  for (let index = 0; index < presetIds.length; index += 1) {
    const presetId = presetIds[index];
    const page = await browser.newPage();
    const runtimeErrors = attachErrorCollectors(page, playgroundUrl);

    try {
      const url = new URL(playgroundUrl);
      if (presetId) url.searchParams.set("example", presetId);
      if (readyStatus === "Scene committed") {
        selectedBackend(url);
        await page.addInitScript(() => {
          window.observeTriodePlayground = runtime => { window.triodeRendering = runtime.rendering; };
        });
      }
      await page.goto(url.href, {
        waitUntil: "load",
        timeout: PAGE_TIMEOUT_MS,
      });

      await page.waitForFunction(
        (ready) => document.querySelector("#status")?.textContent.startsWith(ready)
          || Boolean(document.querySelector("#error:not([hidden])")?.textContent.trim()),
        readyStatus,
        { timeout: PAGE_TIMEOUT_MS, polling: 100 },
      );

      await page.waitForTimeout(PLAYGROUND_SETTLE_MS);
      if (readyStatus === "Scene committed") checkRenderer(await page.evaluate(() => window.triodeRendering));

      const diagnostics = await page.evaluate(() => {
        const status = document.getElementById("status");
        const error = document.getElementById("error");
        const canvas = document.getElementById("playground-canvas");
        return {
          status: status ? status.textContent : "",
          errorText: error ? error.textContent.trim() : "",
          errorHidden: error ? error.hidden : true,
          canvasWidth: canvas ? canvas.width : 0,
          canvasHeight: canvas ? canvas.height : 0,
        };
      });

      assert.ok(
        diagnostics.status.startsWith(readyStatus),
        `expected ${readyStatus}, got ${diagnostics.status}`,
      );
      assert.ok(
        diagnostics.errorHidden || diagnostics.errorText === "",
        "playground error panel contains output",
      );
      assert.ok(
        diagnostics.canvasWidth > 0 && diagnostics.canvasHeight > 0,
        "playground canvas dimensions are invalid",
      );
      assert.deepEqual(
        runtimeErrors,
        [],
        `runtime errors:\n${runtimeErrors.join("\n")}`,
      );
    } catch (error) {
      failures.push(
        `- ${playgroundUrl}, ${presetId ?? "default sketch"}: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      await page.close();
    }
  }

  return failures;
};

// Each case specifies a representative control edit, a minimum percentage of
// contrasting pixels, and a minimum percentage span on both stage axes. Sparse
// lines and points may cover little area while still spanning the stage.
// The last value, when present, is the minimum percentage of moving pixels.
const visibilityCases = {
  "mandelbrot":                ["zoom", 1.2, 8, 24],
  "texture-layout":            ["density", 8, 4, 20, 0.5],
  "image-palette":              ["swatchCount", 2, 20, 40],
  "waveform-scope":             ["frequencyRatio", 4, 1, 25, 0.2],
  "fluid-blue":                 ["viscosity", 0.8, 8, 50, 0.2],
  "band-limited-fbm":           ["scale", 10, 0.6, 8],
  "scene-texture-bridge-jsx": ["grid", 50, 2, 15],
  "textured-box-jsx":         ["noiseScale", 3, 4, 20],
  "torus-pulse-jsx":          ["ringRadius", 1.1, 3, 20],
  "line-loop-thread-jsx":     ["segments", 304, 0.2, 15],
  "points-trail-jsx":         ["grid", 280, 1, 20],
  "terrain-displacement-jsx": ["displacement", 2.2, 3, 20],
  "orbit-cluster-jsx":        ["count", 30, 0.3, 15],
  "instanced-columns-jsx":    ["count", 900, 3, 20],
  "noise-lines-jsx":          ["count", 700, 0.5, 20],
  "kaleid-plane-jsx":         ["sides", 12, 8, 30],
  "world-fog-lattice-jsx":    ["far", 12, 3, 20, 0.5],
  "dots-storm-jsx":           ["brightness", 0.35, 5, 25],
  "repeat-plane-jsx":         ["repeatX", 9, 8, 30],
  "feedback-kaleid":          ["sides", 12, 8, 30],
  "afterimage-jsx":           ["damping", 0.995, 2, 15],
  "render-to-texture-jsx":    ["phase", 2.5, 15, 50],
  "geometry-colors-jsx":      ["wireframe", 0, 3, 15],
  "morph-targets-jsx":        ["spherify", 1, 3, 15],
  "dashed-lines-jsx":         ["angle", 0.9, 0.1, 15],
  "points-waves-jsx":         ["cameraHeight", 12, 0.2, 20],
  "dynamic-instancing-jsx":   ["count", 500, 2, 15],
  "dynamic-water-geometry-jsx": ["speed", 0.5, 10, 25],
  "draw-range-jsx":           ["distance", 0, 0.1, 15],
  "spline-extrusion-jsx":     ["segments", 200, 1, 10],
};

const liveVisibilityControls = new Set([
  "mandelbrot",
  "texture-layout",
  "image-palette",
  "waveform-scope",
  "fluid-blue",
  "kaleid-plane-jsx", "dots-storm-jsx", "repeat-plane-jsx", "feedback-kaleid", "afterimage-jsx",
  "render-to-texture-jsx", "morph-targets-jsx", "points-waves-jsx",
  "dynamic-water-geometry-jsx", "draw-range-jsx",
]);

function installPlaygroundCapture({ fixedTrail = false, observeHostedParameters = false, checkPalette = false } = {}) {
  if (observeHostedParameters) {
    const postMessage = window.MessagePort.prototype.postMessage;
    window.MessagePort.prototype.postMessage = function (message, ...args) {
      if (message?.type === "render") window.hostedParameters = message.parameters;
      return postMessage.call(this, message, ...args);
    };
  }
  window.observeTriodePlayground = (runtime) => {
    const { canvas, rendering, presentation } = runtime;
    const copy = document.createElement('canvas');
    const context = copy.getContext('2d', { willReadFrequently: true });
    window.triodeRendering = rendering;
    const readPixels = () => {
      const { width, height } = canvas;
      if (copy.width !== width || copy.height !== height) Object.assign(copy, { width, height });
      context.globalCompositeOperation = 'copy';
      context.drawImage(canvas, 0, 0);
      return context.getImageData(0, 0, width, height).data;
    };

    if (fixedTrail) {
      const tick = runtime.tick.bind(runtime);
      const draw = presentation.draw;
      let seed = 17;
      runtime.synth.random.setfn(() => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 0x100000000;
      });
      // Allow pending cues to commit without advancing the trail between samples.
      runtime.tick = () => {
        if (document.getElementById("status").textContent.startsWith("Preparing")) tick(0);
      };
      window.sampleTrailFrame = () => {
        let sample;
        presentation.draw = function (...args) {
          draw.apply(this, args);
          const pixels = readPixels();
          sample = {
            corner: Array.from(pixels.subarray(0, 3)),
            visible: pixels.some((channel, index) => index % 4 !== 3 && channel !== 0),
          };
        };
        try {
          tick(1000 / 60);
          return sample;
        } finally {
          presentation.draw = draw;
        }
      };
      window.rejectNextTrailDraw = () => {
        const output = runtime.o[2];
        const prepare = output.prepareGraph;
        output.prepareGraph = (...args) => {
          output.prepareGraph = prepare;
          const graph = prepare.apply(output, args);
          graph.passes[0].draw = () => { throw new Error("Injected trail draw failure"); };
          return graph;
        };
      };
      return;
    }

    window.readPresetDisplay = () => runtime.output.label;
    window.readPresetSource = () => runtime.s[0].src?.toDataURL();
    window.readPresetSourceVersion = () => runtime.s[0].tex?.version;
    const graphIds = new WeakMap();
    let nextGraphId = 0;
    window.readPresetGraphs = () => runtime.o.map(({ passes }) => passes.map(pass => {
      if (!graphIds.has(pass)) graphIds.set(pass, ++nextGraphId);
      return graphIds.get(pass);
    }));
    const measure = (previousPixels) => {
      const { width, height } = canvas;
      const pixels = readPixels();
      // Use the dominant RGB bucket as the reference so both dark and colored
      // backgrounds work, including a subject that extends into a corner.
      const histogram = new Uint32Array(4096);
      let dominant = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const bucket = (pixels[i] >> 4) * 256 + (pixels[i + 1] >> 4) * 16 + (pixels[i + 2] >> 4);
        if (++histogram[bucket] > histogram[dominant]) dominant = bucket;
      }
      const reference = [(dominant >> 8), (dominant >> 4) & 15, dominant & 15]
        .map((channel) => channel * 16 + 8);
      let contrastPixels = 0;
      let minX = width;
      let minY = height;
      let maxX = -1;
      let maxY = -1;
      let changedPixels = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        if (previousPixels && Math.max(
          Math.abs(pixels[i] - previousPixels[i]),
          Math.abs(pixels[i + 1] - previousPixels[i + 1]),
          Math.abs(pixels[i + 2] - previousPixels[i + 2]),
        ) >= 32) changedPixels++;
        const contrast = Math.max(
          Math.abs(pixels[i] - reference[0]),
          Math.abs(pixels[i + 1] - reference[1]),
          Math.abs(pixels[i + 2] - reference[2]),
        );
        if (contrast < 32) continue;
        contrastPixels++;
        const x = (i / 4) % width;
        const y = Math.floor(i / 4 / width);
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
      const percent = (part, whole) => 100 * part / whole;
      const sample = {
        width, height, reference, contrastPixels,
        contrastPercent: percent(contrastPixels, width * height),
        spanX: contrastPixels ? percent(maxX - minX + 1, width) : 0,
        spanY: contrastPixels ? percent(maxY - minY + 1, height) : 0,
      };
      if (previousPixels) sample.motionPercent = percent(changedPixels, width * height);
      return { sample, pixels };
    };

    let paletteReference;
    function measurePalette(pixels) {
      const source = runtime.s[0].src;
      const row = source.getContext("2d").getImageData(0, 0, source.width, 1).data;
      const colors = new Map();
      for (let i = 0; i < row.length; i += 4) {
        const rgb = row.slice(i, i + 3);
        colors.set(rgb.join(","), rgb);
      }
      const swatches = [...colors.values()];
      let matched = 0;
      for (let i = 0; i < pixels.length; i += 32) {
        if (swatches.some(rgb => rgb.every((value, j) => Math.abs(value - pixels[i + j]) <= 3))) {
          matched++;
        }
      }
      return {
        width: source.width, height: source.height, colors: swatches.map(rgb => Array.from(rgb)),
        matchedPercent: 100 * matched / Math.ceil(pixels.length / 32),
      };
    }

    window.capturePresetVisibility = (trackMotion) => {
      const draw = presentation.draw;
      const samples = window.presetVisibilitySamples = [];
      let frames = 0;
      let previousPixels;
      // Read the presented buffer during rendering, before the browser clears
      // it. Sample spaced frames so one animation phase cannot decide the test.
      presentation.draw = function (...args) {
        draw.apply(this, args);
        if (++frames % 8 !== 0) return;
        const { sample, pixels } = measure(checkPalette ? paletteReference : previousPixels);
        if (checkPalette) sample.palette = measurePalette(pixels);
        samples.push(sample);
        if (trackMotion) previousPixels = pixels;
        if (samples.length === 3) {
          if (checkPalette) paletteReference ??= pixels;
          presentation.draw = draw;
        }
      };
    };
  };
}

async function checkFluidBlueControls(page, graphs) {
  const frame = () => page.evaluate(() => window.readPresetSource());
  const version = () => page.evaluate(() => window.readPresetSourceVersion());
  const waitForFrames = async (count) => page.waitForFunction(
    (target) => window.readPresetSourceVersion() >= target,
    (await version()) + count,
    { timeout: PAGE_TIMEOUT_MS, polling: 50 },
  );
  const setLive = async (name, value) => {
    const row = page.locator(`[data-parameter="${name}"]`);
    if (name === "reset") await row.locator("select").selectOption(String(value));
    else await row.locator('input[type="number"]').fill(String(value));
    assert.equal(await row.getAttribute("data-parameter-state"), "live");
    assert.equal(await page.locator("#status").textContent(), "Parameters applied (live)");
    await waitForFrames(3);
  };
  const connection = 'iframe[title="Triode extension"]';
  const iframe = await page.locator(connection).elementHandle();
  const moving = await frame();
  assert.match(moving, /^data:image\/png/);
  await waitForFrames(4);
  assert.notEqual(await frame(), moving, "source pixels advance with no parameter changes");

  await setLive("speed", 0);
  const paused = await frame();
  await waitForFrames(4);
  assert.equal(await frame(), paused, "speed 0 holds the source while frame requests continue");

  await setLive("reset", 1);
  const initial = await frame();
  assert.notEqual(initial, paused, "reset returns the advanced source to its initial pattern");
  await setLive("speed", 1.5);
  assert.notEqual(await frame(), initial, "positive speed resumes the simulation");
  await setLive("speed", 0);
  await setLive("reset", 0);
  assert.equal(await frame(), initial, "either reset direction returns the same source pixels");
  assert.deepEqual(await page.evaluate(() => window.readPresetGraphs()), graphs);
  assert.equal(await iframe.evaluate((node, selector) => node === document.querySelector(selector), connection), true);
  console.log("Fluid Blue received animated frames, paused and resumed, and reset in both directions in place.");
}

const runVisibilityChecks = async (browser, baseUrl, only) => {
  const parameterizedPresets = editorExamples.filter(({ params }) => params.length > 0);
  assert.deepEqual(Object.keys(visibilityCases).sort(), parameterizedPresets.map(({ id }) => id).sort());
  const failures = [];
  for (const { id, params } of parameterizedPresets) {
    if (only && id !== only) continue;
    const [control, value, minContrast, minSpan, minMotion] = visibilityCases[id];
    const componentControl = id === "instanced-columns-jsx";
    const checkPalette = id === "image-palette";
    const sourceEdits = id === "texture-layout" ? [["seed", 43]]
      : id === "waveform-scope" ? [["mix", 0.8], ["phase", 90]] : checkPalette ? [] : null;
    const parameterKey = componentControl ? "component:o0:column-field:Columns:" + control : control;
    const page = await browser.newPage();
    const runtimeErrors = attachErrorCollectors(page, baseUrl);
    const status = page.locator("#status");
    const waitForCommit = (previous = "") => page.waitForFunction((old) => {
      const current = document.getElementById("status").textContent;
      return (current !== old && /^(Scene committed|Parameters applied)/.test(current))
        || Boolean(document.querySelector("#error:not([hidden])")?.textContent.trim());
    }, previous, { timeout: PAGE_TIMEOUT_MS, polling: 100 });
    const checkVisibility = async (variant) => {
      assert.match(await status.textContent(), /^(Scene committed|Parameters applied)/, `${id} ${variant} cue`);
      assert.equal(await page.locator("#error:not([hidden])").count(), 0, "Playground error panel is open");
      await page.evaluate((trackMotion) => window.capturePresetVisibility(trackMotion), minMotion !== undefined);
      await page.waitForFunction(() => window.presetVisibilitySamples?.length === 3,
        null, { timeout: PAGE_TIMEOUT_MS, polling: 100 });
      const { samples, rendering } = await page.evaluate(() => ({
        samples: window.presetVisibilitySamples, rendering: window.triodeRendering,
      }));
      checkRenderer(rendering);
      console.log(JSON.stringify({ browser: browser.browserType().name(), version: browser.version(),
        rendering, preset: id, variant, minContrast, minSpan, minMotion, samples }));
      const visibleFrames = samples.filter(({ contrastPercent, spanX, spanY }) =>
        contrastPercent >= minContrast && spanX >= minSpan && spanY >= minSpan);
      if (visibleFrames.length < 2) {
        failures.push(`- ${id} ${variant}: expected at least two frames with ${minContrast}% contrasting pixels and ${minSpan}% span on both stage axes`);
      }
      if (minMotion !== undefined && !samples.slice(1).every(({ motionPercent }) => motionPercent >= minMotion)) {
        failures.push(`- ${id} ${variant}: expected at least ${minMotion}% of pixels to change between sampled frames`);
      }
      if (checkPalette) {
        const colors = variant === "default" ? params[0].value : value;
        const sampleColors = [[55, 71, 86], [141, 87, 107], [220, 145, 113]];
        for (const { palette, motionPercent } of samples) {
          assert.equal(palette.width, 512);
          assert.equal(palette.height, 1);
          assert.equal(palette.colors.length, colors);
          assert.ok(palette.matchedPercent > 95, "The patch samples the palette strip colors");
          if (variant === "default") {
            assert.ok(sampleColors.every(expected => palette.colors.some(rgb =>
              rgb.every((channel, i) => Math.abs(channel - expected[i]) <= 8))),
            "The default palette contains the sample's blue-gray, rose, and apricot");
          } else {
            assert.ok(motionPercent > 10, "The swatch count visibly changes the patch");
          }
        }
      }
    };

    try {
      if (sourceEdits || id === "fluid-blue") await routeHostedAssets(page);
      await page.addInitScript(installPlaygroundCapture, { observeHostedParameters: id === "fluid-blue", checkPalette });
      const url = new URL(`${baseUrl}/playground/index.html`);
      if (id !== texturedBoxId) url.searchParams.set("example", id);
      selectedBackend(url);
      await page.goto(url.href, { timeout: PAGE_TIMEOUT_MS });
      await waitForCommit();
      assert.equal(await page.locator("#example-select").inputValue(), id);
      const controlRow = page.locator(`[data-parameter="${parameterKey}"]`);
      const numberInput = controlRow.locator('input[type="number"]');
      const defaultValue = componentControl ? 50000 : params.find(({ name }) => name === control).value;
      assert.equal(await numberInput.inputValue(), String(defaultValue));
      await checkVisibility("default");

      const previous = await status.textContent();
      const field = page.getByLabel("Scene cue");
      const source = await field.inputValue();
      const readGraphs = () => page.evaluate(() => window.readPresetGraphs());
      const readDisplay = () => page.evaluate(() => window.readPresetDisplay());
      const before = await readGraphs();
      const output = await readDisplay();
      const readSource = () => page.evaluate(() => window.readPresetSource());
      const sourceFrame = sourceEdits ? await readSource() : null;
      if (sourceEdits) assert.match(sourceFrame, /^data:image\/png/);
      await numberInput.fill(String(value));
      assert.equal(await numberInput.inputValue(), String(value));
      if (liveVisibilityControls.has(id)) {
        assert.equal(await controlRow.getAttribute("data-parameter-state"), "live");
        assert.equal(await status.textContent(), "Parameters applied (live)");
        assert.deepEqual(await readGraphs(), before, `${id} retains published passes while changing ${control}`);
      } else {
        assert.equal(await controlRow.getAttribute("data-parameter-state"), "pending");
        assert.deepEqual(await readGraphs(), before, `${id} defers ${control} until Run`);
        const gesture = componentControl ? "buffer" : "block";
        const offset = componentControl ? 0 : source.indexOf(`params.${control}`);
        assert.ok(offset >= 0, `${id} exposes ${control} in its editor source`);
        const destinations = cueDestinations(source, cueRange(source, offset, offset, gesture), gesture);
        await field.evaluate((editor, caret) => editor.setSelectionRange(caret, caret), offset);
        await field.press(componentControl ? "Control+Shift+Enter" : "Alt+Enter");
        await waitForCommit(previous);
        assert.match(await status.textContent(), /^Scene committed/);
        assert.equal(await controlRow.getAttribute("data-parameter-state"), "applied");
        const after = await readGraphs();
        for (const [slot, passes] of after.entries()) {
          if (destinations.has(`o${slot}`)) assert.notDeepEqual(passes, before[slot]);
          else assert.deepEqual(passes, before[slot]);
        }
      }
      if (sourceEdits) {
        const waitForSourceChange = (previous) => page.waitForFunction((old) => {
          const current = window.readPresetSource();
          return current && current !== old;
        }, previous, { timeout: PAGE_TIMEOUT_MS, polling: 100 });
        await waitForSourceChange(sourceFrame);
        for (const [name, nextValue] of sourceEdits) {
          const previousFrame = await readSource();
          await page.locator(`[data-parameter="${name}"] input[type="number"]`).fill(String(nextValue));
          await waitForSourceChange(previousFrame);
          assert.equal(await status.textContent(), "Parameters applied (live)");
          assert.deepEqual(await readGraphs(), before, `${id} retains published passes while changing ${name}`);
        }
      }
      assert.equal(await readDisplay(), output, `${id} keeps its display selection`);
      const edits = [[control, value], ...(sourceEdits ?? [])];
      await checkVisibility(edits.map(([name, nextValue]) => `${name}:${nextValue}`).join(", "));
      if (id === "fluid-blue") {
        await page.waitForFunction(viscosity => window.hostedParameters?.viscosity === viscosity, value);
        await checkFluidBlueControls(page, before);
      }

      const draft = source.trimEnd() + "\n// Reopened draft";
      await field.fill(draft);
      await page.waitForURL(shared => shared.searchParams.get("example") === id
        && shared.searchParams.get("code") === draft
        && JSON.parse(shared.searchParams.get("params") || "{}")[parameterKey] === value,
      { timeout: PAGE_TIMEOUT_MS });
      if (id === "fluid-blue" || checkPalette) {
        const shared = new URL(page.url());
        const values = JSON.parse(shared.searchParams.get("params"));
        const fractional = id === "fluid-blue" ? { reset: 0.5 } : { swatchCount: value + 0.25 };
        shared.searchParams.set("params", JSON.stringify({ ...values, ...fractional }));
        await page.goto(shared.href, { timeout: PAGE_TIMEOUT_MS });
        if (id === "fluid-blue") {
          assert.equal(await page.locator('[data-parameter="reset"] select').inputValue(), "0");
        }
      } else {
        await page.reload({ timeout: PAGE_TIMEOUT_MS });
      }
      await status.filter({ hasText: /^Shared sketch loaded/ }).waitFor({ timeout: PAGE_TIMEOUT_MS });
      assert.equal(await field.inputValue(), draft);
      if (!componentControl) assert.equal(await numberInput.inputValue(), String(value));
      await field.press("Control+Shift+Enter");
      await waitForCommit();
      if (id === "fluid-blue") {
        assert.match(await status.textContent(), /^Scene committed/);
        assert.equal(await page.evaluate(() => window.hostedParameters?.reset), 0);
      }
      if (componentControl) assert.equal(await numberInput.inputValue(), String(value));
      assert.equal(await readDisplay(), output);
      assert.deepEqual(runtimeErrors, [], runtimeErrors.join("\n"));
    } catch (error) {
      failures.push(`- ${id}: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      await page.close();
    }
  }
  return failures;
};

const checkDynamicInstancing = async (browser, baseUrl) => {
  const page = await browser.newPage();
  const status = page.locator("#status");
  const speed = page.getByRole("slider", { name: "Rotation Speed" });
  const count = page.getByRole("slider", { name: "Visible instances" });
  const editor = page.getByRole("textbox", { name: "Scene cue" });
  const step = 1000 / 60;
  const indices = [0, 123, 999];
  const position = i => [4.5 - Math.floor(i / 100), 4.5 - Math.floor(i / 10) % 10, 4.5 - i % 10];
  const near = (actual, expected, label) => {
    assert.ok(Math.abs(actual - expected) < 1e-6, `${label}: expected ${expected}, got ${actual}`);
  };
  const checkPose = ({ rotation, instances }, phase) => {
    near(rotation[0], Math.sin(phase / 4), "Lattice X rotation");
    near(rotation[1], Math.sin(phase / 2), "Lattice Y rotation");
    for (const [j, matrix] of instances.entries()) {
      const xyz = position(indices[j]).map(value => 4.5 - value);
      const angle = xyz.reduce((sum, axis) => sum + Math.sin(axis / 4 + phase), 0);
      // The Z basis vector measures Y rotation and the X basis vector measures Z rotation.
      near(matrix[8], Math.sin(angle), `Instance ${indices[j]} Y rotation`);
      near(matrix[5], Math.cos(2 * angle), `Instance ${indices[j]} Z rotation`);
      near(matrix[1], Math.sin(2 * angle), `Instance ${indices[j]} Z rotation`);
    }
  };

  try {
    await page.addInitScript(() => {
      window.observeTriodePlayground = (runtime, host) => {
        const tick = runtime.tick.bind(runtime);
        runtime.tick = () => {
          if (document.getElementById("status").textContent.startsWith("Preparing")) tick(0);
        };
        let initial;
        window.sampleLattice = (milliseconds, frames, indices) => {
          return Array.from({ length: frames }, () => {
            tick(milliseconds);
            const [pass] = runtime.o[0].passes;
            const mesh = pass.scene.getObjectByProperty("isInstancedMesh", true);
            const { geometry, count } = mesh;
            const { camera } = pass;
            initial ??= { pass, mesh, geometry, camera };
            const matrices = mesh.instanceMatrix.array;
            return {
              rotation: mesh.rotation.toArray().slice(0, 3),
              instances: indices.map(i => Array.from(matrices.subarray(i * 16, (i + 1) * 16))),
              grid: Array.from({ length: count }, (_, i) =>
                Array.from(matrices.subarray(i * 16 + 12, i * 16 + 15))),
              count,
              capacity: mesh.instanceMatrix.count,
              commit: host.inspect(runtime.o[0]).commit,
              sameScene: pass === initial.pass && mesh === initial.mesh
                && geometry === initial.geometry && camera === initial.camera,
              camera: { position: camera.position.toArray(), fov: camera.fov, far: camera.far },
              rendering: runtime.rendering,
            };
          });
        };
      };
    });
    const url = selectedBackend(new URL(`${baseUrl}/playground/index.html?example=dynamic-instancing-jsx`));
    const suzanne = page.waitForResponse(response =>
      response.url().endsWith("/models/json/suzanne_buffergeometry.json") && response.ok(),
    { timeout: PAGE_TIMEOUT_MS });
    await Promise.all([page.goto(url.href, { timeout: PAGE_TIMEOUT_MS }), suzanne]);
    await status.filter({ hasText: /^Scene committed/ }).waitFor({ timeout: PAGE_TIMEOUT_MS });
    assert.equal(await speed.inputValue(), "1");
    for (const [name, value] of Object.entries({ min: "0", max: "3", step: "0.05" })) {
      assert.equal(await speed.getAttribute(name), value);
    }
    const sampleLattice = (milliseconds, frames = 1, sampleIndices = indices) => page.evaluate(
      ({ milliseconds, frames, sampleIndices }) => window.sampleLattice(milliseconds, frames, sampleIndices),
      { milliseconds, frames, sampleIndices });
    const sample = async (milliseconds = step, frames = 1) => {
      const poses = await sampleLattice(milliseconds, frames);
      for (const pose of poses) {
        checkRenderer(pose.rendering);
        assert.ok(pose.sameScene, "Slider changes retain the pass, mesh, Suzanne geometry and camera");
        assert.equal(pose.count, 1000);
        assert.deepEqual(pose.grid, Array.from({ length: 1000 }, (_, i) => position(i)));
        assert.deepEqual(pose.camera, { position: [9, 9, 9], fov: 60, far: 100 });
      }
      return poses;
    };
    const setSpeed = async value => {
      await speed.fill(String(value));
      assert.equal(await speed.inputValue(), String(value));
      assert.equal(await status.textContent(), "Parameters applied (live)");
    };

    const before = (await sample(step, 36)).at(-1);
    checkPose(before, 36 / 60);
    await setSpeed(0);
    for (const paused of await sample(step, 6)) {
      assert.deepEqual(paused.rotation, before.rotation, "Pausing must retain the lattice rotation");
      assert.deepEqual(paused.instances, before.instances, "Pausing must retain the instance transforms");
    }

    let phase = 36 / 60;
    const advancing = [];
    for (const rate of [1, 2]) {
      await setSpeed(rate);
      const [transition] = await sample(0);
      checkPose(transition, phase);
      const poses = await sample(step, 3);
      for (const pose of poses) {
        phase += rate / 60;
        checkPose(pose, phase);
      }
      advancing.push(poses.map(pose => pose.rotation[1]));
    }

    const run = async () => {
      const previous = await status.textContent();
      await editor.press("Control+Shift+Enter");
      await waitForCueStatus(page, previous);
    };
    await count.fill("0");
    const countRow = page.locator('[data-parameter="count"]');
    assert.equal(await countRow.getAttribute("data-parameter-state"), "pending");
    const [beforeRun] = await sample(0);
    checkPose(beforeRun, phase);
    await run();
    const [empty] = await sampleLattice(0, 1, []);
    assert.equal(empty.count, 0);
    assert.equal(empty.capacity, 1000);
    assert.equal(empty.sameScene, false);

    await count.fill("1000");
    assert.equal(await countRow.getAttribute("data-parameter-state"), "pending");
    const [stillEmpty] = await sampleLattice(0, 1, []);
    assert.equal(stillEmpty.count, 0);
    await run();
    const [restored] = await sampleLattice(step);
    assert.equal(restored.count, 1000);
    assert.equal(restored.capacity, 1000);
    assert.notEqual(restored.commit, empty.commit);
    assert.deepEqual(restored.grid, before.grid);
    checkPose(restored, 2 / 60);

    const source = await editor.inputValue();
    const poseMarker = "instance.rotation.z =";
    assert.ok(source.includes(poseMarker), "Expected the editable per-instance pose");
    const error = page.locator("#error:visible");
    await editor.fill(source.replace(poseMarker, `throw new Error("Rejected lattice pose");\n${poseMarker}`));
    await editor.press("Control+Shift+Enter");
    await error.filter({ hasText: "Rejected lattice pose" }).waitFor({ timeout: PAGE_TIMEOUT_MS });
    const [retained] = await sampleLattice(0);
    assert.deepEqual(retained, restored, "A trial pose failure preserves the previous lattice and phase");

    await editor.fill(source);
    await run();
    const [{ commit, ...recovered }] = await sampleLattice(step);
    assert.notEqual(commit, restored.commit);
    assert.deepEqual(recovered.rotation, restored.rotation, "A corrected rerun starts at the same cue-local phase");
    assert.deepEqual(recovered.instances, restored.instances);
    assert.equal(await page.locator("#error:not([hidden])").count(), 0);
    console.log(JSON.stringify({ preset: "dynamic-instancing-jsx", rendering: before.rendering,
      count: before.count, pausedFrames: 6, heldY: before.rotation[1], resumedY: advancing[0], doubledY: advancing[1],
      runCounts: [empty.count, restored.count], capacity: restored.capacity,
      retainedCommit: retained.commit, recoveredCommit: commit, recoveredY: recovered.rotation[1] }));
  } finally {
    await page.close();
  }
};

const checkTrailSwitch = async (browser, baseUrl) => {
  const page = await browser.newPage({ viewport: { width: 1260, height: 900 } });
  const status = page.locator("#status");
  const picker = page.locator("#example-select");
  const editor = page.getByLabel("Scene cue");
  const terrain = "terrain-displacement-jsx";
  const waitForStatus = (prefix, previous = "") => page.waitForFunction(({ prefix, previous }) => {
    const current = document.getElementById("status").textContent;
    return current !== previous && current.startsWith(prefix);
  }, { prefix, previous }, { timeout: PAGE_TIMEOUT_MS });
  const selectPreset = async (id, prefix) => {
    const previous = await status.textContent();
    await picker.selectOption(id);
    await waitForStatus(prefix, previous);
  };
  const runCue = async (source) => {
    const previous = await status.textContent();
    await editor.fill(source);
    await editor.press("Control+Shift+Enter");
    await waitForStatus("Scene committed", previous);
  };
  const sampleFrame = async () => {
    const sample = await page.evaluate(() => window.sampleTrailFrame());
    assert.ok(sample, "Expected the trail probe to present a frame");
    return sample;
  };

  page.on("dialog", dialog => dialog.accept());
  try {
    await page.addInitScript(installPlaygroundCapture, { fixedTrail: true });
    const url = selectedBackend(new URL(`${baseUrl}/playground/index.html`));
    url.searchParams.set("example", terrain);
    await page.goto(url.href, { timeout: PAGE_TIMEOUT_MS });
    await waitForStatus("Scene committed");
    const rendering = await page.evaluate(() => window.triodeRendering);
    checkRenderer(rendering);
    const { corner: terrainCorner } = await sampleFrame();
    assert.ok(terrainCorner.some(channel => channel > 32), "Terrain must render a colored corner");

    await runCue("solid(0.7, 0.2, 0.1, 1).out(o2); render(o2);");
    const { corner: seededCorner } = await sampleFrame();
    assert.ok(seededCorner[0] > 128 && seededCorner[1] < 128, "The trail output has a colored history");
    await runCue("src(o2).out(o2); render(o2);");
    assert.deepEqual((await sampleFrame()).corner, seededCorner, "The active cue reads the seeded history");

    await page.evaluate(() => window.rejectNextTrailDraw());
    await selectPreset("line-loop-thread-jsx", "Draw:");
    assert.match(await page.locator("#error").textContent(), /Injected trail draw failure/);
    const rejected = await sampleFrame();
    assert.deepEqual(rejected.corner, seededCorner, "Rejected trail cue leaves the prior o2 history on screen");

    await selectPreset("points-trail-jsx", "Scene committed");
    const points = await sampleFrame();
    assert.deepEqual(points.corner, [0, 0, 0], "Points Trail begins with clean history after Terrain");
    assert.ok(points.visible, "Points Trail draws immediately after the switch");
    console.log(JSON.stringify({ browser: browser.browserType().name(), version: browser.version(),
      rendering, terrainCorner, seededCorner, rejected, points }));
  } finally {
    await page.close();
  }
};

const checkPlaygroundAttribution = async (browser, baseUrl) => {
  const adapted = editorExamples.filter(({ reference }) => reference);
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const picker = page.getByRole("combobox", { name: "Example", exact: true });
  const credit = page.locator("#example-attribution");
  const source = credit.getByRole("link", { name: "Original Three.js source" });
  const license = credit.getByRole("link", { name: "MIT license" });
  const editor = page.getByRole("textbox", { name: "Scene cue" });
  const drawRange = "draw-range-jsx";
  const drawRangeSource = upstreamExamples + "webgl_buffergeometry_drawrange.html";
  const namedCredits = new Map([
    [drawRange, "fernandojsg"],
    ["morph-targets-jsx", "Discover three.js"],
  ]);
  try {
    const url = selectedBackend(new URL(`${baseUrl}/playground/index.html`));
    url.searchParams.set("example", drawRange);
    await page.goto(url.href);
    await credit.waitFor();
    assert.equal(await picker.inputValue(), drawRange);
    assert.equal(await source.getAttribute("href"), drawRangeSource);
    assert.match(await credit.innerText(), /© 2010–2023 three\.js authors.*fernandojsg/);

    const group = picker.locator('optgroup[label="Three.js adaptations"] option');
    assert.deepEqual(await group.evaluateAll(options => options.map(option => option.value)),
      adapted.map(({ id }) => id));
    for (const { id, reference } of adapted) {
      await picker.selectOption(id);
      assert.equal(await source.getAttribute("href"), upstreamExamples + reference, id);
      const author = namedCredits.get(id);
      assert.equal(await credit.locator("#example-credit").textContent(),
        author ? " · Original example by " + author : "", id);
    }

    await picker.selectOption(drawRange);
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    const copyLink = page.getByRole("button", { name: "Copy link", exact: true });
    await copyLink.focus();
    await page.keyboard.press("Tab");
    assert.ok(await source.evaluate(link => link === document.activeElement));
    await page.keyboard.press("Tab");
    assert.ok(await license.evaluate(link => link === document.activeElement));
    const bounds = await credit.boundingBox();
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390 && bounds.height > 28);
    const response = await page.request.get(await license.evaluate(link => link.href));
    assert.equal(response.status(), 200);
    assert.match(await response.text(), /Copyright © 2010-2023 three\.js authors/);

    await page.getByRole("button", { name: "Code", exact: true }).click();
    const preset = await editor.inputValue();
    const edited = preset + "\n// Attribution smoke draft\n";
    await editor.fill(edited);
    page.once("dialog", dialog => dialog.accept());
    await picker.selectOption(texturedBoxId);
    assert.equal(await credit.isVisible(), false);
    assert.equal(await page.locator("#example-upstream").getAttribute("href"), null);
    await page.goBack();
    await credit.waitFor();
    assert.equal(await editor.inputValue(), edited);
    assert.equal(await source.getAttribute("href"), drawRangeSource);
    await page.getByRole("button", { name: "Reset sketch", exact: true }).click();
    assert.equal(await editor.inputValue(), preset);
    assert.equal(await source.getAttribute("href"), drawRangeSource);

    console.log(`Playground attribution passed (${adapted.length} adaptations, mobile keyboard, draft history)`);
  } finally {
    await page.close();
  }
};

const checkGalleryAttribution = async (browser, baseUrl) => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const cards = page.locator(".examples-grid .sketch-card");
  const viewer = page.locator("#sketch-viewer");
  const source = viewer.getByRole("link", { name: "Original Three.js source" });
  const license = viewer.getByRole("link", { name: "MIT license" });
  const origin = "Three.js adaptation";
  const copyCue = viewer.getByRole("button", { name: "Copy cue", exact: true });
  const cueStatus = viewer.getByRole("status").and(viewer.locator("[data-copy-cue-status]"));
  const componentSource = viewer.getByRole("link", { name: "View component source" });
  const componentReference = viewer.getByRole("link", { name: "Read the Playground component reference" });

  async function checkComponentGuide(id, componentPath, section, step) {
    await copyCue.waitFor();
    assert.match(await componentSource.getAttribute("href"), componentPath);
    assert.equal(await componentReference.getAttribute("href"), `../docs/reference/playground-components.html#${section}`);
    assert.ok(await viewer.getByText(step).isVisible());
    assert.equal(await cueStatus.textContent(), "", "The empty clipboard status remains in the accessibility tree");
    await copyCue.click();
    await cueStatus.filter({ hasText: "select all the editor text, and paste to replace it" }).waitFor();
    assert.equal(await page.evaluate(() => window.copiedGalleryCue),
      editorExamples.find(example => example.id === id).code.trimStart());
  }

  try {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: { async writeText(text) { window.copiedGalleryCue = text; } },
      });
    });
    const url = selectedBackend(new URL(`${baseUrl}/examples/index.html`));
    await page.goto(url.href);
    const entries = await cards.evaluateAll(elements => elements.map(card => ({
      id: card.dataset.sketch,
      source: card.dataset.reference ?? null,
      origin: card.querySelector(".sketch-origin")?.textContent ?? null,
    })));
    assert.deepEqual(new Map(entries.map(({ id, ...entry }) => [id, entry])),
      new Map(editorExamples.map(({ id, reference }) => [id, {
        source: reference ? upstreamExamples + reference : null,
        origin: reference ? origin : null,
      }])));

    await page.getByRole("searchbox", { name: "Search sketches" }).fill(origin);
    assert.equal(await cards.filter({ visible: true }).count(), editorExamples.filter(({ reference }) => reference).length);
    const drawRange = page.getByRole("link", { name: "BufferGeometry Draw Range" });
    await drawRange.locator(".sketch-origin").waitFor();
    assert.match(await drawRange.getAttribute("aria-describedby"), /^sketch-origin-draw-range-jsx$/);
    await drawRange.click();
    await viewer.locator(".sketch-origin").waitFor();
    assert.equal(await source.getAttribute("href"), upstreamExamples + "webgl_buffergeometry_drawrange.html");
    assert.match(await viewer.locator(".sketch-attribution").innerText(), /© 2010–2023 three\.js authors.*fernandojsg/);
    await checkComponentGuide("draw-range-jsx", /\/components\/particle-links\.jsx$/, "particlelinks",
      /Set Link distance to zero in the Playground/);
    assert.match(await viewer.getByRole("link", { name: "View source", exact: true }).getAttribute("href"),
      /\/threejs\/draw-range\.js$/);
    const referencePage = await page.request.get(await componentReference.evaluate(link => link.href));
    assert.equal(referencePage.status(), 200);
    const referenceHtml = await referencePage.text();
    assert.match(referenceHtml, /id="particlelinks"/);
    const componentHref = await componentSource.getAttribute("href");
    assert.ok(referenceHtml.includes(`href="${componentHref}"`), "Docs and gallery links use the same source revision");

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goBack();
    await drawRange.locator(".sketch-origin").waitFor();
    await page.getByRole("link", { name: "Morph Targets", exact: true }).click();
    await viewer.locator(".sketch-origin").waitFor();
    assert.match(await viewer.locator(".sketch-attribution").innerText(), /Discover three\.js/);
    assert.equal(await source.getAttribute("href"), upstreamExamples + "webgl_morphtargets.html");
    await source.focus();
    await page.keyboard.press("Tab");
    assert.ok(await license.evaluate(link => link === document.activeElement));
    const notice = await page.request.get(await license.evaluate(link => link.href));
    assert.equal(notice.status(), 200);
    assert.match(await notice.text(), /Copyright © 2010-2023 three\.js authors/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));

    url.searchParams.set("example", "column-field-rehearsal-jsx");
    await page.goto(url.href);
    await checkComponentGuide("column-field-rehearsal-jsx", /\/components\/column-field\.jsx$/, "columnfield",
      /Change Ridge → Count in the Playground.*Ridge cue and choose Run.*Alt\+Enter/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));

    await page.getByRole("link", { name: "Back to Examples" }).click();
    await page.getByRole("link", { name: "Instanced Columns", exact: true }).click();
    await checkComponentGuide("instanced-columns-jsx", /\/components\/column-field\.jsx$/, "columnfield",
      /Choose City as the Height rule in the Playground.*renderScene and choose Run.*Ctrl\+Shift\+Enter/);

    await page.getByRole("link", { name: "Back to Examples" }).click();
    await page.getByRole("link", { name: "Textured Box", exact: true }).click();
    await viewer.getByRole("heading", { name: "Textured Box", exact: true }).waitFor();
    assert.equal(await viewer.locator(".sketch-origin").count(), 0);
    assert.equal(await viewer.locator(".sketch-attribution").isVisible(), false);
    assert.equal(await copyCue.isVisible(), false);
    assert.equal(await componentSource.isVisible(), false);
    assert.ok(await viewer.getByRole("link", { name: "Read the quickstart" }).isVisible());
    console.log("Examples gallery attribution and component guides passed (desktop and mobile viewers)");
  } finally {
    await page.close();
  }
};

const checkGalleryIndex = async (browser, baseUrl) => {
  const page = await browser.newPage();
  try {
    await routeHostedAssets(page);
    await page.context().addInitScript(() => {
      window.observeTriodePlayground = (runtime, host) => {
        window.triodeRendering = runtime.rendering;
        window.inspectGalleryBox = () => host.inspect(runtime.o[0]);
      };
      const getContext = window.HTMLCanvasElement.prototype.getContext;
      window.galleryCanvasContexts = new WeakMap();
      window.HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
        const context = getContext.call(this, kind, ...args);
        if (context && (kind === "webgpu" || kind === "webgl2")) window.galleryCanvasContexts.set(this, kind);
        return context;
      };
    });
    const response = await page.goto(selectedBackend(new URL(`${baseUrl}/examples/index.html`)).href);
    assert.equal(response.status(), 200);
    const links = await page.locator(".examples-grid a").evaluateAll((anchors) =>
      anchors.map((anchor) => [anchor.querySelector("h3").textContent, anchor.href]),
    );
    assert.deepEqual(
      new Map(links),
      new Map(editorExamples.map(({ id, label }) => {
        const details = selectedBackend(new URL(`${baseUrl}/examples/index.html`));
        details.searchParams.set("example", id);
        return [label, details.href];
      })),
    );
    assert.equal(links.length, editorExamples.length);
    const images = await page.locator(".examples-grid img").evaluateAll(stills => stills.map(img => img.src));
    assert.equal(images.length, links.length);
    await Promise.all(images.map(async source => {
      const response = await page.request.get(hostedAssetUrl(source));
      assert.equal(response.status(), 200, source);
      const image = await response.body();
      assert.equal(image.toString("ascii", 8, 12), "WEBP", source);
    }));
    assert.equal(await page.locator(".sketch-stage canvas").count(), 0);

    const search = page.getByRole("searchbox", { name: "Search sketches" });
    await search.fill("no sketch matches this");
    await page.getByRole("heading", { name: "No sketches found" }).waitFor();
    await page.getByRole("button", { name: "Clear search" }).click();
    assert.equal(await search.inputValue(), "");

    await page.getByRole("link", { name: "Textured Box", exact: true }).click();
    const preview = page.locator('.sketch-stage[data-preview-state="playing"] canvas');
    await preview.waitFor({ timeout: PAGE_TIMEOUT_MS });
    if (expectedBackend) assert.equal(await preview.evaluate(canvas => window.galleryCanvasContexts.get(canvas)), expectedBackend);
    const [editor] = await Promise.all([
      page.context().waitForEvent("page"),
      page.getByRole("link", { name: "Open in Playground" }).click(),
    ]);
    const status = editor.locator("#status");
    await status.filter({ hasText: "Scene committed (1)" }).waitFor({ timeout: PAGE_TIMEOUT_MS });
    const editorUrl = new URL(editor.url());
    assert.equal(editorUrl.searchParams.get("example"), texturedBoxId);
    assert.equal(editorUrl.searchParams.get("backend"), forcedWebgl2 ? "webgl2" : null);
    checkRenderer(await editor.evaluate(() => window.triodeRendering));
    assert.equal(await editor.locator("#example-select").inputValue(), texturedBoxId);
    assert.equal(await editor.locator("#stage-output-label").textContent(), "Output o0");

    const field = editor.getByLabel("Scene cue");
    const draft = (await field.inputValue()).replace(".mult(45)", ".mult(30)");
    assert.notEqual(draft, await field.inputValue());
    await editor.getByRole("spinbutton", { name: "Spin Y value" }).fill("0.025");
    await status.filter({ hasText: "Parameters applied (live)" }).waitFor();
    await editor.getByRole("spinbutton", { name: "Frequency value" }).fill("12");
    const liveBox = await editor.evaluate(() => window.inspectGalleryBox());
    assert.equal(liveBox.liveParams.frequency, 12);
    assert.equal(liveBox.commit, 1);
    const parameterStatus = editor.locator("#parameter-status");
    assert.equal(await parameterStatus.textContent(), "");
    await editor.getByRole("spinbutton", { name: "Noise Scale value" }).fill("3");
    await parameterStatus.filter({ hasText: /Parameters pending.*Noise Scale/ }).waitFor();
    await field.fill(draft);
    await field.selectText();
    await editor.getByRole("button", { name: "Run", exact: true }).click();
    await status.filter({ hasText: "Scene committed (2)" }).waitFor({ timeout: PAGE_TIMEOUT_MS });
    assert.equal(await parameterStatus.textContent(), "");
    await editor.getByRole("button", { name: "Copy Link" }).click();
    const shared = new URL(editor.url());
    assert.equal(shared.searchParams.get("example"), texturedBoxId);
    assert.equal(shared.searchParams.get("code"), draft);
    assert.deepEqual(JSON.parse(shared.searchParams.get("params")), { frequency: 12, noiseScale: 3, spinY: 0.025 });

    await editor.goto(shared.href);
    await status.filter({ hasText: "Shared sketch loaded" }).waitFor({ timeout: PAGE_TIMEOUT_MS });
    assert.equal(await field.inputValue(), draft);
    assert.equal(await editor.getByRole("spinbutton", { name: "Spin Y value" }).inputValue(), "0.025");
    assert.equal(await editor.getByRole("spinbutton", { name: "Frequency value" }).inputValue(), "12");
    assert.equal(await editor.getByRole("spinbutton", { name: "Noise Scale value" }).inputValue(), "3");
    await field.press("Control+Shift+Enter");
    await status.filter({ hasText: "Scene committed (1)" }).waitFor({ timeout: PAGE_TIMEOUT_MS });
    assert.equal(await editor.locator("#stage-output-label").textContent(), "Output o0");
    await editor.close();
    await page.getByRole("link", { name: "Back to Examples" }).click();
    await page.getByRole("link", { name: "Textured Box", exact: true }).waitFor();
    assert.equal(await page.locator(".sketch-stage canvas").count(), 0);

    for (const id of ["mixed-sketch", "yellow-box-jsx"]) {
      const unavailable = new URL(`${baseUrl}/examples/index.html?example=${id}`);
      await page.goto(unavailable.href);
      await page.getByRole("heading", { name: "Sketch not found" }).waitFor();

      const retiredPreset = selectedBackend(new URL(`${baseUrl}/playground/index.html?example=${id}`));
      await page.goto(retiredPreset.href);
      await page.locator("#status").filter({ hasText: "Scene committed (1)" }).waitFor({ timeout: PAGE_TIMEOUT_MS });
      assert.equal(await page.locator("#example-select").inputValue(), texturedBoxId);
    }
    const retiredDraft = selectedBackend(new URL(`${baseUrl}/playground/index.html`));
    const code = '// Saved edit 🎛️\r\nsolid(params.spin / 4).out(o1);\r\n';
    const params = '{ "spin": 3 }';
    retiredDraft.searchParams.set("example", "mixed-sketch");
    retiredDraft.searchParams.set("code", code);
    retiredDraft.searchParams.set("params", params);
    await page.goto(retiredDraft.href);
    await page.locator("#status").filter({ hasText: "Shared sketch loaded" }).waitFor({ timeout: PAGE_TIMEOUT_MS });
    assert.equal(await page.getByLabel("Scene cue").inputValue(), code.replaceAll("\r\n", "\n"));
    await page.getByRole("button", { name: "Copy Link" }).click();
    const recovered = new URL(page.url());
    assert.equal(recovered.searchParams.get("example"), "textured-box");
    assert.equal(recovered.searchParams.get("code"), code);
    assert.equal(recovered.searchParams.get("params"), params);
  } finally {
    await page.close();
  }
};

const checkHostedGallery = async (browser, baseUrl, { title, sketchUrl, checkCanvas }) => {
  const page = await browser.newPage();
  const errors = attachErrorCollectors(page, baseUrl);
  try {
    await routeHostedAssets(page);
    await page.goto(selectedBackend(new URL(`${baseUrl}/examples/index.html`)).href);
    await page.getByRole("link", { name: title, exact: true }).click();
    const stage = page.locator('.sketch-stage[data-preview-state="playing"]');
    const canvas = stage.getByLabel(`${title} live preview`);
    await canvas.waitFor({ timeout: PAGE_TIMEOUT_MS });
    if (expectedBackend) {
      assert.ok(await canvas.evaluate((surface, backend) => Boolean(surface.getContext(backend)), expectedBackend));
    }
    const viewer = page.locator("#sketch-viewer");
    assert.equal(await viewer.getByRole("link", { name: "Triode Extensions" }).getAttribute("href"),
      sketchUrl);
    assert.ok(await viewer.getByRole("link", { name: "CC BY-NC-SA 4.0" }).isVisible());
    const still = viewer.getByAltText(`Still from ${title}`);
    assert.equal(await still.getAttribute("src"), `${sketchUrl}preview.webp`);
    await still.evaluate(image => image.decode());

    await checkCanvas(page, canvas);
    assert.deepEqual(errors, [], errors.join("\n"));
    console.log(`${title} gallery passed (${expectedBackend ?? "automatic backend"}, hosted preview and live frames)`);
  } finally {
    await page.close();
  }
};

const checkWaveformGallery = (browser, baseUrl) => checkHostedGallery(browser, baseUrl, {
  title: "Waveform Scope",
  sketchUrl: waveformScopeSketchUrl,
  async checkCanvas(page, canvas) {
    const screenshot = await canvas.screenshot();
    const contrast = await page.evaluate(async (png) => {
      const image = new window.Image();
      image.src = png;
      await image.decode();
      const copy = document.createElement("canvas");
      copy.width = image.width;
      copy.height = image.height;
      const context = copy.getContext("2d");
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, copy.width, copy.height);
      let tracePixels = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 1] > 100 && data[i + 2] > 100 && data[i + 1] > data[i] + 30) tracePixels++;
      }
      return tracePixels / (copy.width * copy.height);
    }, `data:image/png;base64,${screenshot.toString("base64")}`);
    assert.ok(contrast > 0.005 && contrast < 0.4, `Expected a colored trace over black, got ${contrast}`);
  },
});

const checkFluidBlueGallery = (browser, baseUrl) => checkHostedGallery(browser, baseUrl, {
  title: "Fluid Blue",
  sketchUrl: fluidBlueSketchUrl,
  async checkCanvas(page, canvas) {
    const first = await canvas.screenshot();
    await page.waitForTimeout(300);
    assert.ok(!(await canvas.screenshot()).equals(first), "Fluid Blue animates in the gallery");
    await page.getByRole("link", { name: "Back to Examples" }).click();
    await page.locator('iframe[title="Triode extension"]').waitFor({ state: "detached", timeout: PAGE_TIMEOUT_MS });
  },
});

const checkImagePaletteGallery = (browser, baseUrl) => checkHostedGallery(browser, baseUrl, {
  title: "Image Palette",
  sketchUrl: imagePaletteSketchUrl,
  async checkCanvas(page, canvas) {
    const screenshot = await canvas.screenshot();
    const colors = await page.evaluate(async (png) => {
      const image = new window.Image();
      image.src = png;
      await image.decode();
      const sample = document.createElement("canvas");
      sample.width = image.width;
      sample.height = 1;
      const context = sample.getContext("2d");
      context.drawImage(image, 0, Math.floor(image.height / 2), image.width, 1, 0, 0, image.width, 1);
      const { data } = context.getImageData(0, 0, image.width, 1);
      const distinct = new Set();
      for (let i = 0; i < data.length; i += 4) {
        distinct.add(`${data[i] >> 4},${data[i + 1] >> 4},${data[i + 2] >> 4}`);
      }
      return distinct.size;
    }, `data:image/png;base64,${screenshot.toString("base64")}`);
    assert.ok(colors >= 4, "The Image Palette live preview shows multiple palette bands");
  },
});

const checkGalleryRecovery = async (browser, baseUrl) => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
      const probe = { blocked: true, contextAttempts: 0, captures: 0 };
      const keyListeners = new Map([
        ["keydown", new Set()],
        ["keyup", new Set()],
      ]);
      probe.listenerCount = () => [...keyListeners.values()].reduce((sum, listeners) => sum + listeners.size, 0);
      const add = document.addEventListener;
      const remove = document.removeEventListener;
      document.addEventListener = function (type, listener, options) {
        keyListeners.get(type)?.add(listener);
        return add.call(this, type, listener, options);
      };
      document.removeEventListener = function (type, listener, options) {
        keyListeners.get(type)?.delete(listener);
        return remove.call(this, type, listener, options);
      };
      const getContext = window.HTMLCanvasElement.prototype.getContext;
      const captureStream = window.HTMLCanvasElement.prototype.captureStream;
      window.HTMLCanvasElement.prototype.getContext = function (kind, ...options) {
        if (kind.includes("webgl") && this.closest(".sketch-stage")) {
          probe.contextAttempts++;
          if (probe.blocked) return null;
        }
        return getContext.call(this, kind, ...options);
      };
      window.HTMLCanvasElement.prototype.captureStream = function (...options) {
        if (this.closest(".sketch-stage")) probe.captures++;
        return captureStream?.apply(this, options);
      };
      window.galleryProbe = probe;
    });

    await page.goto(`${baseUrl}/examples/index.html`);
    const filters = page.locator(".sketch-filter-list button");
    await filters.first().focus();
    let previous = -Infinity;
    for (const filter of await filters.all()) {
      const left = await filter.evaluate((button) => {
        if (document.activeElement !== button) throw new Error("Keyboard order differs from DOM order");
        return button.offsetLeft;
      });
      assert.ok(left > previous, "Keyboard order must follow visible filter order");
      previous = left;
      await page.keyboard.press("Tab");
    }

    await page.getByRole("link", { name: "Textured Box", exact: true }).click();
    const failed = page.locator('.sketch-stage[data-preview-state="failed"]');
    const retry = page.getByRole("button", { name: "Retry preview" });
    for (let attempt = 0; attempt < 3; attempt++) {
      await failed.waitFor({ timeout: PAGE_TIMEOUT_MS });
      await page.waitForFunction(() => window.galleryProbe.listenerCount() === 0);
      assert.equal(await failed.locator("canvas").count(), 0);
      assert.equal(await failed.locator("img").isVisible(), true);
      const contexts = await page.evaluate(() => window.galleryProbe.contextAttempts);
      if (attempt < 2) {
        await retry.click();
        await page.waitForFunction((count) => window.galleryProbe.contextAttempts > count, contexts);
      }
    }

    await page.evaluate(() => { window.galleryProbe.blocked = false; });
    await retry.click();
    await page.locator('.sketch-stage[data-preview-state="playing"] canvas').waitFor({ timeout: PAGE_TIMEOUT_MS });
    assert.ok(await page.evaluate(() => window.galleryProbe.listenerCount() >= 2),
      "the live stage owns at least the runtime's keydown and keyup listeners");
    assert.equal(await page.evaluate(() => window.galleryProbe.captures), 0);
    await page.getByRole("button", { name: "Pause preview" }).click();
    await page.waitForFunction(() => window.galleryProbe.listenerCount() === 0);
    assert.equal(await page.locator(".sketch-stage canvas").count(), 0);
  } finally {
    await page.close();
  }
};

const checkPresetOwnership = async (browser, baseUrl) => {
  const page = await browser.newPage();
  const status = page.locator("#status");
  const picker = page.locator("#example-select");
  const source = page.locator("#code-editor");
  const readOutputs = () => page.evaluate(() => window.readPresetOutputs());
  const waitForCommit = (id) => status.filter({ hasText: "Scene committed (" + id + ")" })
    .waitFor({ timeout: PAGE_TIMEOUT_MS });
  page.on("dialog", dialog => dialog.accept());

  try {
    await page.addInitScript(() => {
      window.observeTriodePlayground = (runtime, host) => {
        window.readIndependentScene = () => ({
          commit: host.inspect(runtime.o[1]).commit,
          position: runtime.o[1].passes[0]?.camera?.position.z,
        });
        window.readPresetOutputs = () => ({
          passes: runtime.o.map(output => output.passes.length),
          cameraZ: runtime.o[2].passes[0]?.camera?.position.z,
        });
        window.readLensPose = () => {
          const camera = runtime.o[0].passes[0]?.camera;
          return { fov: camera.fov, zoom: camera.zoom, aspect: camera.aspect, view: camera.view,
            position: camera.position.toArray() };
        };
        window.readRttZoom = () => runtime.o[1].passes[0]?.camera?.zoom;
        window.readOrbitFraming = () => {
          const camera = runtime.o[0].passes[0]?.camera;
          return camera.position.clone().set(0, 0, 0).project(camera).x;
        };
      };
    });
    await page.goto(`${baseUrl}/playground/index.html?example=render-to-texture-jsx&backend=webgl2`);
    await waitForCommit(1);
    assert.deepEqual(await readOutputs(), { passes: [0, 1, 1, 0], cameraZ: 100 });

    await source.fill("solid(0.7, 0.1, 0.2).out(o3);");
    await source.press("Control+Shift+Enter");
    await waitForCommit(2);
    await picker.selectOption("textured-box");
    await status.filter({ hasText: "Original sketch loaded" }).waitFor();
    assert.deepEqual(await readOutputs(), { passes: [0, 1, 1, 1], cameraZ: 100 });

    await picker.selectOption("textured-box-jsx");
    await waitForCommit(3);
    assert.deepEqual((await readOutputs()).passes, [1, 0, 0, 1]);

    await picker.selectOption("render-to-texture-jsx");
    await waitForCommit(4);
    assert.deepEqual(await readOutputs(), { passes: [0, 1, 1, 1], cameraZ: 100 });
    const rtt = await source.inputValue();
    const editedRtt = rtt.replace("elapsed.current * 1.5", "elapsed.current * 1.6").replace("render(o2);", "");
    assert.ok(!editedRtt.includes("render(o2);"));
    assert.notEqual(editedRtt, rtt);
    await source.fill(editedRtt);
    await source.press("Control+Shift+Enter");
    await waitForCommit(5);

    await picker.selectOption("line-loop-thread-jsx");
    await waitForCommit(6);
    assert.deepEqual(await readOutputs(), { passes: [1, 1, 1, 1], cameraZ: undefined });

    await picker.selectOption("spline-extrusion-jsx");
    await waitForCommit(7);
    const canvas = await page.locator("#playground-canvas").boundingBox();
    await page.mouse.move(canvas.x + canvas.width / 4, canvas.y + canvas.height / 2);
    await page.mouse.down({ button: "right" });
    await page.mouse.move(canvas.x + 3 * canvas.width / 4, canvas.y + canvas.height / 2, { steps: 10 });
    await page.mouse.up({ button: "right" });
    const panned = await page.evaluate(() => window.readOrbitFraming());
    assert.ok(Math.abs(panned) > 0.1, "The right-button drag should pan the spline");

    await source.press("Control+Shift+Enter");
    await waitForCommit(8);
    assert.ok(Math.abs(await page.evaluate(() => window.readOrbitFraming()) - panned) < 0.01,
      "Rerunning the same preset should keep its orbit target");

    await picker.selectOption("morph-targets-jsx");
    await waitForCommit(9);
    const morphFraming = await page.evaluate(() => new Promise(resolve =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(window.readOrbitFraming())))));
    assert.ok(Math.abs(morphFraming) < 0.01, "Morph Targets should open centered after leaving the panned spline");

    await picker.selectOption("render-to-texture-jsx");
    await waitForCommit(10);
    await page.locator("#clear-scene-btn").click();
    await status.filter({ hasText: "Scene cleared (11)" }).waitFor({ timeout: PAGE_TIMEOUT_MS });
    await picker.selectOption("line-loop-thread-jsx");
    await waitForCommit(12);
    assert.deepEqual(await readOutputs(), { passes: [1, 1, 1, 1], cameraZ: undefined });

    // A display-only draft can mention outputs that its evaluated code never writes.
    await source.fill("if (false) renderScene(null, o2);\nrender(o1);");
    await picker.selectOption("render-to-texture-jsx");
    await waitForCommit(13);
    await page.goBack();
    await status.filter({ hasText: "Shared sketch loaded" }).waitFor({ timeout: PAGE_TIMEOUT_MS });
    await source.press("Control+Shift+Enter");
    await waitForCommit(14);
    assert.deepEqual(await readOutputs(), { passes: [0, 1, 1, 1], cameraZ: 100 });

    // A hand-edited cue may write one output and explicitly display another retained graph.
    await source.fill("solid(0.7, 0.1, 0.2, 1).out(o0);\nrender(o1);");
    await source.press("Control+Shift+Enter");
    await waitForCommit(15);
    assert.deepEqual(await readOutputs(), { passes: [1, 1, 1, 1], cameraZ: 100 });

    await picker.selectOption("textured-box-jsx");
    await waitForCommit(16);
    assert.deepEqual((await readOutputs()).passes, [1, 0, 0, 1]);

    await picker.selectOption("render-to-texture-jsx");
    await waitForCommit(17);
    const original = await source.inputValue();
    const scoped = "solid(0.8, 0.1, 0.2, 1).out(o1);";
    await source.fill(original + "\n" + scoped);
    await source.evaluate((editor, length) => {
      editor.setSelectionRange(editor.value.length - length, editor.value.length);
    }, scoped.length);
    await source.press("Alt+Enter");
    await waitForCommit(18);
    await picker.selectOption("morph-targets-jsx");
    await waitForCommit(19);
    assert.deepEqual((await readOutputs()).passes, [1, 1, 0, 1]);

    await picker.selectOption("render-to-texture-jsx");
    await waitForCommit(20);
    await source.fill("await new Promise(resolve => window.finishIndependent = resolve); solid(1, 0, 0).out(o1);");
    await source.press("Control+Shift+Enter");
    await page.waitForFunction(() => Boolean(window.finishIndependent));
    await picker.selectOption("morph-targets-jsx");
    await waitForCommit(21);
    await page.evaluate(() => window.finishIndependent());
    await page.waitForFunction(() => {
      const { passes, cameraZ } = window.readPresetOutputs();
      return passes[1] === 1 && passes[2] === 0 && cameraZ === undefined;
    });

    await picker.selectOption("render-to-texture-jsx");
    await waitForCommit(23);
    await source.fill(
      "renderScene(<mesh><boxGeometry /><meshNormalMaterial /></mesh>, o1, { cameraPosition: [0, 0, 3], controls: true });\n"
      + "await new Promise(resolve => window.finishScene = resolve);",
    );
    await source.press("Control+Shift+Enter");
    await page.waitForFunction(() => Boolean(window.finishScene));
    await picker.selectOption("morph-targets-jsx");
    await waitForCommit(24);
    await page.evaluate(() => window.finishScene());
    await page.waitForFunction(() => {
      const { commit, position } = window.readIndependentScene();
      return commit === 25 && position === 3;
    });
    assert.equal(await page.locator("#error:visible").count(), 0);

    const morph = await source.inputValue();
    const lensEdit = morph.replace("fov: 45", "fov: 55")
      .replace("const light = React.useRef(null);", "const light = React.useRef(null); const changedZoom = React.useRef(false);")
      .replace("light.current.position.copy(camera.position);",
        "light.current.position.copy(camera.position); if (!changedZoom.current) { changedZoom.current = true; camera.zoom = 3; camera.setViewOffset(640, 480, 160, 120, 320, 240); }");
    assert.notEqual(lensEdit, morph);
    await source.fill(lensEdit + "\nawait new Promise(resolve => window.finishLensEdit = resolve);");
    await source.press("Control+Shift+Enter");
    await page.waitForFunction(() => Boolean(window.finishLensEdit));
    const lensCanvas = await page.locator("#playground-canvas").boundingBox();
    await page.mouse.move(lensCanvas.x + lensCanvas.width / 2, lensCanvas.y + lensCanvas.height / 2);
    await page.mouse.down();
    await page.mouse.move(lensCanvas.x + 3 * lensCanvas.width / 4, lensCanvas.y + lensCanvas.height / 2 + 40, { steps: 10 });
    await page.mouse.up();
    const movedPose = await page.evaluate(() => window.readLensPose());
    assert.notDeepEqual(movedPose.position, [0, 0, 10]);
    await page.evaluate(() => window.finishLensEdit());
    await waitForCommit(26);
    const changedLens = await page.evaluate(() => window.readLensPose());
    assert.equal(changedLens.fov, 55);
    assert.equal(changedLens.zoom, 3);
    assert.equal(changedLens.aspect, 4 / 3);
    assert.deepEqual(changedLens.view, {
      enabled: true, fullWidth: 640, fullHeight: 480, offsetX: 160, offsetY: 120, width: 320, height: 240,
    });
    assert.ok(Math.hypot(...changedLens.position.map((value, i) => value - movedPose.position[i])) < 1e-8);

    await picker.selectOption("render-to-texture-jsx");
    await waitForCommit(27);
    const stockRtt = await source.inputValue();
    const zoomedRtt = stockRtt.replace(
      "useFrame(({ size }, dt) => {",
      "useFrame(({ camera, size }, dt) => { camera.zoom = 3; camera.updateProjectionMatrix();",
    );
    assert.notEqual(zoomedRtt, stockRtt);
    await source.fill(zoomedRtt);
    await source.press("Control+Shift+Enter");
    await waitForCommit(28);
    await page.waitForFunction(() => window.readRttZoom() === 3);
    await picker.selectOption("morph-targets-jsx");
    await waitForCommit(29);
    await picker.selectOption("render-to-texture-jsx");
    await waitForCommit(30);
    assert.equal(await page.evaluate(() => window.readRttZoom()), 1);

    await picker.selectOption("morph-targets-jsx");
    await waitForCommit(31);
    await source.fill(`
      function Zoom() {
        useFrame(({ camera }) => { camera.zoom = 3; camera.updateProjectionMatrix(); });
        return null;
      }
      renderScene(<Zoom />, o1, { orthographic: "pixels", cameraPosition: [0, 0, 400], far: 1000 });
      render(o1);
    `);
    await source.press("Control+Shift+Enter");
    await waitForCommit(32);
    await page.waitForFunction(() => window.readRttZoom() === 3);
    await picker.selectOption("render-to-texture-jsx");
    await waitForCommit(33);
    assert.equal(await page.evaluate(() => window.readRttZoom()), 1);
  } finally {
    await page.close();
  }
};

const waitForCueStatus = (page, previous, prefix = "Scene committed") => page.waitForFunction(({ previous, prefix }) => {
  const text = document.getElementById("status")?.textContent;
  return text?.startsWith(prefix) && text !== previous;
}, { previous, prefix }, { timeout: PAGE_TIMEOUT_MS });

const runCueBlock = async (editor, source, marker) => {
  const offset = source.indexOf(marker);
  assert.ok(offset >= 0, `Missing cue: ${marker}`);
  await editor.fill(source);
  await editor.evaluate((field, cursor) => field.setSelectionRange(cursor, cursor), offset);
  await editor.press("Alt+Enter");
};

const checkDrawingCues = async (browser, baseUrl) => {
  const page = await browser.newPage();
  const errors = attachErrorCollectors(page, baseUrl);
  const status = page.locator("#status");
  const editor = page.getByRole("textbox", { name: "Scene cue" });
  const forceWebgl2 = forcedWebgl2;
  const waitForCommit = (previous) => waitForCueStatus(page, previous);
  const runBlock = (source, marker) => runCueBlock(editor, source, marker);
  page.on("dialog", dialog => dialog.accept());

  try {
    await page.addInitScript(() => {
      window.observeTriodePlayground = (runtime, host) => {
        const [mix, field] = runtime.o;
        let draws = 0;
        let fieldPasses;
        let mixPass;
        window.drawingCueProbe = {
          rendering: runtime.rendering,
          watchField() {
            fieldPasses = field.passes.slice();
            mixPass = mix.passes[0];
            const scene = fieldPasses.find(pass => pass.scene);
            const draw = scene.draw;
            scene.draw = function (...args) {
              draw.apply(this, args);
              draws++;
            };
          },
          fieldState() {
            return { commit: host.inspect(field).commit, draws,
              samePasses: field.passes.length === fieldPasses.length && field.passes.every((pass, i) => pass === fieldPasses[i]),
              mixChanged: mix.passes[0] !== mixPass };
          },
          thread() {
            const scene = mix.passes.find(pass => pass.scene).scene;
            const line = scene.getObjectByProperty("isLine", true);
            const position = line.geometry.getAttribute("position");
            const index = line.geometry.getIndex();
            const drawCount = index?.count ?? position.count;
            const sampleAt = (drawIndex) => {
              const sample = index?.getX(drawIndex) ?? drawIndex;
              return [position.getX(sample), position.getY(sample), position.getZ(sample)];
            };
            const uniqueSamples = new Set(Array.from({ length: position.count }, (_, i) => position.getX(i))).size;
            return { sampleCount: position.count, uniqueSamples, drawCount, indexed: index !== null,
              first: sampleAt(0), last: sampleAt(drawCount - 1),
              ordered: index?.array.every((sample, i) => sample === i % position.count) ?? true,
              finite: position.array.every(Number.isFinite), continuous: !line.isLineSegments };
          },
        };
      };
    });
    const url = new URL(`${baseUrl}/playground/index.html?example=dots-noise-jsx`);
    if (forceWebgl2) url.searchParams.set("backend", "webgl2");
    assert.equal((await page.goto(url.href)).status(), 200, "The built Playground must load");
    await waitForCommit("");
    const rendering = await page.evaluate(() => window.drawingCueProbe.rendering);
    checkRenderer(rendering);
    const dots = await editor.inputValue();
    const updatedTrail = "trail(o1, { fade: 0.2 }).out(o0)";
    const faded = dots.replace("trail(o1, { fade: 0.05 }).out(o0)", updatedTrail);
    assert.notEqual(faded, dots, "Dots Noise should start with fade 0.05");
    await page.evaluate(() => window.drawingCueProbe.watchField());
    const readField = () => page.evaluate(() => window.drawingCueProbe.fieldState());
    const initial = await readField();
    assert.ok(initial.commit > 0);
    const dotsCommit = await status.textContent();
    await runBlock(faded, updatedTrail);
    await waitForCommit(dotsCommit);
    const fade = await readField();
    assert.equal(fade.mixChanged, true, "Changing fade should replace the mix pass");
    assert.equal(fade.commit, initial.commit);
    assert.equal(fade.samePasses, true);

    const broken = faded.replace("noise(0.4)", "undefinedNoise(0.4)");
    assert.notEqual(broken, faded);
    await runBlock(broken, "undefinedNoise");
    await page.locator("#error:visible").filter({ hasText: /undefinedNoise/ }).waitFor({ timeout: PAGE_TIMEOUT_MS });
    const drawsAtFailure = (await readField()).draws;
    await page.waitForFunction(draws => window.drawingCueProbe.fieldState().draws > draws,
      drawsAtFailure, { timeout: PAGE_TIMEOUT_MS });
    const failed = await readField();
    assert.equal(failed.commit, initial.commit);
    assert.equal(failed.samePasses, true);

    const previous = await status.textContent();
    await page.locator("#example-select").selectOption("line-loop-thread-jsx");
    await waitForCommit(previous);
    const thread = await editor.inputValue();
    const readThread = () => page.evaluate(() => window.drawingCueProbe.thread());
    const loop = await readThread();
    assert.ok(loop.sampleCount > 2);
    assert.deepEqual(loop, { sampleCount: loop.sampleCount, uniqueSamples: loop.sampleCount, drawCount: loop.sampleCount + 1,
      indexed: true, first: [0, 0, 0], last: [0, 0, 0], ordered: true, finite: true, continuous: true });
    const open = thread.replace("<Path closed", "<Path");
    assert.notEqual(open, thread);
    const runThread = async (source) => {
      const old = await status.textContent();
      await runBlock(source, "<Path");
      await waitForCommit(old);
      return readThread();
    };
    const strip = await runThread(open);
    assert.deepEqual(strip, { sampleCount: loop.sampleCount, uniqueSamples: loop.sampleCount, drawCount: loop.sampleCount,
      indexed: false, first: [0, 0, 0], last: [1, 0, 0], ordered: true, finite: true, continuous: true });
    const single = open.replace("count={Math.floor(params.segments)}", "count={1}");
    assert.notEqual(single, open);
    assert.deepEqual(await runThread(single), { sampleCount: 1, uniqueSamples: 1, drawCount: 1,
      indexed: false, first: [0, 0, 0], last: [0, 0, 0], ordered: true, finite: true, continuous: true });
    assert.deepEqual(errors, [], errors.join("\n"));
    console.log(JSON.stringify({ rendering, score: "drawing cues", fieldDrawsAfterFailure: failed.draws - drawsAtFailure }));
  } finally {
    await page.close();
  }
};

const checkParticleLinks = async (browser, baseUrl) => {
  const page = await browser.newPage();
  const errors = attachErrorCollectors(page, baseUrl);
  const status = page.locator("#status");
  const editor = page.getByRole("textbox", { name: "Scene cue" });
  const read = (checkLimit = false) => page.evaluate(checkLimit => window.readParticleLinks(checkLimit), checkLimit);

  try {
    await page.addInitScript(() => {
      window.observeTriodePlayground = (runtime, host) => {
        const tick = runtime.tick.bind(runtime);
        runtime.tick = () => {
          if (document.getElementById("status").textContent.startsWith("Preparing")) tick(0);
        };
        const output = runtime.o[0];
        const group = () => output.passes[0]?.scene?.getObjectByName("particle-links");
        window.readParticleOutputPasses = () => runtime.o.map(output => output.passes.length);
        window.readParticleLinks = checkLimit => {
          tick(0);
          const scene = group();
          if (!scene) return null;
          const [, dots, links] = scene.children;
          const { start, count: vertices } = links.geometry.drawRange;
          let maxDegree;
          if (checkLimit) {
            const endpoints = links.geometry.getAttribute("position").array;
            const degrees = new Map();
            for (let i = 0; i < vertices; i++) {
              const offset = (start + i) * 3;
              const point = endpoints.subarray(offset, offset + 3).join(",");
              degrees.set(point, (degrees.get(point) ?? 0) + 1);
            }
            maxDegree = Math.max(0, ...degrees.values());
          }
          return { rendering: runtime.rendering, commit: host.inspect(output).commit,
            count: dots.count, capacity: dots.material.positionNode.value.count, start, vertices, maxDegree,
            dotsVisible: dots.visible, linksVisible: links.visible };
        };
        window.watchParticleDisposals = () => {
          const [box, dots, links] = group().children;
          const resources = {
            boxGeometry: box.geometry, boxMaterial: box.material,
            dotPositions: dots.material.positionNode.value, dotMaterial: dots.material,
            linkGeometry: links.geometry, linkMaterial: links.material,
          };
          const disposals = Object.fromEntries(Object.keys(resources).map(name => [name, 0]));
          for (const [name, resource] of Object.entries(resources)) {
            resource.addEventListener("dispose", () => { disposals[name]++; });
          }
          window.readParticleDisposals = () => disposals;
        };
      };
    });
    await page.goto(selectedBackend(new URL(`${baseUrl}/playground/index.html?example=draw-range-jsx`)).href);
    await waitForCueStatus(page, "");
    const initial = await read();
    checkRenderer(initial.rendering);
    assert.equal(initial.count, 500);
    assert.equal(initial.capacity, 1000);
    assert.equal(initial.start, 0);
    assert.ok(initial.vertices > 0);
    assert.ok(initial.dotsVisible && initial.linksVisible);

    const setLive = async (name, value, checkLimit = false) => {
      await page.getByRole("slider", { name, exact: true }).fill(String(value));
      assert.equal(await status.textContent(), "Parameters applied (live)");
      const current = await read(checkLimit);
      assert.equal(current.commit, initial.commit, `${name} updates without replacing the scene`);
      assert.equal(current.start, 0);
      return current;
    };
    assert.equal((await setLive("Link distance", 0)).vertices, 0);
    assert.equal((await setLive("Link distance", 1.5)).vertices, initial.vertices);
    assert.equal((await setLive("Connections per particle", 0)).vertices, initial.vertices);
    assert.equal((await setLive("Limit connections", 1)).vertices, 0);
    const limited = await setLive("Connections per particle", 2, true);
    assert.ok(limited.vertices > 0 && limited.vertices < initial.vertices);
    assert.equal(limited.maxDegree, 2);
    assert.equal((await setLive("Show dots", 0)).dotsVisible, false);
    const hidden = await setLive("Show links", 0);
    assert.equal(hidden.linksVisible, false);
    assert.equal(hidden.vertices, 0);
    const shown = await setLive("Show links", 1);
    assert.equal(shown.linksVisible, true);
    assert.equal(shown.vertices, limited.vertices);
    assert.equal((await setLive("Show dots", 1)).dotsVisible, true);

    const retire = async (action) => {
      const previous = await status.textContent();
      await page.evaluate(() => window.watchParticleDisposals());
      await action();
      await waitForCueStatus(page, previous);
      await page.waitForFunction(() => Object.values(window.readParticleDisposals()).every(count => count > 0),
        null, { timeout: 5000 }).catch(async error => {
        const disposals = await page.evaluate(() => window.readParticleDisposals());
        throw new Error(`Particle retirement failed: ${JSON.stringify(disposals)}`, { cause: error });
      });
      const disposals = await page.evaluate(() => window.readParticleDisposals());
      assert.ok(Object.values(disposals).every(count => count === 1), JSON.stringify(disposals));
      return disposals;
    };
    const run = () => editor.press("Control+Shift+Enter");
    const runCount = async (before, count) => {
      await page.getByRole("slider", { name: "Particles", exact: true }).fill(String(count));
      assert.equal(await page.locator('[data-parameter="count"]').getAttribute("data-parameter-state"), "pending");
      assert.equal((await read()).count, before);
      const disposals = await retire(run);
      const result = await read();
      assert.equal(result.count, count);
      assert.equal(result.capacity, 1000);
      return { result, disposals };
    };
    const empty = await runCount(initial.count, 0);
    assert.equal(empty.result.dotsVisible, false);
    assert.equal(empty.result.vertices, 0);
    const full = await runCount(0, 1000);
    assert.equal(full.result.dotsVisible, true);
    assert.ok(full.result.vertices > 0);
    const rerun = await retire(run);
    const repeated = await read();
    assert.notEqual(repeated.commit, full.result.commit);
    assert.equal(repeated.vertices, full.result.vertices, "A rerun starts with the same seeded links");

    page.on("dialog", dialog => dialog.accept());
    const switched = await retire(() => page.locator("#example-select").selectOption("textured-box-jsx"));
    assert.equal(await read(), null);

    const savedDrawRange = editorExamples.find(({ id }) => id === "draw-range-jsx").previousCode.trimStart();
    const outputPasses = () => page.evaluate(() => window.readParticleOutputPasses());
    const picker = page.locator("#example-select");
    for (const [savedSource, expectedPasses] of [
      [savedDrawRange, [1, 0, 0, 0]],
      [savedDrawRange + "\n// My edited cue\n", [1, 1, 1, 0]],
    ]) {
      const url = selectedBackend(new URL(`${baseUrl}/playground/index.html?example=draw-range-jsx`));
      url.searchParams.set("code", savedSource);
      await page.goto(url.href);
      await waitForCueStatus(page, "", "Shared sketch loaded");
      await picker.selectOption("column-field-rehearsal-jsx");
      await waitForCueStatus(page, "");
      assert.deepEqual(await outputPasses(), [1, 1, 1, 0]);

      await page.goBack();
      await waitForCueStatus(page, "", "Shared sketch loaded");
      assert.equal(await editor.inputValue(), savedSource);
      await run();
      await waitForCueStatus(page, "");
      assert.deepEqual(await outputPasses(), expectedPasses);
    }

    assert.deepEqual(errors, [], errors.join("\n"));
    console.log(JSON.stringify({ rendering: initial.rendering, score: "particle links", maxDegree: limited.maxDegree,
      counts: [initial.count, empty.result.count, full.result.count],
      disposals: [empty.disposals, full.disposals, rerun, switched] }));
  } finally {
    await page.close();
  }
};

const checkTextureCues = async (browser, baseUrl) => {
  const page = await browser.newPage();
  const errors = attachErrorCollectors(page, baseUrl);
  const status = page.locator("#status");
  const editor = page.getByRole("textbox", { name: "Scene cue" });
  const snapshots = () => page.evaluate(() => window.textureCueSnapshot());
  const disposals = () => page.evaluate(() => window.smokeTextureDisposals);
  const shadowFrames = () => page.evaluate(() => window.terrainShadowFrames());

  try {
    await page.addInitScript(() => {
      window.observeTriodePlayground = (runtime, host) => {
        const tick = runtime.tick.bind(runtime);
        window.resumeTerrainTicks = () => { runtime.tick = tick; };
        runtime.tick = () => {
          if (document.getElementById("status").textContent.startsWith("Preparing")) tick(0);
        };
        const ids = new WeakMap();
        let next = 0;
        window.textureCueSnapshot = () => ({
          rendering: runtime.rendering,
          planeCommit: host.inspect(runtime.o[0]).commit,
          passes: runtime.o.slice(0, 3).map(output => output.passes.map(pass => {
            if (!ids.has(pass)) ids.set(pass, ++next);
            return ids.get(pass);
          })),
        });
        window.terrainShadowFrames = async () => {
          const scene = runtime.o[0].passes[0].scene;
          const shadowCamera = scene.getObjectByProperty("isDirectionalLight", true).shadow.camera;
          const { renderer } = runtime;
          const draw = renderer.render;
          let shadowDraws = 0;
          renderer.render = function (scene, camera) {
            if (camera === shadowCamera) shadowDraws++;
            return draw.call(this, scene, camera);
          };
          try {
            const frames = [];
            for (let frame = 0; frame < 3; frame++) {
              // Three.js renders each shadow camera at most once per animation frame.
              await new Promise(requestAnimationFrame);
              shadowDraws = 0;
              tick(1000 / 60);
              frames.push(shadowDraws);
            }
            return frames;
          } finally {
            renderer.render = draw;
          }
        };
      };
    });
    const url = new URL(`${baseUrl}/playground/index.html?example=terrain-displacement-jsx`);
    const forceWebgl2 = forcedWebgl2;
    if (forceWebgl2) url.searchParams.set("backend", "webgl2");
    assert.equal((await page.goto(url.href)).status(), 200, "The built Playground must load");
    await waitForCueStatus(page, "");

    const terrain = await snapshots();
    checkRenderer(terrain.rendering);
    assert.ok(terrain.planeCommit > 0);
    assert.ok(terrain.passes.every(passes => passes.length > 0));
    const [dots, ...otherCues] = (await editor.inputValue()).split("\n\n");
    assert.match(dots, /o1,\s*\{/);
    const stripes = "osc(12, 0.1, 0).out(o1)";
    let previous = await status.textContent();
    await runCueBlock(editor, [stripes, ...otherCues].join("\n\n"), stripes);
    await waitForCueStatus(page, previous);
    const painted = await snapshots();
    assert.notDeepEqual(painted.passes[1], terrain.passes[1]);
    assert.deepEqual(painted.passes[0], terrain.passes[0]);
    assert.deepEqual(painted.passes[2], terrain.passes[2]);
    assert.equal(painted.planeCommit, terrain.planeCommit);

    const [staticHeight, ...displayCues] = otherCues;
    const animatedHeight = "osc(2, 0.2, 0).out(o2);";
    const runHeight = async (source) => {
      const previous = await status.textContent();
      await runCueBlock(editor, [stripes, source, ...displayCues].join("\n\n"), source);
      await waitForCueStatus(page, previous);
      const result = await snapshots();
      assert.deepEqual(result.passes.slice(0, 2), painted.passes.slice(0, 2));
      assert.equal(result.planeCommit, terrain.planeCommit);
      return result.passes[2];
    };
    assert.deepEqual((await shadowFrames()).slice(1), [0, 0], "Static height caches the shadow map");
    const animated = await runHeight(animatedHeight);
    assert.notDeepEqual(animated, painted.passes[2]);
    const animatedShadows = await shadowFrames();
    assert.deepEqual(animatedShadows, [1, 1, 1], "Animated height renders the shadow map each frame");
    const restored = await runHeight(staticHeight);
    assert.notDeepEqual(restored, animated);
    const restoredShadows = await shadowFrames();
    assert.deepEqual(restoredShadows, [1, 0, 0], "Restoring static height refreshes and then caches the shadow map");
    await page.evaluate(() => window.resumeTerrainTicks());

    previous = await status.textContent();
    const displacement = "params.displacement * 0.9";
    const display = [stripes, staticHeight, ...displayCues].join("\n\n")
      .replace("params.displacement", displacement);
    await runCueBlock(editor, display, displacement);
    await waitForCueStatus(page, previous);
    const redisplayed = await snapshots();
    assert.notEqual(redisplayed.planeCommit, terrain.planeCommit);
    assert.deepEqual(redisplayed.passes.slice(1), [painted.passes[1], restored]);

    previous = await status.textContent();
    await editor.fill(`const shared = dataTexture(new Uint8Array([0, 60, 180, 255]), { width: 2, height: 2 });
window.smokeTextureDisposals = 0;
shared.addEventListener('dispose', () => window.smokeTextureDisposals++);
src(shared).out(o1);
src(shared).out(o2);`);
    await editor.press("Control+Shift+Enter");
    await waitForCueStatus(page, previous);
    const shared = await snapshots();
    assert.notDeepEqual(shared.passes[1], painted.passes[1]);
    assert.notDeepEqual(shared.passes[2], restored);
    assert.equal(await disposals(), 0);

    previous = await status.textContent();
    const replacement = "solid(0.7).out(o1);";
    await runCueBlock(editor, replacement, replacement);
    await waitForCueStatus(page, previous);
    const remaining = await snapshots();
    assert.notDeepEqual(remaining.passes[1], shared.passes[1]);
    assert.deepEqual(remaining.passes[2], shared.passes[2]);
    assert.equal(await disposals(), 0);

    previous = await status.textContent();
    await page.getByLabel("Scene output").selectOption("o2");
    await page.getByRole("button", { name: "Clear Scene" }).click();
    await waitForCueStatus(page, previous, "Scene cleared");
    assert.equal(await disposals(), 1);
    assert.deepEqual(errors, [], errors.join("\n"));
    console.log(JSON.stringify({ rendering: terrain.rendering, score: "texture cues", disposals: await disposals(),
      animatedShadows, restoredShadows }));
  } finally {
    await page.close();
  }
};

const checkCueOutputDispatch = async (browser, baseUrl) => {
  const page = await browser.newPage({ viewport: { width: 1000, height: 750 } });
  const editor = page.getByLabel("Scene cue");
  const status = page.locator("#status");
  const run = async (source, error) => {
    const previous = await status.textContent();
    await editor.fill(source);
    await editor.press("Control+Shift+Enter");
    if (error) await page.locator("#error").filter({ hasText: error }).waitFor();
    else await waitForCueStatus(page, previous);
  };
  try {
    await page.addInitScript(() => {
      window.observeTriodePlayground = (runtime, host, _loop, { DataUtils }) => {
        const tick = runtime.tick.bind(runtime);
        runtime.tick = () => {
          if (document.getElementById("status").textContent.startsWith("Preparing")) tick(0);
        };
        const requests = [];
        for (const output of runtime.o) {
          const render = output.renderTexture.bind(output);
          output.renderTexture = (graph, options, registry) => {
            requests.push({ output: output.label, render: options.render, stop: options.stop,
              borrowedTarget: Boolean(options.renderTarget) });
            return render(graph, options, registry);
          };
        }
        const pixel = async slot => {
          const target = runtime.o[slot].history.read;
          const data = await runtime.renderer.readRenderTargetPixelsAsync(target, 0, 0, 1, 1);
          return Array.from(data.subarray(0, 4), DataUtils.fromHalfFloat);
        };
        let captureDisplay;
        let captured;
        const draw = runtime.presentation.draw.bind(runtime.presentation);
        runtime.presentation.draw = (...args) => {
          draw(...args);
          if (runtime.output.label === captureDisplay) {
            captureDisplay = undefined;
            captured = Promise.all([pixel(1), pixel(2)]);
          }
        };
        window.cueOutputDispatch = {
          state: () => ({ rendering: runtime.rendering, display: runtime.output.label,
            passes: runtime.o.map(output => output.passes.length), requests: requests.slice() }),
          pixel,
          captureFirstPresentation(label) {
            captureDisplay = label;
            captured = undefined;
          },
          firstPresentation: () => captured,
          nextFrame() {
            tick(0);
            return Promise.all([pixel(1), pixel(2)]);
          },
          async replaceProducer() {
            const lease = host.admit(["registry", "o0"]);
            try {
              await host.run(lease, scope => {
                scope.setFunction({ name: "retainedCueSource", type: "src", inputs: [],
                  node: () => scope.TSL.vec4(0, 0, 1, 1) });
                scope.retainedCueSource().out(runtime.o[0]);
              });
            } finally { lease.cancel(); }
          },
        };
      };
    });
    const url = selectedBackend(new URL("/playground/index.html?example=textured-box-jsx", baseUrl));
    await page.goto(url.href);
    await waitForCueStatus(page, "");
    const inspect = () => page.evaluate(() => window.cueOutputDispatch.state());
    const pixel = slot => page.evaluate(slot => window.cueOutputDispatch.pixel(slot), slot);
    await run(`solid(0, 0, 1).out(o0);
src(o0).out(o1);
render(o1);`);
    assert.deepEqual(await pixel(0), [0, 0, 1, 1]);
    await page.evaluate(() => window.cueOutputDispatch.captureFirstPresentation("o2"));
    await run(`solid(1, 0, 0).out(o0);
src(o0).out(o1);
const wrap = { getTexture: () => o0.getTexture() };
src(wrap).out(o2);
render(o2);`);
    const first = await page.evaluate(() => window.cueOutputDispatch.firstPresentation());
    const next = await page.evaluate(() => window.cueOutputDispatch.nextFrame());
    const rendering = (await inspect()).rendering;
    checkRenderer(rendering);
    console.log(JSON.stringify({ score: "ordered wrapped texture read", rendering, first, next }));
    const red = [1, 0, 0, 1];
    assert.deepEqual(next, [red, red]);
    assert.deepEqual(first, [red, red], "The first published direct and wrapped reads must both see the red producer");

    await run(`const chain = solid(1, 0, 0);
const staged = chain.render({ to: o1 });
const implicit = staged.tex(undefined, { width: 2, height: 2 });
staged.texture({ to: o3, render: true }, { render: false, stop: false, width: 2, height: 2 });
window.cueOutReturnsChain = staged === chain;
window.lateCueTexture = () => chain.tex();
src(implicit).out(o2);
render(o2);`);
    const paired = await inspect();
    checkRenderer(paired.rendering);
    assert.equal(paired.display, "o2");
    assert.deepEqual(paired.passes.slice(1, 3), [1, 1]);
    assert.deepEqual(paired.requests, [
      { output: "o0", render: false, stop: false, borrowedTarget: true },
      { output: "o3", render: false, stop: false, borrowedTarget: true },
    ]);
    assert.equal(await page.evaluate(() => window.cueOutReturnsChain), true);
    assert.deepEqual(await pixel(1), [1, 0, 0, 1]);
    assert.deepEqual(await pixel(2), [1, 0, 0, 1]);
    await assert.rejects(() => page.evaluate(() => window.lateCueTexture()), /Cue textures must be created during evaluation/);
    await run("solid(0).out(o1); solid(0).tex(undefined, { stop: true });", "Cue textures render offscreen");
    await run("solid(0).out(o1, { renderTarget: {} });", "Cue contains an unmanaged render target or scene");
    assert.deepEqual(await inspect(), paired);

    await run(`const input = solid(0, 1, 0).tex(undefined, { width: 2, height: 2 });
window.retentionTexture = input;
window.cueRetirementCount = 0;
input.renderTarget.addEventListener("dispose", () => window.cueRetirementCount++);
setFunction({ name: "retainedCueSource", type: "src", inputs: [],
  node: st => TSL.texture(input, st) });
retainedCueSource().out(o0);`);
    assert.deepEqual(await pixel(0), [0, 1, 0, 1]);
    const previous = await status.textContent();
    await editor.fill(`const pending = retainedCueSource().brightness(0);
const reader = solid(0, 0, 0).layer(src(window.retentionTexture));
await new Promise(resolve => { window.resumeCueTextureReaders = resolve; });
pending.out(o1);
reader.out(o3);
render(o1);`);
    await editor.press("Control+Shift+Enter");
    await page.waitForFunction(() => typeof window.resumeCueTextureReaders === "function");
    await page.evaluate(() => window.cueOutputDispatch.replaceProducer());
    assert.equal(await page.evaluate(() => window.cueRetirementCount), 0);
    assert.deepEqual(await pixel(0), [0, 0, 1, 1]);
    await page.evaluate(() => window.resumeCueTextureReaders());
    await waitForCueStatus(page, previous);
    const eagerPixels = [await pixel(1), await pixel(3)];
    assert.deepEqual(eagerPixels, [[0, 1, 0, 1], [0, 1, 0, 1]]);
    assert.equal(await page.evaluate(() => window.cueRetirementCount), 0);
    await run("solid(0).out(o1); solid(0).out(o3);");
    assert.equal(await page.evaluate(() => window.cueRetirementCount), 1);
    assert.equal((await inspect()).display, "o1");
    console.log(JSON.stringify({ score: "cue output dispatch", rendering: paired.rendering,
      requests: paired.requests, pairedDisplay: paired.display, eagerPixels, disposals: 1 }));
  } finally { await page.close(); }
};

const checkTrailLifecycle = async (browser, baseUrl) => {
  const page = await browser.newPage({ viewport: { width: 1000, height: 750 } });
  const editor = page.getByLabel("Scene cue");
  const status = page.locator("#status");
  const run = async (source, error) => {
    const previous = await status.textContent();
    await editor.fill(source);
    await editor.press("Control+Shift+Enter");
    if (error) await page.locator("#error").filter({ hasText: error }).waitFor();
    else await waitForCueStatus(page, previous);
  };
  try {
    await page.addInitScript(() => {
      window.observeTriodePlayground = (runtime, _host, _loop, { DataUtils }) => {
        const tick = runtime.tick.bind(runtime);
        const status = document.getElementById("status");
        runtime.tick = () => {
          if (status.textContent.startsWith("Preparing")) tick(0);
        };
        const errors = [];
        new window.MutationObserver(() => {
          if (status.textContent.startsWith("Trail:")) errors.push(status.textContent);
        }).observe(status, { childList: true });
        const output = runtime.o[1];
        let trail, disposals = 0;
        window.trailLifecycle = {
          watch() {
            [trail] = output.passes;
            const dispose = trail.dispose;
            trail.dispose = () => { disposals++; dispose(); };
          },
          step(fade, visible = false) {
            window.trailFade = fade;
            window.trailSourceVisible = visible;
            tick(0);
          },
          async snapshot() {
            const { read, write } = output.history;
            const pixels = await runtime.renderer.readRenderTargetPixelsAsync(read, 0, 0, 1, 1);
            return { rendering: runtime.rendering, samePass: trail === output.passes[0],
              rgba: Array.from(pixels.subarray(0, 4), DataUtils.fromHalfFloat),
              errors: errors.slice(), disposals, history: [read.texture.uuid, write.texture.uuid].sort(),
              display: runtime.output.label };
          },
        };
      };
    });
    const url = selectedBackend(new URL("/playground/index.html?example=textured-box-jsx", baseUrl));
    await page.goto(url.href);
    await waitForCueStatus(page, "");
    await run(`window.trailFade = 0.25;
window.trailSourceVisible = true;
const visible = () => Number(window.trailSourceVisible);
solid(visible, 0, 0, visible).out(o0);
trail(o0, { fade: () => {
  if (window.trailFade === "throw") throw new Error("Broken trail sample");
  return window.trailFade;
} }).out(o1);
render(o1);`);
    const snapshot = () => page.evaluate(() => window.trailLifecycle.snapshot());
    await page.evaluate(() => window.trailLifecycle.watch());
    const first = await snapshot();
    checkRenderer(first.rendering);
    assert.deepEqual(first.rgba, [1, 0, 0, 1], "Trail samples the earlier output from the same frame");
    const samples = [];
    for (const [fade, expectedRed, errors] of [
      [0.25, 0.75, 0], [2, 0.5625, 1], ["throw", 0.421875, 1],
      [0.5, 0.2109375, 1], ["throw", 0.10546875, 2],
    ]) {
      await page.evaluate(fade => window.trailLifecycle.step(fade), fade);
      const state = await snapshot();
      assert.deepEqual(state.rgba, [expectedRed, 0, 0, 1], "Trail fades the previous frame with its last valid sample");
      assert.equal(state.errors.length, errors);
      assert.equal(state.samePass, true);
      assert.equal(state.disposals, 0);
      samples.push(state.rgba[0]);
    }
    await page.evaluate(() => window.trailLifecycle.step(0.5, true));
    await run("trail(o0, { fade: () => 2 }).out(o1); render(o1);", "Trail fade must be a finite number");
    const retained = await snapshot();
    assert.equal(retained.samePass, true);
    assert.deepEqual(retained.rgba, [1, 0, 0, 1]);
    assert.deepEqual(retained.errors, [
      "Trail: Trail fade must be a finite number from 0 to 1", "Trail: Broken trail sample",
    ]);
    assert.equal(retained.display, "o1");
    await run("solid(0, 0, 1).out(o1);");
    const replaced = await snapshot();
    assert.equal(replaced.samePass, false);
    assert.equal(replaced.disposals, 1);
    assert.deepEqual(replaced.history, first.history, "Replacing a trail does not release the output history");
    assert.deepEqual(replaced.rgba, [0, 0, 1, 1]);
    console.log(JSON.stringify({ score: "trail pass lifecycle", rendering: first.rendering,
      samples, diagnostics: retained.errors, rejectedStageRetained: true, passDisposed: 1, historyReused: true }));
  } finally { await page.close(); }
};

const checkTerrainAndDotsComponents = async (browser, baseUrl) => {
  const page = await browser.newPage({ viewport: { width: 1080, height: 800 } });
  try {
    await page.addInitScript(() => {
      window.observeTriodePlayground = (runtime, host, _loop, { DataUtils }) => {
        const tick = runtime.tick.bind(runtime);
        runtime.tick = () => tick(0);
        const ids = new WeakMap();
        let next = 0;
        const id = object => {
          if (!object) return;
          if (!ids.has(object)) ids.set(object, ++next);
          return ids.get(object);
        };
        const findNodes = (node, filter) => {
          const found = new Set();
          node.traverse(candidate => { if (filter(candidate)) found.add(candidate); });
          return [...found];
        };
        const inputs = node => [...new Set(findNodes(node, n => n.isTextureNode)
          .map(({ value }) => runtime.o.find(output =>
            [output.history.read.texture, output.history.write.texture].includes(value))?.label)
          .filter(Boolean))].sort();
        const pixels = async slot => {
          const target = runtime.o[slot].history.read;
          const { width, height } = target;
          const data = await runtime.renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height);
          const sum = [0, 0, 0];
          let lit = 0;
          for (let i = 0; i < data.length; i += 4) {
            for (let c = 0; c < 3; c++) {
              const value = DataUtils.fromHalfFloat(data[i + c]);
              sum[c] += value;
              if (value > 0.1) lit++;
            }
          }
          return { width, height, sum: sum.map(Math.round), lit };
        };
        window.componentReuse = {
          async terrain() {
            const { scene, camera } = runtime.o[0].passes[0];
            const surface = scene.getObjectByName("Terrain");
            const light = scene.getObjectByProperty("isDirectionalLight", true);
            const { material } = surface;
            return { rendering: runtime.rendering, amounts: findNodes(material.positionNode, n => typeof n.value === "number").map(n => n.value),
              segments: surface.geometry.parameters.widthSegments, vertices: surface.geometry.attributes.position.count,
              height: inputs(material.positionNode), paint: inputs(material.colorNode),
              wireframe: material.wireframe, flatShading: material.flatShading,
              castShadow: surface.castShadow, receiveShadow: surface.receiveShadow, lightShadow: light.castShadow,
              camera: { position: camera.position.toArray(), zoom: camera.zoom }, pixels: await pixels(0) };
          },
          async dots() {
            const pass = runtime.o[1].passes[0];
            const sprite = pass.scene.getObjectByProperty("isSprite", true);
            return { rendering: runtime.rendering, commit: host.inspect(runtime.o[1]).commit,
              ids: [pass, sprite, sprite.geometry, sprite.material, sprite.material.positionNode].map(id),
              count: sprite.count, color: findNodes(sprite.material.colorNode, n => n.isUniformNode && typeof n.value === "number")
                .map(n => [id(n), n.value]), pixels: await pixels(1) };
          },
        };
      };
    });
    const afterFrames = () => page.evaluate(() => new Promise(resolve =>
      requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const open = async (id, params) => {
      const url = selectedBackend(new URL("/playground/index.html?example=" + id, baseUrl));
      if (params) url.searchParams.set("params", JSON.stringify(params));
      await page.goto(url.href);
      await waitForCueStatus(page, "");
      await afterFrames();
    };
    for (const [wireframe, segments] of [[false, 250], [true, 84]]) {
      await open("terrain-displacement-jsx", wireframe ? { wireframe: 1 } : undefined);
      assert.equal(await page.locator('[data-component="Terrain"]').count(), 0, "Controlled terrain adds no inactive controls");
      const terrain = await page.evaluate(() => window.componentReuse.terrain());
      checkRenderer(terrain.rendering);
      assert.equal(terrain.segments, segments);
      assert.equal(terrain.vertices, (segments + 1) ** 2);
      assert.ok(terrain.amounts.some(value => Math.abs(value - 2.35) < 1e-6));
      assert.deepEqual([terrain.height, terrain.paint], [["o2"], ["o1"]]);
      assert.deepEqual([terrain.flatShading, terrain.wireframe, terrain.castShadow, terrain.receiveShadow, terrain.lightShadow],
        [!wireframe, wireframe, true, true, true]);
      assert.ok(terrain.camera.position.every((value, i) => Math.abs(value - [0, 3.8, 4.2][i]) < 1e-8));
      assert.equal(terrain.camera.zoom, 0.85);
      assert.ok(terrain.pixels.lit > 100);
      console.log(JSON.stringify({ score: "controlled TerrainSurface", ...terrain }));
    }
    await open("dots-storm-jsx");
    const before = await page.evaluate(() => window.componentReuse.dots());
    await page.locator("#param-brightness").fill("0.42");
    await page.locator("#status").filter({ hasText: "Parameters applied (live)" }).waitFor();
    await afterFrames();
    const after = await page.evaluate(() => window.componentReuse.dots());
    checkRenderer(before.rendering);
    checkRenderer(after.rendering);
    assert.deepEqual(before.ids, after.ids);
    assert.equal(before.commit, after.commit);
    assert.equal(before.count, 1600);
    assert.equal(after.count, before.count);
    const gain = before.color.find(([, value]) => Math.abs(value - 0.15) < 1e-7);
    assert.ok(gain);
    assert.equal(after.color.find(([id]) => id === gain[0])?.[1], 0.42);
    assert.notDeepEqual(before.pixels.sum, after.pixels.sum);
    console.log(JSON.stringify({ score: "Dots Storm live brightness", rendering: after.rendering,
      stableIds: after.ids, count: after.count, gain: [gain[1], 0.42], pixels: [before.pixels, after.pixels] }));
  } finally { await page.close(); }
};

const checkFinalCues = async (browser, baseUrl) => {
  const page = await browser.newPage();
  const errors = attachErrorCollectors(page, baseUrl);
  const editor = page.getByLabel("Scene cue");
  const picker = page.locator("#example-select");
  const status = page.locator("#status");
  const wait = (previous) => page.waitForFunction(old => {
    const text = document.getElementById("status").textContent;
    return text.startsWith("Scene committed") && text !== old;
  }, previous, { timeout: PAGE_TIMEOUT_MS });
  const run = async (source, marker) => {
    const previous = await status.textContent();
    const offset = source.indexOf(marker);
    assert.ok(offset >= 0, `Cannot locate cue: ${marker}`);
    await editor.fill(source);
    await editor.evaluate((field, caret) => field.setSelectionRange(caret, caret), offset);
    await editor.press("Alt+Enter");
    await wait(previous);
  };
  const pick = async (id) => {
    const previous = await status.textContent();
    await picker.selectOption(id);
    await wait(previous);
  };
  page.on("dialog", dialog => dialog.accept());
  try {
    await page.addInitScript(() => {
      window.observeTriodePlayground = (runtime, host) => {
        const { o, renderer, presentation } = runtime;
        let old;
        let first;
        let captureBackdrop = false;
        let backdrop;
        const pixel = document.createElement("canvas");
        pixel.width = pixel.height = 1;
        const pixels = pixel.getContext("2d", { willReadFrequently: true });
        const sample = (output, x, y) => {
          const target = output.history.read;
          return renderer.readRenderTargetPixelsAsync(target, Math.floor(target.width * x),
            Math.floor(target.height * y), 1, 1);
        };
        const draw = presentation.draw.bind(presentation);
        presentation.draw = (...args) => {
          draw(...args);
          if (captureBackdrop) {
            const { canvas } = runtime;
            backdrop = [0.1, 0.9].flatMap(y => [0.1, 0.9].map(x => {
              pixels.drawImage(canvas, Math.floor(canvas.width * x), Math.floor(canvas.height * y), 1, 1, 0, 0, 1, 1);
              return Array.from(pixels.getImageData(0, 0, 1, 1).data);
            }));
            captureBackdrop = false;
          }
          if (!old || o[1].passes[0] === old) return;
          old = null;
          first = Promise.all([o[0], o[1]].map(output => sample(output, 0.1, 0.1)))
            .then(pixels => pixels.map(pixel => Array.from(pixel.subarray(0, 4))));
        };
        window.finalCueProbe = {
          rendering: runtime.rendering,
          watchSeed() { old = o[1].passes[0]; first = null; },
          hasSeed: () => Boolean(first),
          seed: () => first,
          watchBackdrop() { backdrop = undefined; captureBackdrop = true; },
          backdrop: () => backdrop,
          size: () => [runtime.canvas.width, runtime.canvas.height],
          scenes: () => o.map(output => host.inspect(output).commit),
          display: () => runtime.output.label,
        };
      };
    });
    await page.goto(selectedBackend(new URL(`${baseUrl}/playground/index.html`)).href);
    await wait("");
    checkRenderer(await page.evaluate(() => window.finalCueProbe.rendering));
    const stale = "solid(1, 0, 1).out(o1);";
    await run(stale, stale);
    await page.evaluate(() => window.finalCueProbe.watchSeed());
    await pick("afterimage-jsx");
    await page.waitForFunction(() => window.finalCueProbe.hasSeed());
    const [source, feedback] = await page.evaluate(() => window.finalCueProbe.seed());
    assert.deepEqual(feedback, source, "First feedback frame copies the source over previously published history");
    assert.equal(source[0], 0, "The sampled corner must expose any stale colored history");

    await pick("render-to-texture-jsx");
    const before = await page.evaluate(() => window.finalCueProbe.scenes());
    const original = await editor.inputValue();
    const marker = "-turn + Math.PI / 2";
    const changed = "-turn + Math.PI / 4";
    assert.ok(original.includes(marker));
    await run(original.replace(marker, changed), changed);
    const after = await page.evaluate(() => window.finalCueProbe.scenes());
    assert.notEqual(after[1], before[1], "The torus source publishes");
    assert.equal(after[2], before[2], "The shared sphere and backdrop scene stays published");
    assert.equal(await page.evaluate(() => window.finalCueProbe.display()), "o2");

    // At 3:1 the corner samples are outside the sphere grid.
    const resizeBackdrop = async (size) => {
      await page.locator("#stage-frame").evaluate((frame, [width, height]) => {
        Object.assign(frame.style, { width: `${width}px`, height: `${height}px` });
      }, size);
      await page.waitForFunction(([width, height]) => {
        const [w, h] = window.finalCueProbe.size();
        return w === width * window.devicePixelRatio && h === height * window.devicePixelRatio;
      }, size, { timeout: PAGE_TIMEOUT_MS });
    };
    const paintBackdrop = async (blue) => {
      const source = `renderScene(<mesh><planeGeometry args={[2, 2]} /><nodeMaterial
        vertexNode={TSL.vec4(TSL.positionLocal.xy, 0, 1)}
        fragmentNode={TSL.vec4(TSL.step(0.5, TSL.uv().y).mul(0.75).add(0.0625),
          TSL.step(0.5, TSL.uv().x).mul(0.75).add(0.0625), ${blue}, 1)} /></mesh>, o1);`;
      const previous = await page.evaluate(() => window.finalCueProbe.scenes());
      await run(source, "renderScene");
      const current = await page.evaluate(() => window.finalCueProbe.scenes());
      assert.notEqual(current[1], previous[1]);
      assert.equal(current[2], after[2], "Replacing the producer keeps the backdrop scene published");
    };
    const checkBackdrop = async (blue) => {
      await page.evaluate(() => window.finalCueProbe.watchBackdrop());
      const capture = await page.waitForFunction(() => window.finalCueProbe.backdrop(), null, { timeout: PAGE_TIMEOUT_MS });
      const actual = await capture.jsonValue();
      const expected = [[232, 71], [232, 232], [71, 71], [71, 232]];
      for (const [index, color] of actual.entries()) {
        const target = [...expected[index], blue, 255];
        assert.ok(color.every((value, channel) => Math.abs(value - target[channel]) <= 2),
          `Backdrop corner ${index}: ${color} should match ${target}`);
      }
      return actual;
    };
    await resizeBackdrop([540, 180]);
    await paintBackdrop(0.25);
    const corners = await checkBackdrop(137);
    await resizeBackdrop([672, 224]);
    await checkBackdrop(137);
    await paintBackdrop(0.0625);
    const resizedCorners = await checkBackdrop(71);
    console.log(JSON.stringify({ rendering: await page.evaluate(() => window.finalCueProbe.rendering),
      score: "output texture corners", corners, resizedCorners }));
    assert.deepEqual(errors, [], errors.join("\n"));
  } finally {
    await page.close();
  }
};

const main = async () => {
  await fs.access(siteDistDir);

  const generatedPages = await collectExamplePages();
  assert.ok(
    generatedPages.length > 0,
    `No generated example pages found in ${siteDistDir}/examples`,
  );

  const archivedIds = playgroundExamples.map(({ id }) => id);
  const maintainedIds = editorExamples.map(({ id }) => id);
  assert.ok(archivedIds.length >= 12, "Expected at least 12 archived presets");
  for (const id of archivedIds) {
    assert.ok(maintainedIds.includes(id) || maintainedIds.includes(id + "-jsx"), `Missing maintained preset for ${id}`);
  }

  const port = await listen();
  const baseUrl = `http://127.0.0.1:${port}`;
  const browserType = process.argv.includes("--firefox") ? firefox : chromium;
  const browser = await browserType.launch(browserType === chromium ? {
    headless: true, ...(process.env.TRIODE_BROWSER && { channel: process.env.TRIODE_BROWSER }),
    ...(expectedBackend === "webgpu" && process.platform === "linux" && {
      args: ["--enable-unsafe-webgpu", "--enable-features=Vulkan", "--use-angle=vulkan", "--disable-vulkan-surface"],
    }),
  } : { firefoxUserPrefs: { "dom.webgpu.enabled": false, "webgl.force-enabled": true } });
  const checkTerrainPilot = () => checkTerrainComponentPilot(browser, baseUrl, {
    selectedBackend, checkRenderer, waitForCueStatus, runCueBlock,
  });
  const checkColumns = () => checkColumnFields(browser, baseUrl, {
    selectedBackend, checkRenderer, waitForCueStatus, runCueBlock,
  });
  const checkFbm = () => checkBandLimitedFbm(browser, baseUrl, {
    selectedBackend, checkRenderer, waitForCueStatus, attachErrorCollectors,
  });
  const thumbnail = process.argv.includes("--audio-band-history-thumbnail");
  const checkAudioBands = () => checkAudioBandHistory(browser, baseUrl, {
    selectedBackend, checkRenderer, waitForCueStatus, attachErrorCollectors, thumbnail,
  });

  try {
    if (thumbnail || process.argv.includes("--audio-band-history-only")) {
      await checkAudioBands();
      return;
    }
    if (process.argv.includes("--band-limited-fbm-only")) {
      await checkFbm();
      return;
    }
    if (process.argv.includes("--waveform-scope-only")) {
      const failures = await runVisibilityChecks(browser, baseUrl, "waveform-scope");
      assert.deepEqual(failures, [], failures.join("\n"));
      await checkWaveformGallery(browser, baseUrl);
      return;
    }
    if (process.argv.includes("--fluid-blue-only")) {
      const failures = await runVisibilityChecks(browser, baseUrl, "fluid-blue");
      assert.deepEqual(failures, [], failures.join("\n"));
      await checkFluidBlueGallery(browser, baseUrl);
      return;
    }
    if (process.argv.includes("--image-palette-only")) {
      const failures = await runVisibilityChecks(browser, baseUrl, "image-palette");
      assert.deepEqual(failures, [], failures.join("\n"));
      await checkImagePaletteGallery(browser, baseUrl);
      return;
    }
    if (process.argv.includes("--column-fields-only")) {
      await checkColumns();
      return;
    }
    if (process.argv.includes("--terrain-pilot-only")) {
      await checkTerrainPilot();
      return;
    }
    if (process.argv.includes("--particle-links-only")) {
      await checkParticleLinks(browser, baseUrl);
      return;
    }
    if (process.argv.includes("--texture-cues-only")) {
      await checkTextureCues(browser, baseUrl);
      await checkCueOutputDispatch(browser, baseUrl);
      await checkTrailLifecycle(browser, baseUrl);
      await checkTerrainAndDotsComponents(browser, baseUrl);
      await checkFinalCues(browser, baseUrl);
      return;
    }
    if (process.argv.includes("--attribution-only")) {
      await checkPlaygroundAttribution(browser, baseUrl);
      await checkGalleryAttribution(browser, baseUrl);
      return;
    }
    const rehearsalOnly = process.argv.includes("--live-cue-rehearsals-only");
    if (!rehearsalOnly) {
      await checkDynamicInstancing(browser, baseUrl);
      if (process.argv.includes("--dynamic-instancing-only")) return;
      await checkPlaygroundAttribution(browser, baseUrl);
      await checkGalleryAttribution(browser, baseUrl);
    }
    await checkLiveCueRehearsals(browser, baseUrl, {
      selectedBackend,
      checkRenderer,
      waitForCueStatus,
      runCueBlock,
    });
    if (rehearsalOnly) return;
    await checkTrailSwitch(browser, baseUrl);
    await checkDrawingCues(browser, baseUrl);
    await checkParticleLinks(browser, baseUrl);
    await checkTextureCues(browser, baseUrl);
    await checkCueOutputDispatch(browser, baseUrl);
    await checkTrailLifecycle(browser, baseUrl);
    await checkTerrainAndDotsComponents(browser, baseUrl);
    await checkFinalCues(browser, baseUrl);
    await checkTerrainPilot();
    await checkColumns();
    await checkFbm();
    await checkAudioBands();
    const visibilityFailures = await runVisibilityChecks(browser, baseUrl);
    await checkWaveformGallery(browser, baseUrl);
    await checkFluidBlueGallery(browser, baseUrl);
    await checkImagePaletteGallery(browser, baseUrl);
    await checkGalleryIndex(browser, baseUrl);
    await checkGalleryRecovery(browser, baseUrl);
    await checkPresetOwnership(browser, baseUrl);
    const generatedFailures = await runGeneratedExampleChecks(
      browser,
      baseUrl,
      generatedPages,
    );
    const maintainedFailures = await runPlaygroundPresetChecks(
      browser,
      `${baseUrl}/playground/index.html`,
      maintainedIds.filter((id) => !(id in visibilityCases)),
      "Scene committed",
    );
    const archivedFailures = await runPlaygroundPresetChecks(
      browser,
      `${baseUrl}/legacy-playground/playground/index.html`,
      archivedIds,
      "Live",
    );

    const failures = [...visibilityFailures, ...generatedFailures, ...maintainedFailures, ...archivedFailures];
    if (failures.length > 0) {
      throw new Error(`Browser examples smoke failed:\n${failures.join("\n")}`);
    }
  } finally {
    await browser.close();
    await closeServer();
  }

  console.log(
    `browser examples smoke passed (${generatedPages.length} gallery routes, default JSX sketch, ${maintainedIds.length} maintained presets, ${archivedIds.length} archived presets)`,
  );
};

await main();

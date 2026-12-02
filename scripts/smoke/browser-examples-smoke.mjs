import assert from "node:assert/strict";
import { createServer } from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, firefox } from "playwright";
import { playgroundExamples } from "../../site/playground/examples.js";
import { editorExamples } from "../../site/playground-r3f/example-ports.js";
import { mixedSketch } from "../../site/playground-r3f/mixed-sketch.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..", "..");
const siteDistDir = path.resolve(rootDir, process.env.SITE_OUT_DIR || "site-dist");

const PAGE_TIMEOUT_MS = 45000;
const RENDER_SETTLE_MS = 450;
const PLAYGROUND_SETTLE_MS = 300;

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
// Fog Lattice additionally requires motion because its floor alone spans the stage.
const visibilityCases = {
  "mixed-sketch":             ["spin", 4, 4, 20],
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
};

function installPlaygroundCapture({ fixedTrail = false } = {}) {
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
        const { sample, pixels } = measure(previousPixels);
        samples.push(sample);
        if (trackMotion) previousPixels = pixels;
        if (samples.length === 3) presentation.draw = draw;
      };
    };
  };
}

const runVisibilityChecks = async (browser, baseUrl) => {
  const parameterizedPresets = [mixedSketch, ...editorExamples].filter(({ params }) => params.length > 0);
  assert.deepEqual(Object.keys(visibilityCases).sort(), parameterizedPresets.map(({ id }) => id).sort());
  const failures = [];
  for (const { id, params } of parameterizedPresets) {
    const [control, value, minContrast, minSpan, minMotion] = visibilityCases[id];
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
      console.log(JSON.stringify({ browser: browser.browserType().name(), version: browser.version(),
        rendering, preset: id, variant, minContrast, minSpan, minMotion, samples }));
      const visibleFrames = samples.filter(({ contrastPercent, spanX, spanY }) =>
        contrastPercent >= minContrast && spanX >= minSpan && spanY >= minSpan);
      if (visibleFrames.length < 2) {
        failures.push(`- ${id} ${variant}: expected at least two frames with ${minContrast}% contrasting pixels and ${minSpan}% span on both stage axes`);
      }
      if (minMotion !== undefined && !samples.slice(1).every(({ motionPercent }) => motionPercent >= minMotion)) {
        failures.push(`- ${id} ${variant}: expected at least ${minMotion}% of pixels to change between each sampled image of the rotating lattice`);
      }
    };

    try {
      await page.addInitScript(installPlaygroundCapture);
      const url = new URL(`${baseUrl}/playground/index.html`);
      if (id !== mixedSketch.id) url.searchParams.set("example", id);
      if (process.argv.includes("--force-webgl2")) url.searchParams.set("backend", "webgl2");
      await page.goto(url.href, { timeout: PAGE_TIMEOUT_MS });
      await waitForCommit();
      assert.equal(await page.locator("#example-select").inputValue(), id);
      const numberInput = page.locator(".param-row").filter({ has: page.locator(`#param-${control}`) })
        .locator('input[type="number"]');
      assert.equal(await numberInput.inputValue(), String(params.find(({ name }) => name === control).value));
      await checkVisibility("default");

      const previous = await status.textContent();
      await numberInput.fill(String(value));
      assert.equal(await numberInput.inputValue(), String(value));
      await waitForCommit(previous);
      assert.match(await status.textContent(), /^Parameters applied/, `${id} automatically applied ${control}`);
      await checkVisibility(`${control}:${value}`);

      if (id === mixedSketch.id) {
        await page.waitForURL((shared) => shared.searchParams.get("example") === id
          && shared.searchParams.get("params") === JSON.stringify({ spin: value }),
        { timeout: PAGE_TIMEOUT_MS });
        await page.reload({ timeout: PAGE_TIMEOUT_MS });
        await waitForCommit();
        assert.equal(await numberInput.inputValue(), String(value));
        await checkVisibility(`${control}:${value} share link`);
      }
      assert.deepEqual(runtimeErrors, [], runtimeErrors.join("\n"));
    } catch (error) {
      failures.push(`- ${id}: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      await page.close();
    }
  }
  return failures;
};

const checkTrailSwitch = async (browser, baseUrl) => {
  const page = await browser.newPage({ viewport: { width: 1260, height: 900 } });
  const status = page.locator("#status");
  const picker = page.locator("#example-select");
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
  const sampleFrame = async () => {
    const sample = await page.evaluate(() => window.sampleTrailFrame());
    assert.ok(sample, "Expected the trail probe to present a frame");
    return sample;
  };

  page.on("dialog", dialog => dialog.accept());
  try {
    await page.addInitScript(installPlaygroundCapture, { fixedTrail: true });
    const url = new URL(`${baseUrl}/playground/index.html`);
    url.searchParams.set("example", terrain);
    if (process.argv.includes("--force-webgl2")) url.searchParams.set("backend", "webgl2");
    await page.goto(url.href, { timeout: PAGE_TIMEOUT_MS });
    await waitForStatus("Scene committed");
    const { corner: terrainCorner } = await sampleFrame();
    assert.ok(terrainCorner.some(channel => channel > 32), "Terrain must seed the trail output with a colored corner");

    await page.evaluate(() => window.rejectNextTrailDraw());
    await selectPreset("line-loop-thread-jsx", "Draw:");
    assert.match(await page.locator("#error").textContent(), /Injected trail draw failure/);
    const rejected = await sampleFrame();
    assert.deepEqual(rejected.corner, terrainCorner, "Rejected trail cue leaves the terrain history on screen");

    await selectPreset("points-trail-jsx", "Scene committed");
    const points = await sampleFrame();
    assert.deepEqual(points.corner, [0, 0, 0], "Points Trail begins with clean history after Terrain");
    assert.ok(points.visible, "Points Trail draws immediately after the switch");
    const rendering = await page.evaluate(() => window.triodeRendering);
    console.log(JSON.stringify({ browser: browser.browserType().name(), version: browser.version(),
      rendering, terrainCorner, rejected, points }));
  } finally {
    await page.close();
  }
};

const checkGalleryIndex = async (browser, baseUrl) => {
  const page = await browser.newPage();
  try {
    const response = await page.goto(`${baseUrl}/examples/index.html`);
    assert.equal(response.status(), 200);
    const links = await page.locator(".examples-grid a").evaluateAll((anchors) =>
      anchors.map((anchor) => [anchor.querySelector("h3").textContent, anchor.href]),
    );
    assert.deepEqual(
      new Map(links),
      new Map([mixedSketch, ...editorExamples].map(({ id, label }) => [
        label,
        `${baseUrl}/examples/index.html?example=${id}`,
      ])),
    );
    assert.equal(links.length, editorExamples.length + 1);
    assert.equal(await page.locator(".sketch-stage canvas").count(), 0);

    const search = page.getByRole("searchbox", { name: "Search sketches" });
    await search.fill("no sketch matches this");
    await page.getByRole("heading", { name: "No sketches found" }).waitFor();
    await page.getByRole("button", { name: "Clear search" }).click();
    assert.equal(await search.inputValue(), "");

    await page.getByRole("link", { name: "Scene Texture Bridge", exact: true }).click();
    await page.locator('.sketch-stage[data-preview-state="playing"] canvas').waitFor({ timeout: PAGE_TIMEOUT_MS });
    const [editor] = await Promise.all([
      page.context().waitForEvent("page"),
      page.getByRole("link", { name: "Open in Playground" }).click(),
    ]);
    await editor.waitForFunction(
      () => document.querySelector("#status")?.textContent.startsWith("Scene committed"),
      null,
      { timeout: PAGE_TIMEOUT_MS },
    );
    assert.equal(await editor.locator("#example-select").inputValue(), "scene-texture-bridge-jsx");
    await editor.close();
    await page.getByRole("link", { name: "Back to Examples" }).click();
    await page.getByRole("link", { name: "Scene Texture Bridge", exact: true }).waitFor();
    assert.equal(await page.locator(".sketch-stage canvas").count(), 0);
  } finally {
    await page.close();
  }
};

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
  assert.equal(maintainedIds.length, archivedIds.length);

  const port = await listen();
  const baseUrl = `http://127.0.0.1:${port}`;
  const browserType = process.argv.includes("--firefox") ? firefox : chromium;
  const browser = await browserType.launch(browserType === chromium ? {
    headless: true, ...(process.env.TRIODE_BROWSER && { channel: process.env.TRIODE_BROWSER }),
  } : { firefoxUserPrefs: { "dom.webgpu.enabled": false, "webgl.force-enabled": true } });

  try {
    await checkTrailSwitch(browser, baseUrl);
    const visibilityFailures = await runVisibilityChecks(browser, baseUrl);
    await checkGalleryIndex(browser, baseUrl);
    await checkGalleryRecovery(browser, baseUrl);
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

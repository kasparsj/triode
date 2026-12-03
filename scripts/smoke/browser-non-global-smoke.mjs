import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, firefox } from "playwright";
import { build } from "vite";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..", "..");
const browserArg = process.argv.find((arg) => arg.startsWith("--browser="));
const browserName = browserArg
  ? browserArg.replace("--browser=", "").toLowerCase()
  : "chromium";
const expectedBackend = process.argv.includes("--force-webgl2")
  ? "webgl2"
  : process.argv.includes("--require-webgpu") ? "webgpu" : null;
const PAGE_LOAD_TIMEOUT_MS = 30000;
const READY_TIMEOUT_MS = 60000;
const FIREFOX_WEBGL_FAILURE_PATTERNS = [
  /WebGL context could not be created/i,
  /WebGL creation failed/i,
  /FEATURE_FAILURE_WEBGL_EXHAUSTED_DRIVERS/i,
  /Error creating WebGL context/i,
  /WebGLRenderer@/i,
  /_initThree@/i,
];
const smokePath = "/__non_global_2d_smoke__.html";
const esmProbePath = "/__triode_package_probe__.js";

const launchers = {
  chromium,
  firefox,
};

const isKnownWebGLFailure = (message) =>
  FIREFOX_WEBGL_FAILURE_PATTERNS.some((pattern) => pattern.test(message));

const hasKnownWebGLFailures = (errorMessages) =>
  errorMessages.some(isKnownWebGLFailure);

const shouldAllowFirefoxWebGLFallback =
  !expectedBackend && browserName === "firefox" && process.env.CI === "true";

if (!launchers[browserName]) {
  throw new Error(
    `Unsupported browser "${browserName}". Use one of: ${Object.keys(launchers).join(", ")}`,
  );
}

const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
};

const { output } = await build({
  configFile: false,
  root: rootDir,
  define: { global: "globalThis" },
  logLevel: "error",
  plugins: [{
    name: "triode-package-probe",
    resolveId: (id) => id === "virtual:triode-package-probe" ? "\0" + id : null,
    load: (id) => id === "\0virtual:triode-package-probe"
      ? 'export { default } from "triode"; export * as TSL from "three/tsl"; export { DataUtils } from "three";'
      : null,
  }],
  build: {
    target: "esnext",
    write: false,
    rollupOptions: {
      input: "virtual:triode-package-probe",
      preserveEntrySignatures: "strict",
      output: { inlineDynamicImports: true },
    },
  },
});

const smokeHtml = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>non-global 2D smoke</title>
    <style>
      html, body { margin: 0; width: 100%; height: 100%; background: #000; overflow: hidden; }
      canvas { width: 100%; height: 100%; }
    </style>
  </head>
  <body>
    <script src="/dist/triode.js"></script>
    <script type="module">
      window.__smoke = {
        ready: false,
        error: null,
        defaultMakeGlobalDisabled: null,
        hasGlobalOsc: null,
        hasLoadScript: null,
        hasGetCode: null,
        hasGridGeometry: null,
        hasProcessFunction: null,
        hasMathMap: null,
        hasLoadScriptAfterDispose: null,
        hasGetCodeAfterDispose: null,
        hasGridGeometryAfterDispose: null,
        hasMathMapAfterDispose: null,
        friendlyAliasTexMatches: null,
        friendlyAliasRandomMatches: null,
        friendlyAliasNoiseUtilMatches: null,
        noiseTransformPreserved: null,
        onFrameHookWorks: null,
        liveGlobalsToggleWorks: null,
        renderAliasChainWorks: null,
        clearAliasChainWorks: null,
        rotateDegAvailable: null,
        rotateRadAvailable: null,
        rotateUnitHelpersCompile: null,
        rotateDeprecationWarned: null,
        onErrorCaptured: null,
        onErrorContext: null,
        onErrorMessage: null,
        canvasInputReboundToActiveRuntime: null,
        keyboardInputReboundToActiveRuntime: null,
        legacyModeDefaultsApplied: null,
        legacyModeSuppressesDeprecationWarnings: null,
        canvasCount: 0
      };
      try {
        const backend = ${JSON.stringify(expectedBackend)};
        const forceWebGL = backend === "webgl2";
        const hydra = await Triode.create({ detectAudio: false, forceWebGL, ...(backend && { autoLoop: false }) });
        const H = hydra.synth;
        window.__smoke.defaultMakeGlobalDisabled = hydra.makeGlobal === false;
        window.__smoke.friendlyAliasTexMatches = H.tex === H.tx;
        window.__smoke.friendlyAliasRandomMatches = H.random === H.rnd;
        window.__smoke.friendlyAliasNoiseUtilMatches = H.noiseUtil === H.nse;
        window.__smoke.noiseTransformPreserved = typeof H.noise === 'function';
        const retired = ['scene', 'stage', 'shadowMap', 'ensureCssRenderer', 'css2DRenderer',
          'css3DRenderer', 'gm', 'geom', 'mt', 'mat', 'cmp', 'compose', 'THREE', 'GridGeometry',
          'ortho', 'perspective', 'camera', 'setCameraAttrs', 'setCameraBounds',
          'screenCoords', 'normalizedCoords', 'cartesianCoords', 'basic', 'phong', 'lambert',
          'material', 'texMat', 'createSceneTexture', 'createQuadScene'];
        const inspect = (instance) => {
          const scopes = [instance, instance.synth, instance.modules, instance.o[0],
            instance.synth.solid(0), instance.synth.gui, instance.synth.tex, window];
          const present = retired.flatMap((key) => scopes.flatMap((scope, index) => key in scope ? [[index, key]] : []));
          instance.eval('window.evalBindings = [' + retired.map((key) => 'typeof ' + key).join(',') + ']');
          if (present.length || window.evalBindings.some((type) => type !== 'undefined')) {
            throw new Error('Retired 3D API is reachable: ' + JSON.stringify({ present, evalBindings: window.evalBindings }));
          }
        };
        inspect(hydra);
        hydra.liveGlobals(true);
        inspect(hydra);
        hydra.liveGlobals(false);
        const { default: PackageEntry, TSL, DataUtils } = await import('${esmProbePath}');
        const readTargetPixel = async (instance, target, x = 0) => {
          const data = await instance.renderer.readRenderTargetPixelsAsync(target, x, 0, 1, 1);
          return Array.from(data.slice(0, 4), channel => Math.round(DataUtils.fromHalfFloat(channel) * 255));
        };
        const readPixel = (instance, slot) => readTargetPixel(instance, instance.o[slot].history.read);
        const probeOutputFrames = async (instance) => {
          const { o, synth } = instance;
          const readFrame = async () => {
            const pixels = [];
            for (const slot of [0, 1, 2, 3]) pixels.push(await readPixel(instance, slot));
            return pixels;
          };
          synth.solid(1, 0, 0, 1).out(o[0]);
          synth.solid(0, 0, 1, 1).out(o[2]);
          synth.solid(0, 1, 0, 1).out(o[3]);
          instance.tick(16);
          synth.src(o[2]).out(o[0]);
          synth.src(o[0]).out(o[1]);
          synth.solid(1, 0, 0, 1).out(o[2]);
          synth.src(o[3]).invert().out(o[3]);
          instance.tick(16);
          const first = await readFrame();
          instance.tick(16);
          const second = await readFrame();

          const o0Read = o[0].history.read;
          const chain = synth.solid(0, 1, 0, 1);
          const returned = chain.out(o[1]);
          const texture = returned.tex();
          const implicit = {
            texture: texture?.isTexture === true,
            returnedChain: returned === chain,
            retainedO0: o[0].history.read === o0Read && o[0].passes.length > 0,
            stoppedO1: o[1].passes.length === 0,
            pixel: await readPixel(instance, 1),
          };
          synth.solid(1, 0, 0, 1).out(o[0]);
          instance.tick(16);
          instance.tick(16);
          const { width, height } = o[0].history.read;
          synth.solid(0, 0, 1, 1).viewport(0, 0, Math.floor(width / 2), height).out(o[0]);
          instance.tick(16);
          const partial = [
            await readPixel(instance, 0),
            await readTargetPixel(instance, o[0].history.read, Math.floor(width * 3 / 4)),
          ];
          const target = o[0].createFbo({ width: 4, height: 4 });
          let disposals = 0;
          target.addEventListener("dispose", () => { disposals++; });
          const retainedRead = o[0].history.read;
          let borrowed;
          try {
            synth.solid(0, 1, 0, 1).out(o[0], { renderTarget: target });
            instance.tick(16);
            o[0].stop();
            borrowed = {
              retainedRead: retainedRead === o[0].history.read,
              pixel: await readTargetPixel(instance, target),
              disposals,
            };
          } finally {
            target.dispose();
          }
          return { rendering: instance.rendering, first, second, implicit, partial, borrowed };
        };
        const esm = await PackageEntry.create({ autoLoop: false, detectAudio: false, enableStreamCapture: false, forceWebGL });
        try {
          inspect(esm);
          esm.synth.setFunction({
            name: 'packageColor', type: 'color', inputs: [],
            node: (color) => TSL.Fn(() => {
              const result = TSL.vec4(color).toVar();
              TSL.If(result.r.greaterThan(0.5), () => result.g.assign(1));
              return result;
            })(),
          });
          esm.synth.solid3(esm.synth.vec3(1, 0, 0)).packageColor().out(esm.o[0]);
          esm.tick(16);
          if (backend) {
            window.__smoke.packageControlFlow = await readPixel(esm, 0);
            window.__smoke.packageOutputFrames = await probeOutputFrames(esm);
            window.__smoke.embedOutputFrames = await probeOutputFrames(hydra);
            for (const output of hydra.o) output.stop();
          } else {
            const pixel = document.createElement('canvas').getContext('2d');
            pixel.drawImage(esm.canvas, 0, 0);
            window.__smoke.packageControlFlow = Array.from(pixel.getImageData(0, 0, 1, 1).data);
          }
        } finally { esm.dispose(); esm.canvas.remove(); }
        window.__smoke.retiredApiAbsent = true;
        let onFrameCalls = 0;
        let onFrameDt = null;
        let onFrameTime = null;
        H.onFrame((dt, time) => {
          onFrameCalls += 1;
          onFrameDt = dt;
          onFrameTime = time;
        });
        hydra.tick(16);
        hydra.tick(16);
        window.__smoke.onFrameHookWorks =
          onFrameCalls >= 2 && onFrameDt === 16 && typeof onFrameTime === 'number';

        if (typeof H.liveGlobals === 'function') {
          const enabledState = H.liveGlobals(true);
          const hasOscGlobalWhileEnabled = typeof window.osc === 'function';
          const hasLoadScriptGlobalWhileEnabled = typeof window.loadScript === 'function';
          const disabledState = H.liveGlobals(false);
          const hasOscGlobalAfterDisable = typeof window.osc === 'function';
          const hasLoadScriptGlobalAfterDisable = typeof window.loadScript === 'function';
          window.__smoke.liveGlobalsToggleWorks =
            enabledState === true &&
            disabledState === false &&
            hasOscGlobalWhileEnabled &&
            hasLoadScriptGlobalWhileEnabled &&
            !hasOscGlobalAfterDisable &&
            !hasLoadScriptGlobalAfterDisable;
        } else {
          window.__smoke.liveGlobalsToggleWorks = false;
        }

        const rotateProbe = H.osc(4, 0.1, 0.8);
        window.__smoke.renderAliasChainWorks = typeof rotateProbe.render === 'function';
        window.__smoke.clearAliasChainWorks = typeof rotateProbe.clear === 'function';
        if (window.__smoke.clearAliasChainWorks) {
          rotateProbe.clear(0.95);
        }
        if (window.__smoke.renderAliasChainWorks) {
          rotateProbe.render(hydra.o[3]);
        }
        window.__smoke.rotateDegAvailable = typeof rotateProbe.rotateDeg === 'function';
        window.__smoke.rotateRadAvailable = typeof rotateProbe.rotateRad === 'function';
        if (window.__smoke.rotateDegAvailable && window.__smoke.rotateRadAvailable) {
          const degTex = H.osc(4, 0.1, 0.8).rotateDeg(45).tex();
          const radTex = H.osc(4, 0.1, 0.8).rotateRad(Math.PI / 4).tex();
          window.__smoke.rotateUnitHelpersCompile = !!(degTex && radTex);
        } else {
          window.__smoke.rotateUnitHelpersCompile = false;
        }
        const deprecationWarnings = [];
        const originalConsoleWarnForDeprecations = console.warn;
        console.warn = (...args) => {
          deprecationWarnings.push(args.map((value) => String(value)).join(" "));
          originalConsoleWarnForDeprecations.apply(console, args);
        };
        H.osc(3, 0.05, 0.7).rotate(15).tex();
        console.warn = originalConsoleWarnForDeprecations;
        window.__smoke.rotateDeprecationWarned = deprecationWarnings.some((message) =>
          message.includes("rotate(...) uses degrees"),
        );
        H.onError = (error, context) => {
          window.__smoke.onErrorCaptured = true
          window.__smoke.onErrorContext = context && context.context
          window.__smoke.onErrorMessage = error && error.message ? error.message : String(error)
        }
        H.update = () => {
          throw new Error('__smoke_update_error__')
        }
        hydra.tick(16)
        H.update = () => {}
        window.__smoke.hasGlobalOsc = typeof window.osc === 'function'
        window.__smoke.hasLoadScript = typeof window.loadScript === 'function'
        window.__smoke.hasGetCode = typeof window.getCode === 'function'
        window.__smoke.hasGridGeometry = typeof window.GridGeometry === 'function'
        window.__smoke.hasProcessFunction = typeof window.processFunction === 'function'
        window.__smoke.hasMathMap = typeof Math.map === 'function'
        window.__smoke.canvasCount = document.querySelectorAll('canvas').length

        const reusedCanvas = hydra.canvas
        let firstRuntimeClickCount = 0
        let firstRuntimeKeydownCount = 0
        hydra.synth.click = () => {
          firstRuntimeClickCount += 1
        }
        hydra.synth.keydown = () => {
          firstRuntimeKeydownCount += 1
        }
        reusedCanvas.dispatchEvent(new MouseEvent('click', { bubbles: true }))
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))
        hydra.dispose()
        window.__smoke.hasLoadScriptAfterDispose = typeof window.loadScript === 'function'
        window.__smoke.hasGetCodeAfterDispose = typeof window.getCode === 'function'
        window.__smoke.hasGridGeometryAfterDispose = typeof window.GridGeometry === 'function'
        window.__smoke.hasMathMapAfterDispose = typeof Math.map === 'function'

        const reboundRuntime = await Triode.create({
          canvas: reusedCanvas,
          detectAudio: false,
          makeGlobal: false,
          autoLoop: false,
        })
        let reboundRuntimeClickCount = 0
        let reboundRuntimeKeydownCount = 0
        reboundRuntime.synth.click = () => {
          reboundRuntimeClickCount += 1
        }
        reboundRuntime.synth.keydown = () => {
          reboundRuntimeKeydownCount += 1
        }
        reusedCanvas.dispatchEvent(new MouseEvent('click', { bubbles: true }))
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', bubbles: true }))
        window.__smoke.canvasInputReboundToActiveRuntime =
          firstRuntimeClickCount === 1 && reboundRuntimeClickCount === 1
        window.__smoke.keyboardInputReboundToActiveRuntime =
          firstRuntimeKeydownCount === 1 && reboundRuntimeKeydownCount === 1
        reboundRuntime.dispose()
        const legacyWarnings = []
        const originalConsoleWarnForLegacy = console.warn
        console.warn = (...args) => {
          legacyWarnings.push(args.map((value) => String(value)).join(" "))
          originalConsoleWarnForLegacy.apply(console, args)
        }
        const legacyCanvas = document.createElement('canvas')
        legacyCanvas.width = 320
        legacyCanvas.height = 240
        const legacyRuntime = await Triode.create({
          canvas: legacyCanvas,
          detectAudio: false,
          autoLoop: false,
          legacy: true,
        })
        const HL = legacyRuntime.synth
        HL.osc(3, 0.05, 0.7).rotate(15).tex()
        window.__smoke.legacyModeDefaultsApplied =
          legacyRuntime.makeGlobal === true &&
          legacyRuntime.liveMode === 'restart' &&
          HL.legacy === true
        window.__smoke.legacyModeSuppressesDeprecationWarnings =
          !legacyWarnings.some(
            (message) =>
              message.includes('rotate(...) uses degrees') ||
              message.includes('_mesh(...) is internal'),
          )
        legacyRuntime.dispose()
        console.warn = originalConsoleWarnForLegacy
        window.__smoke.ready = true
      } catch (error) {
        window.__smoke.error = error && error.stack ? error.stack : String(error)
      }
    </script>
  </body>
</html>
`;

const resolvePath = (requestPath) => {
  const cleanPath = requestPath.split("?")[0];
  const relativePath = decodeURIComponent(cleanPath).replace(/^\/+/, "");
  const filePath = path.resolve(rootDir, relativePath);
  if (!filePath.startsWith(rootDir)) {
    return null;
  }
  return filePath;
};

const server = createServer(async (req, res) => {
  try {
    const urlPath = req.url || "/";
    if (urlPath === "/favicon.ico") {
      res.writeHead(204).end();
      return;
    }
    if (urlPath.split("?")[0] === smokePath) {
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      });
      res.end(smokeHtml);
      return;
    }

    if (urlPath === esmProbePath) {
      res.writeHead(200, {
        "content-type": contentTypes[".js"],
        "cache-control": "no-store",
      });
      res.end(output[0].code);
      return;
    }

    const filePath = resolvePath(urlPath);
    if (!filePath) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }

    const data = await readFile(filePath);
    const ext = path.extname(filePath);
    res.writeHead(200, {
      "content-type": contentTypes[ext] || "application/octet-stream",
      "cache-control": "no-store",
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

const port = await listen();
const url = `http://127.0.0.1:${port}${smokePath}`;

const headedFirefox = browserName === "firefox" && process.platform === "linux" && Boolean(process.env.DISPLAY);
const browser = await launchers[browserName].launch({
  headless: !headedFirefox,
  ...(headedFirefox ? {
    firefoxUserPrefs: { "dom.webgpu.enabled": false, "webgl.force-enabled": true },
  } : {}),
});
const page = await browser.newPage();
const errors = [];

page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
page.on("console", (msg) => {
  if (msg.type() === "error") {
    errors.push(`console error: ${msg.text()}`);
  }
});

const collectLoadDiagnostics = async () => {
  try {
    return await page.evaluate(() => ({
      readyState: document.readyState,
      triodeType: typeof window.Triode,
      smokeReady:
        window.__smoke && typeof window.__smoke.ready === "boolean"
          ? window.__smoke.ready
          : null,
      smokeError:
        window.__smoke && typeof window.__smoke.error === "string"
          ? window.__smoke.error
          : null,
      canvasCount: document.querySelectorAll("canvas").length,
    }));
  } catch (error) {
    return {
      diagnosticsError: error instanceof Error ? error.message : String(error),
    };
  }
};

try {
  await page.goto(url, { waitUntil: "load", timeout: PAGE_LOAD_TIMEOUT_MS });
  await page.waitForFunction(
    () => window.__smoke && (window.__smoke.ready || !!window.__smoke.error),
    { timeout: READY_TIMEOUT_MS, polling: 100 },
  );

  const diagnostics = await page.evaluate(() => window.__smoke);
  const fallbackToLoadOnlyAssertions =
    shouldAllowFirefoxWebGLFallback &&
    diagnostics.error &&
    (isKnownWebGLFailure(diagnostics.error) || hasKnownWebGLFailures(errors));

  if (fallbackToLoadOnlyAssertions) {
    console.warn(
      "Firefox WebGL is unavailable in this CI environment; using non-global load-only smoke assertions.",
    );
    const loadDiagnostics = await collectLoadDiagnostics();
    assert.equal(
      loadDiagnostics.triodeType,
      "function",
      "Expected triode bundle to define window.Triode in Firefox CI fallback mode",
    );

    const nonWebGLErrors = errors.filter(
      (errorMessage) => !isKnownWebGLFailure(errorMessage),
    );
    if (diagnostics.error && !isKnownWebGLFailure(diagnostics.error)) {
      nonWebGLErrors.push(`smoke error: ${diagnostics.error}`);
    }
    assert.deepEqual(
      nonWebGLErrors,
      [],
      `Unexpected non-WebGL runtime errors:\n${nonWebGLErrors.join("\n")}`,
    );
  } else {
    assert.equal(
      diagnostics.error,
      null,
      `Non-global 3D smoke failed:\n${diagnostics.error}`,
    );
    assert.equal(
      diagnostics.ready,
      true,
      "Smoke flag did not reach ready=true",
    );
    assert.ok(
      diagnostics.canvasCount > 0,
      `Expected canvasCount > 0, got ${diagnostics.canvasCount}`,
    );
    assert.equal(
      diagnostics.defaultMakeGlobalDisabled,
      true,
      "Expected constructor default to set makeGlobal:false",
    );
    assert.equal(
      diagnostics.hasGlobalOsc,
      false,
      "Expected makeGlobal:false to avoid installing window.osc",
    );
    assert.equal(
      diagnostics.hasLoadScript,
      false,
      "Expected makeGlobal:false to avoid installing window.loadScript",
    );
    assert.equal(
      diagnostics.hasGetCode,
      false,
      "Expected makeGlobal:false to avoid installing window.getCode",
    );
    assert.equal(
      diagnostics.hasGridGeometry,
      false,
      "Expected makeGlobal:false to avoid installing window.GridGeometry",
    );
    assert.equal(
      diagnostics.hasProcessFunction,
      false,
      "Expected non-global runtime to avoid leaking window.processFunction",
    );
    assert.equal(
      diagnostics.hasMathMap,
      false,
      "Expected makeGlobal:false to avoid mutating Math helpers",
    );
    assert.equal(
      diagnostics.hasLoadScriptAfterDispose,
      false,
      "Expected no window.loadScript after non-global dispose",
    );
    assert.equal(
      diagnostics.hasGetCodeAfterDispose,
      false,
      "Expected no window.getCode after non-global dispose",
    );
    assert.equal(
      diagnostics.hasGridGeometryAfterDispose,
      false,
      "Expected no window.GridGeometry after non-global dispose",
    );
    assert.equal(
      diagnostics.hasMathMapAfterDispose,
      false,
      "Expected no Math helper leakage after non-global dispose",
    );
    assert.equal(
      diagnostics.friendlyAliasTexMatches,
      true,
      "Expected H.tex alias to reference H.tx module",
    );
    assert.equal(
      diagnostics.friendlyAliasRandomMatches,
      true,
      "Expected H.random alias to reference H.rnd module",
    );
    assert.equal(
      diagnostics.friendlyAliasNoiseUtilMatches,
      true,
      "Expected H.noiseUtil alias to reference H.nse module",
    );
    assert.equal(
      diagnostics.noiseTransformPreserved,
      true,
      "Expected H.noise transform generator to remain available alongside module aliases",
    );
    assert.equal(diagnostics.retiredApiAbsent, true);
    assert.deepEqual(diagnostics.packageControlFlow, [255, 255, 0, 255]);
    if (expectedBackend) {
      const red = [255, 0, 0, 255];
      const green = [0, 255, 0, 255];
      const blue = [0, 0, 255, 255];
      const magenta = [255, 0, 255, 255];
      for (const [surface, result] of Object.entries({
        package: diagnostics.packageOutputFrames, embed: diagnostics.embedOutputFrames,
      })) {
        assert.equal(result.rendering?.backend, expectedBackend, `${surface}: ${JSON.stringify(result.rendering)}`);
        if (expectedBackend === "webgpu") assert.equal(result.rendering.adapter.isFallbackAdapter, false);
        assert.deepEqual(result.first, [blue, blue, red, magenta], `${surface}: later, earlier, and self reads`);
        assert.deepEqual(result.second, [red, red, red, green], `${surface}: history advances in the next frame`);
        assert.deepEqual(result.implicit, {
          texture: true, returnedChain: true, retainedO0: true, stoppedO1: true, pixel: green,
        }, `${surface}: .out(o1).tex() renders and stops only the remembered destination`);
        assert.deepEqual(result.partial, [blue, red], `${surface}: a partial pass keeps the retained write pixels`);
        assert.deepEqual(result.borrowed, { retainedRead: true, pixel: green, disposals: 0 },
          `${surface}: a borrowed target draws offscreen without swapping history or transferring ownership`);
        console.log(JSON.stringify({ surface, browser: browser.version(), ...result }));
      }
    }
    assert.equal(
      diagnostics.onFrameHookWorks,
      true,
      "Expected H.onFrame(fn) to bind update callback with dt/time parameters",
    );
    assert.equal(
      diagnostics.liveGlobalsToggleWorks,
      true,
      "Expected H.liveGlobals(enable) to install and remove globals at runtime",
    );
    assert.equal(
      diagnostics.renderAliasChainWorks,
      true,
      "Expected transform chains to expose render() alias for out()",
    );
    assert.equal(
      diagnostics.clearAliasChainWorks,
      true,
      "Expected transform chains to expose clear() alias for autoClear()",
    );
    assert.equal(
      diagnostics.rotateDegAvailable,
      true,
      "Expected transform chains to expose rotateDeg helper",
    );
    assert.equal(
      diagnostics.rotateRadAvailable,
      true,
      "Expected transform chains to expose rotateRad helper",
    );
    assert.equal(
      diagnostics.rotateUnitHelpersCompile,
      true,
      "Expected rotateDeg/rotateRad helpers to compile to textures without errors",
    );
    assert.equal(
      diagnostics.rotateDeprecationWarned,
      true,
      "Expected rotate(...) usage to emit deprecation warning toward rotateDeg/rotateRad",
    );
    assert.equal(
      diagnostics.onErrorCaptured,
      true,
      "Expected synth.onError hook to capture runtime update errors",
    );
    assert.equal(
      diagnostics.onErrorContext,
      "update",
      `Expected onError context "update", got ${diagnostics.onErrorContext}`,
    );
    assert.equal(
      diagnostics.onErrorMessage,
      "__smoke_update_error__",
      `Expected onError to receive update error message, got ${diagnostics.onErrorMessage}`,
    );
    assert.equal(
      diagnostics.canvasInputReboundToActiveRuntime,
      true,
      "Expected canvas input events to route to the active runtime after restart",
    );
    assert.equal(
      diagnostics.keyboardInputReboundToActiveRuntime,
      true,
      "Expected keyboard input events to route to the active runtime after restart",
    );
    assert.equal(
      diagnostics.legacyModeDefaultsApplied,
      true,
      "Expected legacy:true to restore compatibility defaults (makeGlobal/liveMode) and expose synth.legacy",
    );
    assert.equal(
      diagnostics.legacyModeSuppressesDeprecationWarnings,
      true,
      "Expected legacy:true runtime to suppress rotate/internal-method deprecation warnings",
    );
    assert.deepEqual(
      errors,
      [],
      `Unexpected runtime errors:\n${errors.join("\n")}`,
    );
  }
} finally {
  await browser.close();
  await closeServer();
}

console.log(`${browserName} non-global 2D smoke test passed`);

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, firefox } from "playwright";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..", "..");
const browserArg = process.argv.find((arg) => arg.startsWith("--browser="));
const browserName = browserArg
  ? browserArg.replace("--browser=", "").toLowerCase()
  : "chromium";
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
const smokePath = "/__multi_instance_smoke__.html";

const launchers = {
  chromium,
  firefox,
};

const isKnownWebGLFailure = (message) =>
  FIREFOX_WEBGL_FAILURE_PATTERNS.some((pattern) => pattern.test(message));

const hasKnownWebGLFailures = (errorMessages) =>
  errorMessages.some(isKnownWebGLFailure);

const shouldAllowFirefoxWebGLFallback =
  browserName === "firefox" && process.env.CI === "true";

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

const smokeHtml = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>multi-instance smoke</title>
    <style>
      html, body { margin: 0; width: 100%; height: 100%; background: #000; }
      #root { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; height: 100%; }
      canvas { width: 100%; height: 100%; min-height: 320px; }
    </style>
  </head>
  <body>
    <div id="root"></div>
    <script src="/dist/triode.js"></script>
    <script>
      window.__smoke = {
        ready: false,
        error: null,
        guiFallbackUsed: null,
        datGuiLoadOrder: [],
        globalOwnershipOrders: []
      };
      (async () => {
        const root = document.getElementById('root');
        const canvasA = document.createElement('canvas');
        const canvasB = document.createElement('canvas');
        root.appendChild(canvasA);
        root.appendChild(canvasB);

        const hydraA = await Triode.create({ detectAudio: false, makeGlobal: false, autoLoop: false, canvas: canvasA });
        const hydraB = await Triode.create({ detectAudio: false, makeGlobal: false, autoLoop: false, canvas: canvasB });
        const A = hydraA.synth;
        const B = hydraB.synth;

        const originalAppendChild = document.head.appendChild.bind(document.head);
        window.dat = undefined;
        window.loadScript = undefined;
        document.head.appendChild = (node) => {
          if (
            node &&
            node.tagName === 'SCRIPT' &&
            typeof node.src === 'string' &&
            node.src.includes('dat.gui')
          ) {
            window.__smoke.datGuiLoadOrder.push(node.src);
            if (typeof node.onerror === 'function') node.onerror(new Error('mock dat.gui load error'));
            return node;
          }
          return originalAppendChild(node);
        };
        await A.gui.init();
        if (!window.dat || !window.dat.__hydraFallback || !window.dat.__hydraPatched) {
          throw new Error('GUI init did not install patched fallback dat gui');
        }
        window.__smoke.guiFallbackUsed = true;
        document.head.appendChild = originalAppendChild;

        A.solid(1, 0, 0).out(A.o0);
        B.solid(0, 0, 1).out(B.o0);
        A.render(A.o0);
        B.render(B.o0);
        const sample = (runtime) => {
          const sampleCanvas = document.createElement('canvas');
          sampleCanvas.width = sampleCanvas.height = 1;
          const context = sampleCanvas.getContext('2d');
          context.drawImage(runtime.canvas, 16, 16, 1, 1, 0, 0, 1, 1);
          return context.getImageData(0, 0, 1, 1).data.join(',');
        };
        hydraA.tick(16);
        hydraB.tick(16);
        if (sample(hydraA) !== '255,0,0,255' || sample(hydraB) !== '0,0,255,255') {
          throw new Error('2D output crossed instance boundaries');
        }
        hydraA.dispose();
        B.solid(0, 1, 0).out(B.o0);
        hydraB.tick(16);
        if (sample(hydraB) !== '0,255,0,255') {
          throw new Error('Second renderer did not draw after first renderer disposal');
        }

        const originalLoadScript = window.loadScript;
        const originalGetCode = window.getCode;
        const originalGridGeometry = window.GridGeometry;
        const originalMathMap = Math.map;
        const hostUpdate = () => { throw new Error('Host hook ran as a Triode update'); };
        window.speed = 7;
        window.update = hostUpdate;

        const globalHelpersPresent = () =>
          typeof window.loadScript === 'function' &&
          typeof window.getCode === 'function' &&
          window.GridGeometry === originalGridGeometry &&
          typeof Math.map === 'function';
        const globalHelpersRestored = () =>
          window.loadScript === originalLoadScript &&
          window.getCode === originalGetCode &&
          window.GridGeometry === originalGridGeometry &&
          Math.map === originalMathMap;

        const createGlobalRuntime = async () => {
          const canvas = root.appendChild(document.createElement('canvas'));
          return Triode.create({
            detectAudio: false, makeGlobal: true, autoLoop: false, canvas,
            width: 32, height: 32, numOutputs: 1, numSources: 0,
          });
        };
        for (const order of ['covered-first', 'active-first']) {
          const calls = [];
          const updateA = () => calls.push('A');
          const updateB = () => calls.push('B');
          const latestB = () => calls.push('latest B');
          const globalA = await createGlobalRuntime();
          window.speed = 2;
          window.update = updateA;
          const globalB = await createGlobalRuntime();
          window.speed = 3;
          window.update = updateB;

          if (!globalHelpersPresent()) {
            throw new Error(order + ': global helpers did not install');
          }

          globalA.tick(1000);
          globalB.tick(1000);
          if (globalA.synth.time !== 2 || globalB.synth.time !== 3 || calls.join(',') !== 'A,B') {
            throw new Error(order + ': global speed or update crossed runtime boundaries');
          }

          window.speed = 5;
          window.update = latestB;
          const [first, remaining, speed, update, time, trace] = order === 'covered-first'
            ? [globalA, globalB, 5, latestB, 8, 'A,B,latest B']
            : [globalB, globalA, 2, updateA, 4, 'A,B,A'];
          first.dispose();
          if (window.speed !== speed || window.update !== update) {
            throw new Error(order + ': first disposal changed the surviving global speed or update');
          }
          if (!globalHelpersPresent()) {
            throw new Error(order + ': global helpers disappeared while an owner remained');
          }

          remaining.tick(1000);
          if (remaining.synth.time !== time || calls.join(',') !== trace) {
            throw new Error(order + ': survivor tick used the wrong speed or update');
          }
          remaining.dispose();
          if (window.speed !== 7 || window.update !== hostUpdate) {
            throw new Error(order + ': final disposal did not restore host speed and update');
          }
          if (!globalHelpersRestored()) {
            throw new Error(order + ': final disposal did not restore host helpers');
          }
          window.__smoke.globalOwnershipOrders.push(order);
          globalA.canvas.remove();
          globalB.canvas.remove();
        }

        window.__smoke.ready = true;
        window.__smoke.disposedState = hydraA._disposed === true && hydraB._disposed === false;
        window.__smoke.hasGlobalOsc = typeof window.osc === 'function';
        window.__smoke.canvasCount = document.querySelectorAll('canvas').length;

        hydraB.dispose();
      })().catch((error) => {
        window.__smoke.error = error && error.stack ? error.stack : String(error);
      });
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
      "Firefox WebGL is unavailable in this CI environment; using multi-instance load-only smoke assertions.",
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
      `Multi-instance smoke failed:\n${diagnostics.error}`,
    );
    assert.equal(
      diagnostics.ready,
      true,
      "Smoke flag did not reach ready=true",
    );
    assert.equal(
      diagnostics.disposedState,
      true,
      "Expected dispose() state transitions to be correct",
    );
    assert.equal(
      diagnostics.hasGlobalOsc,
      false,
      "Expected non-global mode to avoid window.osc",
    );
    assert.deepEqual(diagnostics.globalOwnershipOrders, ["covered-first", "active-first"]);
    assert.equal(
      diagnostics.guiFallbackUsed,
      true,
      "Expected gui.init() to succeed with fallback when dat.gui script cannot load",
    );
    assert.ok(
      Array.isArray(diagnostics.datGuiLoadOrder) &&
        diagnostics.datGuiLoadOrder.length > 0 &&
        /\/vendor\/dat\.gui\.min\.js/.test(diagnostics.datGuiLoadOrder[0]),
      `Expected local-first dat.gui load attempt, got ${JSON.stringify(diagnostics.datGuiLoadOrder)}`,
    );
    assert.ok(
      diagnostics.canvasCount >= 2,
      `Expected at least 2 canvases, got ${diagnostics.canvasCount}`,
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

console.log(`${browserName} multi-instance smoke test passed`);

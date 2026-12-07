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
];

const launchers = {
  chromium,
  firefox,
};

if (!launchers[browserName]) {
  throw new Error(
    `Unsupported browser "${browserName}". Use one of: ${Object.keys(launchers).join(", ")}`,
  );
}

const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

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
    const filePath = resolvePath(
      urlPath === "/" ? "/examples/quickstart.html" : urlPath,
    );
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
  } catch (error) {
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
const url = `http://127.0.0.1:${port}/examples/quickstart.html`;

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

const collectDiagnostics = async () => {
  try {
    return await page.evaluate(() => ({
      readyState: document.readyState,
      triodeType: typeof window.Triode,
      oscType: typeof window.osc,
      canvasCount: document.querySelectorAll("canvas").length,
    }));
  } catch (error) {
    return {
      diagnosticsError: error instanceof Error ? error.message : String(error),
    };
  }
};

const isKnownWebGLFailure = (message) =>
  FIREFOX_WEBGL_FAILURE_PATTERNS.some((pattern) => pattern.test(message));

const hasKnownWebGLFailures = (errorMessages) =>
  errorMessages.some(isKnownWebGLFailure);
const shouldAllowFirefoxWebGLFallback =
  browserName === "firefox" && process.env.CI === "true";

const waitForGlobalFunction = async (name) => {
  try {
    await page.waitForFunction(
      (globalName) => typeof window[globalName] === "function",
      name,
      { timeout: READY_TIMEOUT_MS, polling: 100 },
    );
  } catch (error) {
    const diagnostics = await collectDiagnostics();
    const errorDetails = errors.length ? errors.join("\n") : "none";
    const diagnosticDetails = JSON.stringify(diagnostics);
    throw new Error(
      `Timed out waiting for window.${name} in ${browserName}. diagnostics=${diagnosticDetails}. runtimeErrors=\n${errorDetails}`,
      { cause: error },
    );
  }
};

async function sampleCanvas(widthFractions) {
  const png = await page.locator("canvas").screenshot();
  return page.evaluate(async ({ base64, widthFractions }) => {
    const image = new window.Image();
    image.src = "data:image/png;base64," + base64;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    return widthFractions.map((x) => Array.from(
      context.getImageData(Math.floor(x * image.width), Math.floor(image.height / 2), 1, 1).data.slice(0, 3),
    ));
  }, { base64: png.toString("base64"), widthFractions });
}

async function expectFeedbackColor(matches, label) {
  const deadline = Date.now() + 5000;
  let pixel;
  do {
    [pixel] = await sampleCanvas([0.5]);
    if (matches(pixel)) return pixel;
  } while (Date.now() < deadline);
  assert.fail(`${label}: unexpected pixel ${pixel}`);
}

async function checkExamplePixels() {
  const stripes = await sampleCanvas([0.1, 0.2, 0.4, 0.65, 0.85]);
  assert.ok(new Set(stripes.map(String)).size > 1, "Quickstart should draw varied stripes");

  await page.goto(new URL("output-feedback.html", url).href);
  const advance = page.getByRole("button", { name: "Advance frame" });
  const green = ([r, g, b]) => r < 20 && g > 230 && b < 20;
  const magenta = ([r, g, b]) => r > 230 && g < 20 && b > 230;
  const initial = await expectFeedbackColor(green, "Seeded o0 displayed via o1");
  await advance.click();
  const first = await expectFeedbackColor(magenta, "First feedback frame");
  await advance.click();
  const second = await expectFeedbackColor(green, "Second feedback frame");
  console.log(`${browserName} example pixels: stripes ${JSON.stringify(stripes)}, feedback ${JSON.stringify([initial, first, second])}`);
}

try {
  await page.goto(url, { waitUntil: "load", timeout: PAGE_LOAD_TIMEOUT_MS });
  await waitForGlobalFunction("Triode");
  let fallbackToLoadOnlyAssertions = false;

  try {
    await waitForGlobalFunction("osc");
  } catch (error) {
    if (shouldAllowFirefoxWebGLFallback && hasKnownWebGLFailures(errors)) {
      fallbackToLoadOnlyAssertions = true;
      console.warn(
        "Firefox WebGL is unavailable in this CI environment; using load-only smoke assertions.",
      );
    } else {
      throw error;
    }
  }

  if (!fallbackToLoadOnlyAssertions) {
    await page.waitForSelector("canvas", { timeout: READY_TIMEOUT_MS });

    const canvas = await page.evaluate(() => {
      const el = document.querySelector("canvas");
      if (!el) {
        return null;
      }
      return {
        width: el.width,
        height: el.height,
      };
    });

    assert.ok(canvas, "Expected quickstart to create a canvas");
    assert.ok(
      canvas.width > 0,
      `Expected canvas width > 0, got ${canvas.width}`,
    );
    assert.ok(
      canvas.height > 0,
      `Expected canvas height > 0, got ${canvas.height}`,
    );
    await checkExamplePixels();
    assert.deepEqual(
      errors,
      [],
      `Unexpected browser runtime errors:\n${errors.join("\n")}`,
    );
  } else {
    const diagnostics = await collectDiagnostics();
    assert.equal(
      diagnostics.triodeType,
      "function",
      "Expected triode bundle to define window.Triode in Firefox CI fallback mode",
    );

    const nonWebGLErrors = errors.filter(
      (errorMessage) => !isKnownWebGLFailure(errorMessage),
    );
    assert.deepEqual(
      nonWebGLErrors,
      [],
      `Unexpected non-WebGL runtime errors:\n${nonWebGLErrors.join("\n")}`,
    );
  }
} finally {
  await browser.close();
  await closeServer();
}

console.log(`${browserName} browser smoke test passed`);

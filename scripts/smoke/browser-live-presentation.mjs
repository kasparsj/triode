import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { chromium, firefox } from "playwright";
import { editorExamples } from "../../site/playground-r3f/example-ports.js";

const locationArg = process.argv.slice(2).find((arg) => !arg.startsWith("--"));
if (!locationArg)
  throw new Error(
    "Provide the URL of a served site build, including the project or version root.",
  );
const root = new URL(locationArg.replace(/\/?$/, "/"));
const browserType = process.argv.includes("--firefox") ? firefox : chromium;
const screenshotDir = process.env.TRIODE_PRESENTATION_SCREENSHOTS;
const preset = editorExamples.find(({ id }) => id === "textured-box-jsx");
const source = preset.code.trimStart();
const shortcut = process.platform === "darwin" ? "Meta" : "Control";

if (screenshotDir) await fs.mkdir(screenshotDir, { recursive: true });

async function screenshot(page, name) {
  const file =
    screenshotDir &&
    path.join(screenshotDir, `${browserType.name()}-${name}.png`);
  return page.screenshot({ path: file });
}

function installCanvasProbe() {
  const getContext = window.HTMLCanvasElement.prototype.getContext;
  const contexts = new Set();
  window.HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
    const result = getContext.call(this, kind, ...args);
    if (result && (kind.startsWith("webgl") || kind === "webgpu"))
      contexts.add(result);
    return result;
  };
  window.presentationProbe = { contextCount: () => contexts.size };
  window.observeTriodePlayground = (runtime, host) => {
    Object.assign(window.presentationProbe, { runtime, host });
  };
}

async function rememberCanvas(page, selector) {
  await page.locator(selector).evaluate((canvas) => {
    const probe = window.presentationProbe;
    probe.before = {
      canvas,
      count: probe.contextCount(),
      runtime: probe.runtime,
      host: probe.host,
    };
  });
}

async function assertSameCanvas(page, selector) {
  const continuity = await page.locator(selector).evaluate((canvas) => {
    const { before, contextCount, runtime, host } = window.presentationProbe;
    return (
      canvas === before.canvas &&
      contextCount() === before.count &&
      runtime === before.runtime &&
      host === before.host &&
      before.count > 0
    );
  });
  assert.ok(
    continuity,
    `${selector} kept the same canvas and rendering context`,
  );
}

async function sampleScreenshot(page, buffer, points) {
  return page.evaluate(
    async ({ base64, points }) => {
      const image = new window.Image();
      image.src = "data:image/png;base64," + base64;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d");
      context.drawImage(image, 0, 0);
      return points.map(([x, y]) => [
        ...context.getImageData(
          Math.round(x * image.width),
          Math.round(y * image.height),
          1,
          1,
        ).data,
      ]);
    },
    { base64: buffer.toString("base64"), points },
  );
}

async function waitForPixels(page, points, matches, description) {
  const deadline = Date.now() + 8000;
  let samples;
  do {
    samples = await sampleScreenshot(page, await page.screenshot(), points);
    if (matches(samples)) return;
  } while (Date.now() < deadline);
  assert.fail(`${description}: ${JSON.stringify(samples)}`);
}

async function waitForCommit(page, previous = "") {
  await page.waitForFunction((previous) => {
    const status = document.querySelector("#status");
    return (
      status?.textContent !== previous &&
      status?.textContent.startsWith("Scene committed")
    );
  }, previous);
}

async function assertExited(page) {
  await page.waitForFunction(
    () =>
      !document.fullscreenElement &&
      !document.querySelector("[data-presentation]") &&
      document.activeElement.matches("[data-enter-presentation]"),
  );
}

async function assertNative(page, selector) {
  await page.waitForFunction(
    (selector) =>
      document.fullscreenElement?.matches(selector) &&
      document.fullscreenElement.dataset.presentation === "native",
    selector,
    { timeout: 8000 },
  );
}

async function checkNativeEditing(page) {
  const editor = page.locator("#code-editor");
  const highlight = page.locator(".editor-highlight");
  const incomplete =
    '// Clipboard\nconst node = <mesh ordinary-attr={4} label="α"\n' +
    "\t// " +
    "a wrapped line with color ".repeat(24) +
    "\n" +
    "// <img src=x onerror=alert(1)>\n".repeat(48);
  await editor.fill(incomplete);
  assert.equal(await highlight.textContent(), incomplete);
  assert.equal(await highlight.getAttribute("aria-hidden"), "true");
  assert.equal(await highlight.evaluate((element) => element.inert), true);
  assert.equal(await highlight.locator("img").count(), 0);
  for (const token of [
    "comment",
    "keyword",
    "tag",
    "attribute",
    "number",
    "string",
  ]) {
    assert.ok(await highlight.locator(`.code-${token}`).count(), token);
  }
  await editor.evaluate((element) => {
    element.scrollTop = 500;
  });
  await page.waitForFunction(() => {
    const editor = document.querySelector("#code-editor");
    const highlight = document.querySelector(".editor-highlight");
    return (
      editor.scrollTop > 100 &&
      Math.abs(editor.scrollTop - highlight.scrollTop) <= 1
    );
  });
  const geometry = await editor.evaluate((element) => {
    const mirror = element.previousElementSibling;
    return [
      element.clientWidth - mirror.clientWidth,
      element.scrollHeight - mirror.scrollHeight,
    ];
  });
  assert.deepEqual(
    geometry,
    [0, 0],
    "wrapping and scroll geometry match exactly",
  );

  await editor.evaluate((element) => element.setSelectionRange(3, 12));
  await editor.press(`${shortcut}+c`);
  await editor.evaluate((element) =>
    element.setSelectionRange(element.value.length, element.value.length),
  );
  await editor.press(`${shortcut}+v`);
  assert.equal(
    await editor.inputValue(),
    incomplete + incomplete.slice(3, 12),
    "native clipboard paste",
  );
  await editor.press(`${shortcut}+z`);
  assert.equal(await editor.inputValue(), incomplete, "native undo");
  assert.equal(
    await highlight.textContent(),
    incomplete,
    "color layer tracks undo",
  );

  await editor.dispatchEvent("compositionstart");
  assert.notEqual(
    await editor.evaluate((element) => window.getComputedStyle(element).color),
    "rgba(0, 0, 0, 0)",
  );
  await editor.dispatchEvent("compositionend");
  assert.equal(await highlight.textContent(), incomplete);
  await editor.evaluate((element) =>
    element.setSelectionRange(3, 12, "backward"),
  );
}

async function desktop(browser) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: "light",
  });
  await context.addInitScript(installCanvasProbe);
  try {
    const editor = await context.newPage();
    const requests = [];
    editor.on("request", (request) => requests.push(request.url()));
    await editor.goto(new URL("?backend=webgl2", root).href);
    assert.ok(!requests.some((url) => /\/playground\//.test(url)), "The gallery stays static");
    await screenshot(editor, "desktop-light-gallery");
    await editor.getByRole("link", { name: preset.label, exact: true }).click();
    await waitForCommit(editor);
    assert.equal(
      await editor.locator("#example-select").inputValue(),
      preset.id,
    );
    const field = editor.locator("#code-editor");
    assert.equal(await field.inputValue(), source);
    await rememberCanvas(editor, "#playground-canvas");
    const main = editor.locator("#main-content");
    assert.equal(await main.getAttribute("data-layout"), "overlay");
    await screenshot(editor, "desktop-light-editor-overlay");
    await editor.emulateMedia({ colorScheme: "dark" });
    await screenshot(editor, "desktop-dark-editor-overlay");
    await editor.getByRole("button", { name: "Side by side" }).click();
    assert.equal(await main.getAttribute("data-layout"), "split");
    await screenshot(editor, "desktop-dark-editor-side-by-side");
    await editor.emulateMedia({ colorScheme: "light" });
    const frequency = editor.getByRole("spinbutton", { name: "Frequency value" });
    await frequency.fill("14");
    await checkNativeEditing(editor);
    const selection = () =>
      field.evaluate((element) => [
        element.selectionStart,
        element.selectionEnd,
        element.selectionDirection,
      ]);
    const before = await selection();
    const scroll = () => field.evaluate(element => element.scrollTop);
    const scrolled = await scroll();
    await editor.getByRole("button", { name: "Overlay", exact: true }).click();
    assert.deepEqual(await selection(), before);
    assert.ok(Math.abs((await scroll()) - scrolled) <= 1);
    await editor.setViewportSize({ width: 390, height: 844 });
    await editor.locator("#code-tab").click();
    assert.deepEqual(await selection(), before);
    await editor.setViewportSize({ width: 1440, height: 900 });
    assert.deepEqual(await selection(), before);
    assert.equal(await frequency.inputValue(), "14");
    await assertSameCanvas(editor, "#playground-canvas");
    const footer = editor.getByRole("button", {
      name: "Fullscreen",
      exact: true,
    });
    await editor.bringToFront();
    await footer.click();
    await assertNative(editor, "#main-content");
    assert.deepEqual(await selection(), before, "selection retained on entry");
    assert.equal(
      await field.evaluate(
        (element) => window.getComputedStyle(element).caretColor,
      ),
      "rgb(232, 244, 232)",
    );
    await assertSameCanvas(editor, "#playground-canvas");
    const code = "solid(1, 0, 0).out(o0);\nrender(o0);";
    await field.fill(code);
    const previous = await editor.locator("#status").textContent();
    await field.press("Control+Shift+Enter");
    await waitForCommit(editor, previous);
    await waitForPixels(
      editor,
      [[0.82, 0.5]],
      ([[red, green, blue]]) => red > 220 && green < 30 && blue < 30,
      "fullscreen shortcut changed visible stage pixels",
    );
    await screenshot(editor, "desktop-light-editor-fullscreen");
    await editor.getByRole("button", { name: "Exit fullscreen" }).click();
    await assertExited(editor);
    await assertSameCanvas(editor, "#playground-canvas");
    await footer.click();
    await assertNative(editor, "#main-content");
    await editor.keyboard.press("Escape");
    await assertExited(editor);
    assert.equal(await field.inputValue(), code);
    await editor.waitForURL((url) => url.searchParams.get("code") === code);
    const shared = await context.newPage();
    await shared.goto(editor.url());
    await shared.waitForFunction(() =>
      document.querySelector("#status")?.textContent.includes("Run to apply"),
    );
    assert.equal(await shared.locator("#code-editor").inputValue(), code);
  } finally {
    await context.close();
  }
}

async function phone(browser) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    hasTouch: true,
    colorScheme: "dark",
  });
  await context.addInitScript(installCanvasProbe);
  await context.addInitScript(() => {
    window.Element.prototype.requestFullscreen = function () {
      return Promise.reject(
        new window.DOMException("Test denies fullscreen", "NotAllowedError"),
      );
    };
  });
  try {
    const page = await context.newPage();
    await page.goto(new URL("?backend=webgl2", root).href);
    await screenshot(page, "phone-dark-gallery");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await page.getByRole("link", { name: preset.label, exact: true }).tap();
    await waitForCommit(page);
    const fullscreen = page.getByRole("button", { name: "Fullscreen", exact: true });
    const editor = page.locator("#code-editor");
    assert.equal(await page.locator("#preview-tab").getAttribute("aria-selected"), "true");
    assert.equal(await page.locator("#code-tab").getAttribute("aria-selected"), "false");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await screenshot(page, "phone-dark-preview");
    const previewTab = page.locator("#preview-tab");
    const codeTab = page.locator("#code-tab");
    await previewTab.focus();
    await page.keyboard.press("ArrowRight");
    assert.equal(await codeTab.getAttribute("aria-selected"), "true");
    assert.equal(await codeTab.evaluate((tab) => tab === document.activeElement), true);
    await editor.evaluate(element => element.setSelectionRange(0, 5, "backward"));
    await screenshot(page, "phone-dark-code");
    await page.emulateMedia({ colorScheme: "light" });
    await screenshot(page, "phone-light-code");
    await page.keyboard.press("Home");
    assert.equal(await previewTab.getAttribute("aria-selected"), "true");
    await screenshot(page, "phone-light-preview");
    const codePanel = page.locator("#playground-code");
    assert.equal(await codePanel.evaluate((element) => element.inert), true);
    await rememberCanvas(page, "#playground-canvas");
    await fullscreen.tap();
    assert.equal(
      await page.locator("#main-content").getAttribute("data-presentation"),
      "page",
    );
    assert.equal(await codePanel.evaluate((element) => element.inert), false);
    assert.deepEqual(
      await editor.evaluate((element) => [
        element.selectionStart,
        element.selectionEnd,
        element.selectionDirection,
      ]),
      [0, 5, "backward"],
    );
    assert.equal(await page.locator(".editor-highlight").textContent(), source);
    assert.equal(await page.locator("#run-btn").isVisible(), true);
    await screenshot(page, "phone-dark-editor-fullscreen");
    await page.getByRole("button", { name: "Exit fullscreen" }).tap();
    await assertExited(page);
    assert.equal(
      await page.locator("#main-content").getAttribute("data-panel"),
      "preview",
    );
    assert.equal(await codePanel.evaluate((element) => element.inert), true);
    assert.equal(await page.locator("#controls").isVisible(), true);
    await assertSameCanvas(page, "#playground-canvas");
  } finally {
    await context.close();
  }
}

async function rendererRecovery(browser, backend = "webgl2") {
  const webgl = backend === "webgl2";
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript((webgl) => {
    if (webgl) Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
    else if (window.GPUDevice) {
      // Three ignores deliberate destruction. Deliver the native loss on the
      // unexpected-loss path while using a real device and renderer.
      const { prototype } = window.GPUDevice;
      const { get: lost } = Object.getOwnPropertyDescriptor(prototype, "lost");
      Object.defineProperty(prototype, "lost", {
        configurable: true,
        get() {
          return lost.call(this).then(info => info.reason === "destroyed"
            ? { reason: "unknown", message: info.message }
            : info);
        },
      });
    }
    const createContext = window.HTMLCanvasElement.prototype.getContext;
    window.HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
      if (kind.startsWith("webgl") && window.sessionStorage.getItem("test-block-renderer")) return null;
      const created = createContext.call(this, kind, ...args);
      if (kind === "webgl2" && this.id === "playground-canvas" && created) window.testStageContext = created;
      return created;
    };
    window.observeTriodePlayground = runtime => {
      window.testStageRendering = runtime.rendering;
      window.loseTestRenderer = runtime.rendering.backend === "webgpu"
        ? () => runtime.renderer.backend.device.destroy()
        : () => {
          const ext = window.testStageContext.getExtension("WEBGL_lose_context");
          if (!ext) throw new Error("The browser cannot force WebGL context loss");
          ext.loseContext();
        };
    };
    const makeStream = () => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 8;
      const ctx = canvas.getContext("2d");
      ctx.fillRect(0, 0, 8, 8);
      return canvas.captureStream();
    };
    navigator.mediaDevices.getDisplayMedia = async () => {
      const stream = makeStream();
      window.committedTrack = stream.getTracks()[0];
      return stream;
    };
    navigator.mediaDevices.getUserMedia = () => new Promise(resolve => {
      const stream = makeStream();
      window.lateTrack = stream.getTracks()[0];
      window.releaseMedia = () => resolve(stream);
    });
  }, webgl);
  const url = new URL(`playground/index.html?example=${preset.id}`, root);
  url.searchParams.set("params", '{"frequency":13}');
  try {
    const page = await context.newPage();
    const error = page.locator("#error");
    const still = page.locator("#stage-still");
    const retry = page.locator("#retry-renderer-btn");
    const editor = page.locator("#code-editor");
    if (webgl) {
      await page.goto(root.href);
      await page.evaluate(() => window.sessionStorage.setItem("test-block-renderer", "1"));
      await page.goto(url.href);
      await error.waitFor();
      assert.match(await error.textContent(), /graphics|renderer|webgl/i);
      assert.ok(await still.isVisible());
      await still.evaluate(image => image.decode());
      assert.match(await still.getAttribute("alt"), /Textured Box/);
      await screenshot(page, "renderer-startup-still");
      await page.emulateMedia({ colorScheme: "dark" });
      await screenshot(page, "renderer-startup-still-dark");
      await page.evaluate(() => window.sessionStorage.removeItem("test-block-renderer"));
      await retry.click();
    } else {
      await page.goto(url.href);
    }
    await waitForCommit(page);
    const rendering = await page.evaluate(() => window.testStageRendering);
    console.log(JSON.stringify({ browser: browser.version(), rendererRecovery: rendering }));
    assert.equal(rendering.backend, backend);
    const frequency = page.getByRole("spinbutton", { name: "Frequency value" });
    assert.equal(await frequency.inputValue(), "13");

    const status = page.locator("#status");
    const previous = await status.textContent();
    await editor.fill("s0.initScreen();");
    await editor.press("Control+Shift+Enter");
    await waitForCommit(page, previous);
    await editor.fill("s1.initCam();");
    await editor.press("Control+Shift+Enter");
    await page.waitForFunction(() => Boolean(window.releaseMedia));
    assert.equal(await page.evaluate(() => window.committedTrack.readyState), "live");
    await editor.fill(source);
    await page.evaluate(() => window.loseTestRenderer());
    await retry.waitFor();
    assert.ok(await still.isVisible());
    const committedEnded = page.waitForFunction(
      () => window.committedTrack.readyState === "ended", null, { timeout: 5000 },
    );
    await page.evaluate(() => window.releaseMedia());
    const lateEnded = page.waitForFunction(
      () => window.lateTrack.readyState === "ended", null, { timeout: 5000 },
    );
    const tracks = await Promise.allSettled([committedEnded, lateEnded]);
    const trackStates = await page.evaluate(() => [window.committedTrack.readyState, window.lateTrack.readyState]);
    assert.deepEqual(trackStates, ["ended", "ended"], "Committed display and late camera tracks must end before reload");
    assert.ok(tracks.every(result => result.status === "fulfilled"));
    const draft = "window.recoveryEvaluations = (window.recoveryEvaluations ?? 0) + 1;\nsolid(1).out(o0);";
    await editor.fill(draft);
    assert.equal(await still.isVisible(), false);
    await page.getByRole("button", { name: "Copy Link" }).click();
    const shared = new URL(page.url()).searchParams;
    assert.equal(shared.get("code"), draft);
    assert.equal(shared.get("params"), '{"frequency":13}');
    await screenshot(page, "renderer-lost-draft");
    await retry.click();
    await page.locator("#status").filter({ hasText: "Shared sketch loaded" }).waitFor();
    assert.equal(await editor.inputValue(), draft);
    assert.equal(await frequency.inputValue(), "13");
    assert.equal(await page.evaluate(() => window.recoveryEvaluations), undefined);
    await editor.press("Control+Shift+Enter");
    await waitForCommit(page);
    assert.equal(await page.evaluate(() => window.recoveryEvaluations), 1);

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(url.href);
    const play = page.locator("#play-preview-btn");
    await play.waitFor();
    assert.ok(await still.isVisible());
    assert.doesNotMatch(await page.locator("#status").textContent(), /Scene committed/);
    await play.click();
    await waitForCommit(page);
  } finally {
    await context.close();
  }
}

async function checkTheme(browser) {
  const context = await browser.newContext({ colorScheme: "light" });
  try {
    const page = await context.newPage();
    const color = () => page.locator("html").getAttribute("data-theme");
    const waitForColor = (value) => page.waitForFunction(
      (mode) => document.documentElement.dataset.theme === mode, value,
    );
    await page.goto(root.href);
    assert.equal(await color(), "light");
    await page.emulateMedia({ colorScheme: "dark" });
    await waitForColor("dark");
    await page.locator('[data-theme-option="light"]').click();
    await page.getByRole("link", { name: preset.label, exact: true }).click();
    assert.equal(await color(), "light");
    await page.reload();
    assert.equal(await color(), "light");
    await page.locator('[data-theme-option="system"]').click();
    assert.equal(await color(), "dark");
    await page.emulateMedia({ colorScheme: "light" });
    await waitForColor("light");
    await page.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        get: () => { throw new window.DOMException("Denied by test", "SecurityError"); },
      });
    });
    await page.reload();
    await page.locator('[data-theme-option="dark"]').click();
    assert.equal(await color(), "dark");
  } finally {
    await context.close();
  }
}

const browser = await browserType.launch(
  browserType === firefox
    ? {
        headless: !process.argv.includes("--headed"),
        firefoxUserPrefs: {
          "dom.webgpu.enabled": false,
          "webgl.force-enabled": true,
          // Keep the headed browser on the current desktop on macOS during DOM
          // fullscreen. This still exercises the browser's real fullscreen API.
          "full-screen-api.macos-native-full-screen": false,
        },
      }
    : {
        headless: !process.argv.includes("--headed"),
        ...(process.env.TRIODE_BROWSER && {
          channel: process.env.TRIODE_BROWSER,
        }),
      },
);
try {
  if (process.argv.includes("--renderer-recovery-only")) {
    await rendererRecovery(browser, process.argv.includes("--require-webgpu") ? "webgpu" : "webgl2");
  } else {
    await desktop(browser);
    await phone(browser);
    await rendererRecovery(browser);
    await checkTheme(browser);
  }
  console.log(
    `Live presentation passed in ${browserType.name()} ${browser.version()} at ${root}`,
  );
} finally {
  await browser.close();
}

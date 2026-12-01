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
const galleryUrl = new URL(
  `examples/index.html?example=${preset.id}&backend=webgl2`,
  root,
);
const playgroundUrl = new URL(
  `playground/index.html?example=${preset.id}&backend=webgl2`,
  root,
);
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

async function assertGalleryCanvasSizing(page) {
  const measurement = await page.waitForFunction(() => {
    const stage = document.querySelector(".sketch-stage[data-presentation]");
    const canvas = stage?.querySelector("canvas");
    if (!canvas) return;
    const bounds = (element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return [x, y, width, height];
    };
    const stageBounds = bounds(stage);
    const [, , width, height] = stageBounds;
    const scale = Math.min(
      window.devicePixelRatio || 1,
      960 / Math.max(width, height),
    );
    if (
      canvas.width !== Math.round(width * scale) ||
      canvas.height !== Math.round(height * scale)
    )
      return;
    return {
      mode: stage.dataset.presentation,
      stage: stageBounds,
      canvas: bounds(canvas),
      buffer: [canvas.width, canvas.height],
    };
  });
  const sizes = await measurement.jsonValue();
  assert.deepEqual(
    sizes.canvas,
    sizes.stage,
    "displayed canvas fills the fullscreen stage",
  );
  assert.ok(Math.max(...sizes.buffer) <= 960, "drawing buffer stays capped");
  console.log("Gallery fullscreen sizing", JSON.stringify(sizes));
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

async function assertSource(page) {
  const code = page.locator("#sketch-source");
  await code.locator(".code-tag").first().waitFor();
  assert.equal(await code.textContent(), source);
  assert.equal(
    await code.evaluate((element) => element.isContentEditable),
    false,
  );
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
    viewport: null,
    colorScheme: "light",
  });
  await context.addInitScript(installCanvasProbe);
  try {
    const page = await context.newPage();
    const requests = [];
    page.on("request", (request) => requests.push(request.url()));
    await page.goto(new URL("examples/index.html", root).href);
    assert.ok(
      !requests.some((url) => /gallery-stage\.js|sketch-source/.test(url)),
      "catalog stays cheap",
    );
    await page.goto(galleryUrl.href);
    const stage = ".sketch-stage";
    await page
      .locator(`${stage}[data-preview-state="playing"] canvas`)
      .waitFor();
    await rememberCanvas(page, `${stage} canvas`);
    const enter = page.getByRole("button", { name: "Fullscreen", exact: true });
    await page.bringToFront();
    await enter.press("Enter");
    await assertNative(page, stage);
    await assertGalleryCanvasSizing(page);
    await assertSource(page);
    assert.equal(page.url(), galleryUrl.href);
    const show = page.getByRole("button", { name: "Code", exact: true });
    assert.equal(await show.getAttribute("aria-pressed"), "true");
    await page.keyboard.press("Shift+Tab");
    assert.equal(
      await show.evaluate((element) => document.activeElement === element),
      true,
    );
    await page.keyboard.press("Space");
    assert.equal(await page.locator("#sketch-source").isVisible(), false);
    const center = [0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.65];
    await waitForPixels(
      page,
      center.flatMap((x) => center.map((y) => [x, y])),
      (samples) => samples.some((pixel) => Math.max(...pixel.slice(0, 3)) > 25),
      "same gallery stage displays visible color",
    );
    await page.keyboard.press("Space");
    await assertSource(page);
    await assertNative(page, stage);
    await screenshot(page, "desktop-light-gallery-fullscreen");
    await assertSameCanvas(page, `${stage} canvas`);
    await page.keyboard.press("Escape");
    await assertExited(page);
    await assertSameCanvas(page, `${stage} canvas`);

    const [editor] = await Promise.all([
      page.waitForEvent("popup"),
      page.getByRole("link", { name: "Open in Playground" }).click(),
    ]);
    await editor.bringToFront();
    await waitForCommit(editor);
    assert.equal(
      await editor.locator("#example-select").inputValue(),
      preset.id,
    );
    const field = editor.locator("#code-editor");
    assert.equal(await field.inputValue(), source);
    await rememberCanvas(editor, "#playground-canvas");
    await screenshot(editor, "desktop-light-editor");
    await checkNativeEditing(editor);
    const selection = () =>
      field.evaluate((element) => [
        element.selectionStart,
        element.selectionEnd,
        element.selectionDirection,
      ]);
    const before = await selection();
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
      [[0.83, 0.5]],
      ([[red, green, blue]]) => red > 220 && green < 30 && blue < 30,
      "fullscreen shortcut changed visible stage pixels",
    );
    await screenshot(editor, "desktop-light-editor-fullscreen");
    await editor.getByRole("button", { name: "Exit fullscreen" }).click();
    await assertExited(editor);
    await assertSameCanvas(editor, "#playground-canvas");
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
    viewport: { width: 360, height: 610 },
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
    await page.goto(galleryUrl.href);
    await page
      .locator('.sketch-stage[data-preview-state="playing"] canvas')
      .waitFor();
    await rememberCanvas(page, ".sketch-stage canvas");
    const fullscreen = page.getByRole("button", {
      name: "Fullscreen",
      exact: true,
    });
    await fullscreen.tap();
    await assertSource(page);
    assert.equal(
      await page.locator(".sketch-stage").getAttribute("data-presentation"),
      "page",
    );
    assert.equal(await page.evaluate(() => document.fullscreenElement), null);
    await assertGalleryCanvasSizing(page);
    await assertSameCanvas(page, ".sketch-stage canvas");
    const box = await page.locator("#sketch-source").boundingBox();
    assert.ok(
      box.y > 55 && box.y + box.height <= 610 && box.x + box.width <= 360,
    );
    await screenshot(page, "phone-dark-gallery-fullscreen");
    await page.getByRole("button", { name: "Exit fullscreen" }).tap();
    await assertExited(page);
    await assertSameCanvas(page, ".sketch-stage canvas");

    await page.getByRole("button", { name: "Pause preview" }).tap();
    assert.equal(await page.locator(".sketch-stage canvas").count(), 0);
    await fullscreen.tap();
    await assertSource(page);
    assert.equal(await page.locator(".sketch-stage img").isVisible(), true);
    await page.keyboard.press("Escape");
    await assertExited(page);

    await page.goto(playgroundUrl.href);
    await page.evaluate(() => {
      window.Element.prototype.requestFullscreen = undefined;
    });
    await waitForCommit(page);
    const editor = page.locator("#code-editor");
    await editor.evaluate((element) =>
      element.setSelectionRange(0, 5, "backward"),
    );
    await screenshot(page, "phone-dark-editor");
    await page.getByRole("button", { name: "Preview", exact: true }).tap();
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

const browser = await browserType.launch(
  browserType === firefox
    ? {
        headless: false,
        firefoxUserPrefs: {
          "dom.webgpu.enabled": false,
          "webgl.force-enabled": true,
          // Keep the headed browser on the current desktop on macOS during DOM
          // fullscreen. This still exercises the browser's real fullscreen API.
          "full-screen-api.macos-native-full-screen": false,
        },
      }
    : {
        headless: false,
        ...(process.env.TRIODE_BROWSER && {
          channel: process.env.TRIODE_BROWSER,
        }),
      },
);
try {
  await desktop(browser);
  await phone(browser);
  console.log(
    `Live presentation passed in ${browserType.name()} ${browser.version()} at ${root}`,
  );
} finally {
  await browser.close();
}

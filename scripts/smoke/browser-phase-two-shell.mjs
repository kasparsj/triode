import assert from "node:assert/strict";
import { chromium } from "playwright";
import { unpackDraftUrl } from "../../site/static/phase-two-bridge.js";

const [appOrigin, rendererOrigin] = process.argv.slice(2);
assert.equal(
  new URL(appOrigin).origin,
  appOrigin,
  "Pass the exact app origin as the first argument.",
);
assert.equal(
  new URL(rendererOrigin).origin,
  rendererOrigin,
  "Pass the exact renderer origin as the second argument.",
);
assert.notEqual(new URL(appOrigin).hostname, new URL(rendererOrigin).hostname);

const backend = process.env.TRIODE_PHASE_TWO_BACKEND || "webgl2";
const browser = await chromium.launch({
  args:
    backend === "webgpu"
      ? [
          "--enable-unsafe-webgpu",
          "--enable-features=Vulkan",
          "--use-angle=vulkan",
          "--disable-vulkan-surface",
        ]
      : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const currentPath = "/triode/docs/latest/playground/index.html";
const code = `globalThis.phaseTwoCueRuns = (globalThis.phaseTwoCueRuns || 0) + 1;
solid(0.25, 0.5, 0.75).out(o1); render(o1);`;
const params = '{"frequency":18,"fixtureFlag":false}';
const start = new URL(currentPath, appOrigin);
start.search = new URLSearchParams({
  example: "textured-box-jsx",
  code,
  params,
  backend,
});
start.hash = "#draft";

async function activeRenderer(page) {
  const iframe = page.locator("#app-main iframe");
  await iframe.waitFor();
  assert.equal(
    new URL(await iframe.getAttribute("src")).origin,
    rendererOrigin,
  );
  return iframe.contentFrame();
}

async function runState(renderer, state) {
  await renderer.locator("#status").filter({ hasText: state }).waitFor();
}

try {
  const context = await browser.newContext({
    viewport: { width: 1260, height: 900 },
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: appOrigin,
  });
  const page = await context.newPage();
  const rendererRequests = [];
  page.on("request", (request) => {
    if (new URL(request.url()).origin === rendererOrigin)
      rendererRequests.push(request.url());
  });
  const gallery = new URL("/triode/docs/latest/", appOrigin);
  gallery.searchParams.set("backend", backend);
  assert.equal((await page.goto(gallery.href)).status(), 200);
  assert.equal(await page.locator("article[data-sketch]").count(), 49);
  assert.equal(await page.locator("iframe,canvas,video,audio").count(), 0);
  assert.equal(rendererRequests.length, 0);
  await page
    .getByRole("link", { name: "Terrain Component Pilot", exact: true })
    .click();
  await runState(await activeRenderer(page), "Scene committed");
  assert.equal(
    new URL(page.url()).searchParams.get("example"),
    "terrain-component-pilot-jsx",
  );

  assert.equal((await page.goto(start.href)).status(), 200);
  let frame = await activeRenderer(page);
  await runState(frame, "Run to apply it.");
  const marker = () =>
    frame.locator("body").evaluate(() => globalThis.phaseTwoCueRuns || 0);
  const run = () => frame.getByRole("button", { name: "Run", exact: true });
  assert.equal(await marker(), 0);
  await run().dispatchEvent("click");
  assert.equal(
    await marker(),
    0,
    "Scripted clicks must leave the draft in review.",
  );
  await run().click();
  await runState(frame, "Scene committed");
  assert.equal(await marker(), 1);
  assert.equal(await page.locator("canvas").count(), 0);

  const edited = code + "\n// last edit";
  await frame.getByLabel("Scene cue").fill(edited);
  await page.getByRole("button", { name: "Copy link" }).click();
  await page
    .locator("#app-status")
    .filter({ hasText: "Link copied." })
    .waitFor();
  const copied = new URL(
    await page.evaluate(() => navigator.clipboard.readText()),
  );
  assert.equal(copied.origin, appOrigin);
  assert.equal(copied.pathname, currentPath);
  assert.equal(copied.searchParams.get("code"), edited);
  assert.equal(copied.searchParams.get("params"), params);
  assert.equal(copied.hash, start.hash);

  const selector = () =>
    frame.getByRole("combobox", { name: "Example", exact: true });
  const dialog = page.getByRole("dialog", { name: "Switch sketches?" });
  await selector().selectOption("grid-jsx");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  assert.equal(await selector().inputValue(), "textured-box-jsx");
  assert.equal(await frame.getByLabel("Scene cue").inputValue(), edited);
  await frame.locator("#example-select:focus").waitFor();
  await selector().selectOption("grid-jsx");
  await dialog.getByRole("button", { name: "Switch" }).click();
  await page.waitForURL(
    (url) => url.searchParams.get("example") === "grid-jsx",
  );
  await runState(await activeRenderer(page), "Scene committed");
  await page.goBack();
  frame = await activeRenderer(page);
  await runState(frame, "Run to apply it.");
  assert.equal(await frame.getByLabel("Scene cue").inputValue(), edited);
  assert.equal(await marker(), 0);
  await page.goForward();
  await page.waitForURL(
    (url) => url.searchParams.get("example") === "grid-jsx",
  );
  await runState(await activeRenderer(page), "Run to apply it.");
  assert.equal(new URL(page.url()).origin, appOrigin);

  const pasted = await context.newPage();
  assert.equal((await pasted.goto(copied.href)).status(), 200);
  const replay = await activeRenderer(pasted);
  await runState(replay, "Run to apply it.");
  assert.equal(await replay.getByLabel("Scene cue").inputValue(), edited);
  assert.equal(
    await replay
      .locator("body")
      .evaluate(() => globalThis.phaseTwoCueRuns || 0),
    0,
  );

  const altered = edited + "\n// renderer snapshot";
  await replay.locator("body").evaluate(
    (body, { appOrigin, altered, params }) => {
      const view = body.ownerDocument.defaultView;
      const generation = new URL(view.location.href).searchParams.get(
        "_triode_frame",
      );
      view.parent.postMessage(
        {
          protocol: "triode:renderer:v1",
          generation,
          type: "draft",
          revision: 100,
          draft: {
            code: altered,
            params,
            preset: "grid-jsx",
            mode: null,
            hash: "#draft",
            review: true,
            dirty: true,
          },
        },
        appOrigin,
      );
    },
    { appOrigin, altered, params },
  );
  await pasted.waitForURL((url) => url.searchParams.get("code") === altered);
  assert.equal(
    new URL(pasted.url()).searchParams.get("example"),
    "textured-box-jsx",
  );
  const persisted = await context.newPage();
  assert.equal((await persisted.goto(pasted.url())).status(), 200);
  await runState(await activeRenderer(persisted), "Run to apply it.");
  const accountTarget = await persisted.evaluate(async () =>
    (await import("/phase-two-app-shell.js")).getAccountCatalogId(),
  );
  assert.equal(accountTarget, "textured-box-jsx");

  const viewerPath = "/triode/docs/latest/archive/archive-box/index.html";
  const archive = await context.newPage();
  await archive.emulateMedia({ reducedMotion: "reduce" });
  assert.equal((await archive.goto(rendererOrigin + viewerPath)).status(), 200);
  assert.equal(
    await archive
      .getByRole("link", { name: "Open in Triode" })
      .getAttribute("href"),
    appOrigin + viewerPath,
  );
  assert.equal(
    new URL(
      await archive
        .getByRole("link", { name: "Back to gallery" })
        .getAttribute("href"),
    ).origin,
    appOrigin,
  );
  assert.equal((await archive.goto(appOrigin + viewerPath)).status(), 200);
  await (await activeRenderer(archive))
    .getByRole("link", { name: "Original", exact: true })
    .click();
  await archive.waitForURL((url) =>
    url.pathname.endsWith("/legacy-playground/examples/box.html"),
  );
  assert.equal(new URL(archive.url()).origin, appOrigin);

  const storage = await context.newPage();
  await storage.addInitScript((origin) => {
    if (window.location.origin !== origin) return;
    const save = window.Storage.prototype.setItem;
    window.Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("triode:app-draft:"))
        throw new Error("Fixture blocks draft storage");
      return save.call(this, key, value);
    };
  }, appOrigin);
  const clean = new URL(currentPath, appOrigin);
  clean.searchParams.set("example", "grid-jsx");
  clean.searchParams.set("backend", backend);
  assert.equal((await storage.goto(clean.href)).status(), 200);
  const storageFrame = await activeRenderer(storage);
  await runState(storageFrame, "Scene committed");
  const codeField = storageFrame.getByLabel("Scene cue");
  await codeField.fill("x".repeat(131073));
  await storage
    .locator("#app-status")
    .filter({ hasText: "This draft cannot fit" })
    .waitFor();
  assert.equal(
    await storage.getByRole("button", { name: "Copy link" }).isDisabled(),
    true,
  );
  await storage.evaluate(() => {
    const replace = window.history.replaceState.bind(window.history);
    window.history.replaceState = (state, title, next) => {
      if (next && new URL(next, window.location.href).searchParams.has("code"))
        throw new Error("Fixture blocks draft URL");
      return replace(state, title, next);
    };
  });
  await codeField.fill(edited);
  await storage
    .locator("#app-status")
    .filter({ hasText: "Could not save this draft." })
    .waitFor();
  const storageSelect = storageFrame.getByRole("combobox", {
    name: "Example",
    exact: true,
  });
  await storageSelect.selectOption("textured-box-jsx");
  await storageFrame.locator("#example-select:focus").waitFor();
  assert.equal(await storageSelect.inputValue(), "grid-jsx");
  assert.equal(await codeField.inputValue(), edited);
  assert.equal(new URL(storage.url()).searchParams.get("example"), "grid-jsx");

  const stale = await context.newPage();
  assert.equal((await stale.goto(clean.href)).status(), 200);
  await runState(await activeRenderer(stale), "Scene committed");
  await (await activeRenderer(stale)).getByLabel("Scene cue").fill(edited);
  await stale.waitForURL((url) => url.searchParams.get("code") === edited);
  await stale.evaluate(() => {
    const save = window.Storage.prototype.setItem;
    window.Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("triode:app-draft:"))
        throw new Error("Fixture blocks further draft saves");
      return save.call(this, key, value);
    };
  });
  const newer = edited + "\n// preserve despite stale storage";
  await (await activeRenderer(stale)).getByLabel("Scene cue").fill(newer);
  await stale.waitForURL((url) => url.searchParams.get("code") === newer);
  await stale.reload();
  const recoveredNewer = await activeRenderer(stale);
  await runState(recoveredNewer, "Run to apply it.");
  assert.equal(
    await recoveredNewer.getByLabel("Scene cue").inputValue(),
    newer,
  );

  const large = await context.newPage();
  assert.equal((await large.goto(copied.href)).status(), 200);
  const largeFrame = await activeRenderer(large);
  await runState(largeFrame, "Run to apply it.");
  const largeCode = code + "\n" + "// %?#&+' 🌱 λ\n".repeat(2200);
  await largeFrame.getByLabel("Scene cue").evaluate((field, value) => {
    field.value = value;
    field.dispatchEvent(new window.Event("input", { bubbles: true }));
  }, largeCode);
  await large.getByRole("button", { name: "Copy link" }).click();
  await large
    .locator("#app-status")
    .filter({ hasText: "Link copied." })
    .waitFor();
  const largeLink = new URL(
    await large.evaluate(() => navigator.clipboard.readText()),
  );
  const logical = unpackDraftUrl(largeLink);
  assert.equal(largeLink.pathname, currentPath);
  assert.equal(largeLink.searchParams.has("code"), false);
  assert.equal(logical.searchParams.get("code"), largeCode);
  assert.equal(logical.searchParams.get("params"), params);
  assert.equal(logical.hash, start.hash);
  const largeReplay = await context.newPage();
  assert.equal((await largeReplay.goto(largeLink.href)).status(), 200);
  const replayFrame = await activeRenderer(largeReplay);
  await runState(replayFrame, "Run to apply it.");
  assert.equal(
    await replayFrame.getByLabel("Scene cue").inputValue(),
    largeCode,
  );
  await largeFrame
    .getByRole("combobox", { name: "Example", exact: true })
    .selectOption("grid-jsx");
  await large
    .getByRole("dialog")
    .getByRole("button", { name: "Switch" })
    .click();
  await large.waitForURL(
    (url) => url.searchParams.get("example") === "grid-jsx",
  );
  await large.goBack();
  const largeBack = await activeRenderer(large);
  await runState(largeBack, "Run to apply it.");
  assert.equal(await largeBack.getByLabel("Scene cue").inputValue(), largeCode);

  const original = await context.newPage();
  const legacyPath =
    "/triode/docs/latest/legacy-playground/playground/index.html";
  assert.equal(
    (
      await original.goto(appOrigin + legacyPath + "?example=textured-box-jsx")
    ).status(),
    200,
  );
  await original.getByRole("button", { name: "Copy link" }).waitFor();
  assert.equal(
    await original.evaluate(async () =>
      (await import("/phase-two-app-shell.js")).getAccountCatalogId(),
    ),
    null,
  );
  assert.equal(
    (
      await original.goto(appOrigin + legacyPath + "?example=textured-box")
    ).status(),
    200,
  );
  const originalFrame = await activeRenderer(original);
  const originalCode = await originalFrame.locator("#code-editor").inputValue();
  await originalFrame.locator("#runtime-mode").selectOption("restart");
  await original.getByRole("button", { name: "Copy link" }).click();
  await original
    .locator("#app-status")
    .filter({ hasText: "Link copied." })
    .waitFor();
  const originalLink = new URL(
    await original.evaluate(() => navigator.clipboard.readText()),
  );
  assert.equal(originalLink.searchParams.get("code"), originalCode);
  assert.equal(originalLink.searchParams.get("mode"), "restart");
  assert.equal((await original.goto(originalLink.href)).status(), 200);
  const originalReplay = await activeRenderer(original);
  assert.equal(
    await originalReplay.locator("#code-editor").inputValue(),
    originalCode,
  );
  await originalReplay.locator("#status").filter({ hasText: "Run" }).waitFor();

  const deniedContext = await browser.newContext();
  const denied = await deniedContext.newPage();
  const cdp = await deniedContext.newCDPSession(denied);
  const { targetInfo } = await cdp.send("Target.getTargetInfo");
  await cdp.send("Browser.setPermission", {
    permission: { name: "clipboard-write", allowWithoutSanitization: false },
    setting: "denied",
    origin: appOrigin,
    browserContextId: targetInfo.browserContextId,
  });
  assert.equal((await denied.goto(copied.href)).status(), 200);
  await runState(await activeRenderer(denied), "Run to apply it.");
  assert.equal(
    await denied.evaluate(
      async () =>
        (await navigator.permissions.query({ name: "clipboard-write" })).state,
    ),
    "denied",
  );
  await denied.getByRole("button", { name: "Copy link" }).click();
  const fallback = denied.getByRole("textbox", { name: "Sketch link" });
  await fallback.waitFor();
  assert.equal(await fallback.inputValue(), copied.href);
  assert.equal(
    await fallback.evaluate(
      (input) => input.selectionEnd - input.selectionStart,
    ),
    copied.href.length,
  );
  console.log(`Phase 2 shell browser checks passed on Chromium (${backend}).`);
} finally {
  await browser.close();
}

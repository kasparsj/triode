import assert from "node:assert/strict";
import { chromium } from "playwright";

const [appOrigin, rendererOrigin, ...mounts] = process.argv.slice(2);
assert(
  appOrigin && rendererOrigin,
  "Pass the local app origin, renderer origin and optional mounts",
);
assert.notEqual(new URL(appOrigin).origin, new URL(rendererOrigin).origin);

const source = (label) => `window.originalGuardRuns ??= [];
window.originalGuardRuns.push(["${label}", params.frequency]);
solid(0.25, 0.5, 0.75).out(o0);`;

const incomingCode = source("incoming").replaceAll("\n", "\r\n");
const rawParams = '{ "frequency": 4, "unused": 0 }';
function originalUrl(origin, mount) {
  const url = new URL(`${mount}/legacy-playground/playground/`, origin);
  url.search = new URLSearchParams({
    example: "textured-box",
    code: incomingCode,
    params: rawParams,
  });
  url.hash = "draft";
  return url;
}

async function assertRuns(frame, expected) {
  // Give both the resize animation frame and refresh debounce time to drain.
  await frame.waitForTimeout(330);
  assert.deepEqual(
    await frame.evaluate(() => window.originalGuardRuns ?? []),
    expected,
  );
}

async function changeParameter(frame, value) {
  await frame.locator("#param-frequency").evaluate((input, value) => {
    input.value = String(value);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  }, value);
}

async function checkGuard(frame, page) {
  const run = frame.getByRole("button", { name: "Run", exact: true });
  const editor = frame.locator("#code-editor");
  await frame
    .locator("#example-select")
    .locator("option")
    .first()
    .waitFor({ state: "attached" });
  assert.equal(await editor.inputValue(), source("incoming"));
  await assertRuns(frame, []);
  await page.setViewportSize({ width: 820, height: 900 });
  await frame.evaluate(() =>
    window.dispatchEvent(new window.Event("orientationchange")),
  );
  await editor.fill(source("edited"));
  await changeParameter(frame, 7);
  await frame.locator("#runtime-mode").selectOption("restart");
  await frame.getByRole("button", { name: "Reset Runtime" }).click();
  await run.evaluate((button) => button.click());
  await assertRuns(frame, []);

  await run.click();
  await assertRuns(frame, [["edited", 7]]);
  await changeParameter(frame, 7.5);
  const liveRuns = [
    ["edited", 7],
    ["edited", 7.5],
  ];
  await assertRuns(frame, liveRuns);
  await frame.evaluate(() => {
    const input = document.getElementById("param-frequency");
    input.value = "8";
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
    window.dispatchEvent(new window.Event("resize"));
    // Invalidate the queued work in the same event turn.
    const editor = document.getElementById("code-editor");
    editor.value = editor.value.replace('"edited"', '"replacement"');
    editor.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await assertRuns(frame, liveRuns);
  await run.evaluate((button) => {
    // A real click follows this pointer handler while the resize frame is queued.
    button.addEventListener(
      "pointerdown",
      () => {
        window.dispatchEvent(new window.Event("resize"));
      },
      { once: true },
    );
  });
  await run.click();
  await assertRuns(frame, [...liveRuns, ["replacement", 8]]);
}

async function activeFrame(page, path) {
  const embed = await page.locator("iframe").elementHandle();
  const frame = await embed.contentFrame();
  assert(frame);
  await frame.waitForURL(
    (url) => url.origin === rendererOrigin && url.pathname.includes(path),
  );
  return frame;
}

async function checkDraftControls(page, frame) {
  const selector = frame.locator("#example-select");
  const editor = frame.locator("#code-editor");
  await editor.fill(source("latest"));
  await page.getByRole("button", { name: "Copy link" }).click();
  await page
    .locator("#app-status")
    .filter({ hasText: "Link copied." })
    .waitFor();
  const copied = new URL(
    await page.evaluate(() => navigator.clipboard.readText()),
  );
  assert.equal(copied.origin, appOrigin);
  assert.equal(copied.searchParams.get("code"), source("latest"));
  assert.deepEqual(JSON.parse(copied.searchParams.get("params")), {
    frequency: 8,
    unused: 0,
  });
  assert.equal(copied.searchParams.get("mode"), "restart");
  assert.equal(copied.hash, "#draft");

  const dialog = page.getByRole("dialog", { name: "Switch sketches?" });
  await selector.selectOption("points-trail");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  assert.equal(await selector.inputValue(), "textured-box");
  assert.equal(await editor.inputValue(), source("latest"));
  await frame.locator("#example-select:focus").waitFor();
  await selector.selectOption("points-trail");
  await dialog.getByRole("button", { name: "Switch" }).click();
  await page.waitForURL(
    (url) => url.searchParams.get("example") === "points-trail",
  );
  await (await activeFrame(page, "/legacy-playground/"))
    .locator("#status")
    .filter({ hasText: "Live (continuous)" })
    .waitFor();

  await page.goBack();
  await page.waitForURL(
    (url) => url.searchParams.get("code") === source("latest"),
  );
  const restored = await activeFrame(page, "/legacy-playground/");
  await restored
    .locator("#status")
    .filter({ hasText: "Review the sketch" })
    .waitFor();
  assert.equal(
    await restored.locator("#code-editor").inputValue(),
    source("latest"),
  );
  assert.equal(await restored.locator("#param-frequency").inputValue(), "8");
  assert.equal(await restored.locator("#runtime-mode").inputValue(), "restart");
  await assertRuns(restored, []);
}

async function checkTransfer(page, mount) {
  const url = originalUrl(appOrigin, mount);
  url.pathname = `${mount}/playground/index.html`;
  url.searchParams.set("mode", "restart");
  assert.equal((await page.goto(url.href)).status(), 200);
  const current = await activeFrame(page, "/playground/");
  await current.locator("#legacy-link").click();
  await page
    .getByRole("dialog", { name: "Switch sketches?" })
    .getByRole("button", { name: "Switch", exact: true })
    .click();
  await page.waitForURL((url) => url.pathname.includes("/legacy-playground/"));
  const transferred = await activeFrame(page, "/legacy-playground/");
  await transferred
    .locator("#status")
    .filter({ hasText: "Review the sketch" })
    .waitFor();
  assert.equal(
    await transferred.locator("#code-editor").inputValue(),
    source("incoming"),
  );
  assert.equal(
    await transferred.locator("#runtime-mode").inputValue(),
    "restart",
  );
  assert.equal(await transferred.locator("#param-frequency").inputValue(), "4");
  const canonical = new URL(page.url());
  assert.equal(canonical.searchParams.get("code"), incomingCode);
  assert.equal(canonical.searchParams.get("params"), rawParams);
  assert.equal(canonical.hash, "#draft");
  await assertRuns(transferred, []);

  await transferred
    .locator("header")
    .getByRole("link", { name: "Examples", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Switch sketches?" })
    .getByRole("button", { name: "Switch", exact: true })
    .click();
  await page.waitForURL(
    new URL(`${mount}/legacy-playground/examples/index.html`, appOrigin).href,
  );
  assert.equal(await page.locator("iframe").count(), 0);
}

const browser = await chromium.launch({
  ...(process.env.TRIODE_BROWSER && { channel: process.env.TRIODE_BROWSER }),
});
const context = await browser.newContext({ reducedMotion: "no-preference" });
try {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: appOrigin,
  });
  await context.route("**/*", (route) => {
    const { origin } = new URL(route.request().url());
    return [appOrigin, rendererOrigin].includes(origin)
      ? route.continue()
      : route.abort();
  });
  for (const mount of mounts.length ? mounts : [""]) {
    const direct = await context.newPage();
    assert.equal(
      (await direct.goto(originalUrl(rendererOrigin, mount).href)).status(),
      200,
    );
    const link = direct.getByRole("link", { name: "Open in Triode" });
    await link.waitFor();
    const canonical = new URL(await link.getAttribute("href"));
    assert.equal(canonical.origin, appOrigin);
    assert.equal(canonical.searchParams.get("code"), incomingCode);
    assert.equal(canonical.searchParams.get("params"), rawParams);
    assert.equal(canonical.hash, "#draft");
    await checkGuard(direct.mainFrame(), direct);
    await direct.close();

    const framed = await context.newPage();
    assert.equal(
      (await framed.goto(originalUrl(appOrigin, mount).href)).status(),
      200,
    );
    const frame = await activeFrame(framed, "/legacy-playground/");
    await checkGuard(frame, framed);
    await checkDraftControls(framed, frame);
    await checkTransfer(framed, mount);
    await framed.close();
    console.log(
      `Original editor passed Run, Copy, switch, Back and transfer checks on ${mount || "/"} routes`,
    );
  }
} finally {
  await browser.close();
}

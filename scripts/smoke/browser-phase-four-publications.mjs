import assert from "node:assert/strict";
import { chromium } from "playwright";
import { expect } from "playwright/test";
import { startPhaseTwoSite } from "../site/serve-phase-two-site.mjs";
import { makeAccountsFixture } from "./fixtures/phase-two-accounts.mjs";

const fixture = await makeAccountsFixture({ withMaintainer: true });
const site = await startPhaseTwoSite(fixture);
const browser = await chromium.launch({
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const root = site.appOrigin;
const marker = "phaseFourPublishedRan";
const source = `solid(0.7, 0.2, 0.1).out(o0);\nrender(o0);\nglobalThis.${marker} = true;\n`;
const title = "Fork of Textured Box";
const button = (page, name) => page.getByRole("button", { name, exact: true });
const renderer = (page) => page.frameLocator("#app-main iframe");
const editor = (page) => renderer(page).getByLabel("Scene cue");
const get = (context, path) => context.request.get(new URL(path, root).href);

async function json(context, path) {
  const response = await get(context, path);
  assert.equal(response.status(), 200, path);
  return response.json();
}

async function installProvider(context, subject, result = () => ({})) {
  await context.route(
    /^https:\/\/github\.com\/login\/oauth\/authorize\?/,
    (route) =>
      route.fulfill({
        status: 302,
        headers: {
          Location: fixture.callback(route.request().url(), {
            subject,
            ...result(),
          }).href,
        },
      }),
  );
}

async function authorize(page, action) {
  await button(page, action).click();
  await button(page, "Continue with GitHub").click();
}

async function runState(page, ran) {
  await expect
    .poll(() =>
      editor(page).evaluate(
        (element, key) => Boolean(element.ownerDocument.defaultView[key]),
        marker,
      ),
    )
    .toBe(ran);
}

async function publish(page, saved, { reusedRun = false } = {}) {
  if (!reusedRun) await editor(page).press("Control+Shift+Enter");
  await button(page, "Publish sketch").click();
  const dialog = page.getByRole("dialog", { name: "Publish sketch" });
  await expect(
    dialog.getByText(saved.revisionId.slice(0, 12), { exact: false }),
  ).toBeVisible();
  await expect(
    dialog
      .getByRole("link", { name: saved.attribution.license.name, exact: true })
      .first(),
  ).toBeVisible();
  await expect(
    dialog.getByRole("link", { name: saved.attribution.title, exact: true }),
  ).toBeVisible();
  await expect(button(dialog, "Publish")).toBeDisabled();
  await button(dialog, "Capture preview").click();
  await expect(button(dialog, "Publish")).toBeEnabled({ timeout: 15000 });
  const resultPromise = page.waitForResponse(
    (response) =>
      response.url().endsWith("/publication") &&
      response.request().method() === "POST",
  );
  await button(dialog, "Publish").click();
  const response = await resultPromise;
  assert.ok(response.ok(), await response.text());
  return (await response.json()).publication;
}

try {
  const owner = await browser.newContext({
    viewport: { width: 1440, height: 980 },
  });
  await installProvider(owner, 101);
  const ownerPage = await owner.newPage();
  const errors = [];
  ownerPage.on("pageerror", (error) => errors.push(error.message));
  const example =
    "/playground/index.html?example=textured-box-jsx&backend=webgl2";
  await ownerPage.goto(root + example);
  await editor(ownerPage).waitFor();
  await authorize(ownerPage, "Fork");
  await ownerPage.waitForURL((url) => url.searchParams.has("sketch"));
  const privateHref = ownerPage.url();
  const privateApi =
    "/api/sketches/" + new URL(privateHref).searchParams.get("sketch");
  const original = (await json(owner, privateApi)).sketch;
  assert.equal(original.title, title);
  await editor(ownerPage).fill(source);
  const savedResponse = ownerPage.waitForResponse(
    (response) =>
      response.url().endsWith(privateApi) &&
      response.request().method() === "PUT" &&
      response.ok(),
  );
  await button(ownerPage, "Save draft").click();
  const saved = (await (await savedResponse).json()).sketch;
  assert.equal(saved.snapshot.source, source);
  const published = await publish(ownerPage, saved);
  assert.equal(published.revisionId, saved.revisionId);
  const path = "/s/" + published.id;
  const detailApi = "/api/publications/" + published.id;
  const guest = await browser.newContext({
    viewport: { width: 1440, height: 980 },
  });
  const guestPage = await guest.newPage();
  guestPage.on("pageerror", (error) => errors.push(error.message));
  await guestPage.goto(root + "/?backend=webgl2");
  const card = guestPage.locator(`[data-sketch="${published.id}"]`);
  await expect(card).toContainText("By Fixture 101");
  await expect(button(card, "Heart " + title)).toHaveText("♡ 0");
  assert.equal(
    await card.locator("img").getAttribute("src"),
    published.previewUrl,
  );
  await expect
    .poll(() => card.locator("img").evaluate((image) => image.naturalWidth))
    .toBeGreaterThan(0);
  await card.getByRole("link", { name: title, exact: true }).click();
  assert.equal(new URL(guestPage.url()).pathname, path);
  const detail = (await json(guest, detailApi)).publication;
  assert.deepEqual(detail.snapshot, saved.snapshot);
  assert.deepEqual(detail.attribution, original.attribution);
  assert.deepEqual(detail.license, saved.attribution.license);
  await expect(
    guestPage.getByRole("heading", { name: title, exact: true }),
  ).toBeVisible();
  await expect(
    guestPage
      .getByRole("link", { name: detail.license.name, exact: true })
      .first(),
  ).toBeVisible();
  await expect(
    guestPage.getByRole("link", {
      name: detail.attribution.title,
      exact: true,
    }),
  ).toBeVisible();
  await expect(editor(guestPage)).toHaveValue(source);
  await runState(guestPage, false);
  await button(renderer(guestPage), "Run whole sketch").click();
  await runState(guestPage, true);
  assert.deepEqual(errors, []);
  console.log(
    "Owner published a pinned saved revision with its credits, license, and captured JPEG. A signed-out desktop visitor found it, opened the stable link, and ran it explicitly.",
  );
} finally {
  await browser.close();
  await site.stop();
  fixture.close();
}

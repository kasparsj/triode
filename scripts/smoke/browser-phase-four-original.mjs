import assert from "node:assert/strict";
import { chromium } from "playwright";
import { expect } from "playwright/test";
import { startPhaseTwoSite } from "../site/serve-phase-two-site.mjs";
import { makeAccountsFixture } from "./fixtures/phase-two-accounts.mjs";

const fixture = await makeAccountsFixture();
const site = await startPhaseTwoSite(fixture);
const browser = await chromium.launch({
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const source = [
  "globalThis.phaseFourOriginalRan = true;",
  "solid(0.8, 0.1, 0.2).out(o0);",
  "render(o0);",
].join("\n");
const example = "/legacy-playground/playground/index.html?example=textured-box";
const button = (scope, name) =>
  scope.getByRole("button", { name, exact: true });
const renderer = (page) => page.frameLocator("#app-main iframe");
const editor = (page) => renderer(page).locator("#code-editor");
const dialog = (page, name) => page.getByRole("dialog", { name });
const ran = (page) =>
  editor(page).evaluate((element) =>
    Boolean(element.ownerDocument.defaultView.phaseFourOriginalRan),
  );

try {
  const owner = await browser.newContext({
    viewport: { width: 1440, height: 980 },
  });
  await owner.route(
    /^https:\/\/github\.com\/login\/oauth\/authorize\?/,
    (route) =>
      route.fulfill({
        status: 302,
        headers: { Location: fixture.callback(route.request().url()).href },
      }),
  );
  const author = await owner.newPage();
  await author.goto(site.appOrigin + example);
  await editor(author).fill(source);
  await button(author, "Fork").click();
  await button(author, "Continue with GitHub").click();
  await author.waitForURL((url) => url.searchParams.has("sketch"));
  await expect(editor(author)).toHaveValue(source);
  expect(await ran(author)).toBe(false);

  await button(author, "Publish sketch").click();
  const publish = dialog(author, "Publish sketch");
  await button(publish, "Capture preview").click();
  await expect(publish.getByRole("status")).toContainText("Could not capture");
  await expect(button(publish, "Publish")).toBeDisabled();
  await button(publish, "Close").click();
  await button(renderer(author), "Run").click();
  await expect.poll(() => ran(author)).toBe(true);

  await button(author, "Publish sketch").click();
  await button(publish, "Capture preview").click();
  await expect(button(publish, "Publish")).toBeEnabled();
  const publishPath = new URL(author.url());
  const publishEndpoint =
    site.appOrigin +
    "/api/sketches/" +
    publishPath.searchParams.get("sketch") +
    "/publication";
  let firstRequestId;
  await author.route(publishEndpoint, async (route) => {
    const requestId = route.request().postDataJSON().requestId;
    if (firstRequestId) {
      assert.equal(requestId, firstRequestId);
      await route.continue();
      return;
    }
    firstRequestId = requestId;
    const response = await route.fetch();
    assert.equal(response.status(), 201);
    await route.fulfill({ status: 503 });
  });
  await button(publish, "Publish").click();
  await expect(publish.getByRole("status")).toContainText("Could not publish");
  await button(publish, "Publish").click();
  const published = dialog(author, "Published sketch");
  const href = new URL(
    await published
      .getByRole("link", { name: "Open published sketch" })
      .getAttribute("href"),
    site.appOrigin,
  );
  assert.equal(href.origin, site.appOrigin);
  assert.match(href.pathname, /^\/s\/p-[a-f0-9]{16}$/);

  const guest = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    deviceScaleFactor: 1,
    hasTouch: true,
  });
  const visitor = await guest.newPage();
  await visitor.goto(href.href);
  await expect(editor(visitor)).toHaveValue(source);
  expect(await ran(visitor)).toBe(false);
  const still = visitor.locator('img[src$="/preview"]');
  await expect
    .poll(() => still.evaluate((image) => image.naturalWidth))
    .toBeGreaterThan(0);
  const [red, green, blue] = await still.evaluate((image) => {
    const canvas = image.ownerDocument.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0, 1, 1);
    return [...context.getImageData(0, 0, 1, 1).data];
  });
  assert.ok(
    red > 80 && red > green * 2 && red > blue * 2,
    `Unexpected preview pixel: ${red},${green},${blue}`,
  );
  await button(renderer(visitor), "Run").click();
  await expect.poll(() => ran(visitor)).toBe(true);
  console.log(
    "Original: no capture before Run, publish recovered after a lost response, captured nonblank authored color, and a signed-out mobile viewport ran the pinned source only on request.",
  );
} finally {
  await browser.close();
  await site.stop();
  fixture.close();
}

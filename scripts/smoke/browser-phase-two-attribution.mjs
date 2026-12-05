import assert from "node:assert/strict";
import { chromium } from "playwright";
import { startPhaseTwoSite } from "../site/serve-phase-two-site.mjs";

const site = await startPhaseTwoSite();
const { appOrigin, rendererOrigin } = site;
const upstream =
  "https://github.com/mrdoob/three.js/blob/181e04eea8b569dc09048f9dc644310ed6b745a6/examples/webgl_points_waves.html";
const archiveRevision = "d8a4d2c56928e287ae580e32d1c45dcb357a039c";
const repository = "https://github.com/kasparsj/triode";
const archiveTree = `${repository}/tree/${archiveRevision}`;
const archiveSource = `${repository}/blob/${archiveRevision}/examples/box.js`;
const archiveLicense = `${repository}/blob/${archiveRevision}/LICENSE`;
const demoSource = `${repository}/blob/main/examples/box.js`;
const fixtures = new Set([
  upstream,
  archiveTree,
  archiveSource,
  archiveLicense,
  demoSource,
]);
const mount = "/triode/docs/latest";
const trial = new URL(
  `${mount}/playground/index.html?example=points-waves-jsx`,
  appOrigin,
);
let browser;
try {
  browser = await chromium.launch({
    args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  });
  const context = await browser.newContext({ reducedMotion: "reduce" });
  const outboundRequests = [];
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if ([appOrigin, rendererOrigin].includes(url.origin))
      return route.continue();
    if (fixtures.has(url.href)) {
      outboundRequests.push(url.href);
      return route.fulfill({
        contentType: "text/html",
        body: "<title>Upstream source fixture</title>",
      });
    }
    return route.abort();
  });
  const page = await context.newPage();
  assert.equal((await page.goto(trial.href)).status(), 200);
  const renderer = page.frameLocator("#app-main iframe");
  const dialog = page.getByRole("dialog", { name: "Open source or license" });
  const link = dialog.getByRole("link");
  const openResource = async (label, url, surface = renderer) => {
    await surface.getByRole("link", { name: label, exact: true }).click();
    await dialog.waitFor();
    assert.equal(await link.getAttribute("href"), url);
    const [popup] = await Promise.all([
      page.waitForEvent("popup"),
      link.click(),
    ]);
    await popup.waitForURL(url);
    return popup;
  };
  const license = await openResource(
    "MIT license",
    `${appOrigin}${mount}/assets/licenses/threejs-r157.txt`,
  );
  assert.match(await license.locator("body").textContent(), /The MIT License/);
  await license.close();
  await dialog.getByRole("button", { name: "Close" }).click();

  const checkFixture = async (label, url, surface) => {
    const source = await openResource(label, url, surface);
    assert.equal(await source.title(), "Upstream source fixture");
    await source.close();
    await dialog.getByRole("button", { name: "Close" }).click();
  };
  await checkFixture("Original Three.js source", upstream);
  assert.equal(page.url(), trial.href);
  assert.equal(
    new URL(await page.locator("iframe").getAttribute("src")).origin,
    rendererOrigin,
  );

  const upstreamLink = renderer.getByRole("link", {
    name: "Original Three.js source",
    exact: true,
  });
  await upstreamLink.evaluate((anchor) => {
    anchor.href += "?extra=unlisted";
  });
  await upstreamLink.click();
  // Wait for the frame's bridge message to reach the app.
  await page.waitForTimeout(100);
  assert.equal(await dialog.isVisible(), false);
  assert.deepEqual(outboundRequests, [upstream]);
  assert.equal(page.url(), trial.href);
  const archive = new URL(`${mount}/archive/archive-box/index.html`, appOrigin);
  assert.equal((await page.goto(archive.href)).status(), 200);
  await checkFixture("Original source", archiveSource);
  await checkFixture("Archive revision d8a4d2c", archiveTree);
  await checkFixture("AGPL-3.0-only", archiveLicense);
  await renderer.getByRole("button", { name: "Play preview" }).click();
  await checkFixture(
    "View Source",
    demoSource,
    renderer.frameLocator(".sketch-stage iframe"),
  );
  assert.equal(page.url(), archive.href);

  const demo = new URL(
    `${mount}/legacy-playground/examples/box.html`,
    appOrigin,
  );
  assert.equal((await page.goto(demo.href)).status(), 200);
  await checkFixture("View Source", demoSource);
  assert.equal(page.url(), demo.href);

  const original = new URL(
    `${mount}/legacy-playground/playground/index.html?mode=continuous`,
    appOrigin,
  );
  assert.equal((await page.goto(original.href)).status(), 200);
  await checkFixture(repository, archiveTree);
  assert.equal(page.url(), original.href);
  assert.deepEqual(outboundRequests, [
    upstream,
    archiveSource,
    archiveTree,
    archiveLicense,
    demoSource,
    demoSource,
    archiveTree,
  ]);
  console.log(
    "App attribution passed for current, archive viewer, nested and direct demo, and original editor.",
  );
} finally {
  await browser?.close();
  await site.stop();
}

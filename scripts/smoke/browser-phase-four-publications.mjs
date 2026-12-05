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

function writeResponse(page, path, method) {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === path &&
      response.request().method() === method,
  );
}

async function saveDraft(page, path, code) {
  await editor(page).fill(code);
  const saving = writeResponse(page, path, "PUT");
  await button(page, "Save draft").click();
  const response = await saving;
  assert.ok(response.ok(), await response.text());
  const { sketch } = await response.json();
  assert.equal(sketch.snapshot.source, code);
  return sketch;
}

async function publish(page, saved) {
  await button(renderer(page), "Run whole sketch").click();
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
  const { publication } = await response.json();
  const publishedDialog = page.getByRole("dialog", {
    name: "Published sketch",
  });
  await expect(
    publishedDialog.getByRole("link", { name: "Open published sketch" }),
  ).toHaveAttribute("href", root + "/s/" + publication.id);
  await button(publishedDialog, "Close").click();
  return publication;
}

async function withdrawn(context, page, publication) {
  const list = (await json(context, "/api/publications")).publications;
  assert.ok(!list.some(({ id }) => id === publication.id));
  assert.equal(
    (await get(context, "/api/publications/" + publication.id)).status(),
    404,
  );
  assert.equal((await get(context, publication.previewUrl)).status(), 404);
  const response = await page.goto(root + "/s/" + publication.id);
  assert.equal(response.status(), 404);
  await expect(
    page.getByRole("heading", { name: "This sketch is unavailable" }),
  ).toBeVisible();
  await expect(page.locator("iframe")).toHaveCount(0);
  await page.goto(root);
  await expect(page.locator(`[data-sketch="${publication.id}"]`)).toHaveCount(
    0,
  );
}

async function checkCreditChain(owner, phone, publication, bytes) {
  const { csrf } = await json(owner, "/api/me");
  const headers = { Origin: root, "X-CSRF-Token": csrf };
  const titlePrefix =
    "A long local source title for checking credits on a phone";
  let parent = publication;
  for (let generation = 1; generation <= 6; generation++) {
    const savedFork = await owner.request.post(root + "/api/sketches", {
      headers,
      data: {
        requestId: globalThis.crypto.randomUUID(),
        title: titlePrefix + " " + generation,
        fork: true,
        publicationId: parent.id,
        baseRevisionId: parent.baseRevisionId,
      },
    });
    assert.ok(savedFork.ok(), await savedFork.text());
    const { sketch } = await savedFork.json();
    const publish = await owner.request.post(
      root + "/api/sketches/" + sketch.id + "/publication",
      {
        headers,
        data: {
          requestId: globalThis.crypto.randomUUID(),
          revisionId: sketch.revisionId,
          preview: "data:image/jpeg;base64," + bytes.toString("base64"),
        },
      },
    );
    assert.ok(publish.ok(), await publish.text());
    const { publication: release } = await publish.json();
    parent = (await json(owner, "/api/publications/" + release.id)).publication;
  }
  await phone.goto(root + "/s/" + parent.id + "?backend=webgl2");
  await expect(
    phone.getByRole("link", { name: titlePrefix + " 5", exact: true }),
  ).toBeVisible();
  const credits = phone.locator(".app-publication details");
  const ancestor = credits.getByRole("link", {
    name: "Textured Box",
    exact: true,
  });
  await expect(ancestor).toBeHidden();
  await credits.locator("summary").tap();
  await expect(ancestor).toBeVisible();
  await runState(phone, false);
  await button(renderer(phone), "Run whole sketch").tap();
  await runState(phone, true);
  console.log(
    "The phone viewport kept Run usable with six generations of source credits, including the original credit.",
  );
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
  const saved = await saveDraft(ownerPage, privateApi, source);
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
  console.log(
    "Owner published a pinned saved revision with its credits, license, and captured JPEG. A signed-out desktop visitor found it, opened the stable link, and ran it explicitly.",
  );

  const bytes = await (await get(guest, published.previewUrl)).body();
  const writeCheckpoint = writeResponse(
    ownerPage,
    privateApi + "/checkpoints",
    "POST",
  );
  await button(ownerPage, "Save checkpoint").click();
  assert.ok((await writeCheckpoint).ok());
  const checkpointList = (await json(owner, privateApi + "/checkpoints"))
    .checkpoints;
  assert.equal(checkpointList.length, 1);
  const later = await saveDraft(
    ownerPage,
    privateApi,
    source.replace("0.7, 0.2, 0.1", "0.1, 0.7, 0.2"),
  );
  assert.notEqual(later.revisionId, saved.revisionId);
  assert.deepEqual((await json(guest, detailApi)).publication, detail);
  assert.deepEqual(
    await (await get(guest, published.previewUrl)).body(),
    bytes,
  );
  console.log(
    "The owner's later private save left the published code, metadata and preview bytes unchanged.",
  );

  const mobile = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 1,
  });
  const phone = await mobile.newPage();
  phone.on("pageerror", (error) => errors.push(error.message));
  await phone.goto(root + "/?backend=webgl2");
  const mobileCard = phone.locator(`[data-sketch="${published.id}"]`);
  await expect(mobileCard).toContainText("By Fixture 101");
  await expect
    .poll(() =>
      mobileCard.locator("img").evaluate((image) => image.naturalWidth),
    )
    .toBeGreaterThan(0);
  await mobileCard.getByRole("link", { name: title, exact: true }).tap();
  await expect(editor(phone)).toHaveValue(source);
  await runState(phone, false);
  await button(renderer(phone), "Run whole sketch").tap();
  await runState(phone, true);
  assert.ok(
    await phone.evaluate(
      () => document.documentElement.scrollWidth <= globalThis.innerWidth,
    ),
  );
  if (process.env.PHASE_FOUR_EVIDENCE) {
    await phone.screenshot({
      path: process.env.PHASE_FOUR_EVIDENCE + "/mobile-published.png",
    });
    await guestPage.screenshot({
      path: process.env.PHASE_FOUR_EVIDENCE + "/desktop-published.png",
    });
  }
  console.log(
    "The signed-out mobile viewport loaded the gallery preview and explicitly ran the pinned code.",
  );

  let cancel = true;
  await installProvider(guest, 202, () => ({ cancel }));
  await guestPage.goto(root + "/?q=Textured+Box&backend=webgl2");
  const galleryHeart = button(card, "Heart " + title);
  await galleryHeart.click();
  await button(guestPage, "Continue with GitHub").click();
  await expect(guestPage.locator("#account-toolbar [role=status]")).toHaveText(
    "Sign-in canceled.",
  );
  await expect(galleryHeart).toHaveText("♡ 0");
  cancel = false;
  await galleryHeart.click();
  await button(guestPage, "Continue with GitHub").click();
  await expect(galleryHeart).toHaveText("♥ 1");
  assert.equal(new URL(guestPage.url()).searchParams.get("q"), "Textured Box");
  let releaseHeartRead;
  const holdHeartRead = new Promise((resolve) => {
    releaseHeartRead = resolve;
  });
  const heartUrl = root + detailApi + "/heart";
  const delayHeartRead = async (route) => {
    if (route.request().method() === "GET") await holdHeartRead;
    await route.continue();
  };
  await guestPage.route(heartUrl, delayHeartRead);
  await card.getByRole("link", { name: title, exact: true }).click();
  const detailHeart = button(guestPage, "Heart " + title);
  try {
    await expect(detailHeart).toBeDisabled();
  } finally {
    releaseHeartRead();
  }
  await expect(detailHeart).toHaveText("♥ 1");
  await guestPage.unroute(heartUrl, delayHeartRead);
  await detailHeart.click();
  await expect(detailHeart).toHaveText("♡ 0");
  await guestPage.reload();
  await expect(detailHeart).toHaveText("♡ 0");
  console.log(
    "Guest Heart canceled cleanly, returned to the same gallery search after sign-in, and matched the reversible detail count.",
  );

  const visitor = await browser.newContext();
  await installProvider(visitor, 202);
  const visitorPage = await visitor.newPage();
  visitorPage.on("pageerror", (error) => errors.push(error.message));
  await visitorPage.goto(root + path + "?backend=webgl2");
  const edited = source + "\n// Visitor edits stay in the fork.";
  await editor(visitorPage).fill(edited);
  await authorize(visitorPage, "Fork");
  await visitorPage.waitForURL((url) => url.searchParams.has("sketch"));
  await expect(editor(visitorPage)).toHaveValue(edited);
  await runState(visitorPage, false);
  const forkApi =
    "/api/sketches/" + new URL(visitorPage.url()).searchParams.get("sketch");
  const { sketch: fork } = await json(visitor, forkApi);
  assert.equal(fork.snapshot.source, edited);
  assert.equal(fork.attribution.revisionId, saved.revisionId);
  assert.equal(fork.attribution.publicationId, published.id);
  assert.equal(fork.attribution.author, detail.author);
  assert.deepEqual(fork.attribution.license, detail.license);
  assert.deepEqual(fork.attribution.sourceAttribution, detail.attribution);
  assert.equal((await get(owner, forkApi)).status(), 404);
  assert.equal((await get(visitor, privateApi)).status(), 404);
  assert.equal((await get(mobile, privateApi + "/checkpoints")).status(), 401);
  assert.equal(
    (await visitor.request.get(site.rendererOrigin + detailApi)).status(),
    404,
  );
  assert.deepEqual(
    (await json(mobile, detailApi)).publication.snapshot,
    saved.snapshot,
  );
  console.log(
    "Guest Fork returned through sign-in with edited code and the pinned publication and upstream credits; each draft remained private.",
  );

  await checkCreditChain(owner, phone, detail, bytes);
  await button(ownerPage, "Publish sketch").click();
  const withdrawing = writeResponse(
    ownerPage,
    privateApi + "/publication",
    "DELETE",
  );
  await button(
    ownerPage.getByRole("dialog", { name: "Published sketch" }),
    "Unpublish",
  ).click();
  assert.ok((await withdrawing).ok());
  await withdrawn(mobile, phone, published);
  assert.equal(
    (await json(owner, privateApi)).sketch.revisionId,
    later.revisionId,
  );
  assert.deepEqual(
    (await json(owner, privateApi + "/checkpoints")).checkpoints,
    checkpointList,
  );

  await button(ownerPage, "Publish sketch").click();
  const captureDialog = ownerPage.getByRole("dialog", {
    name: "Publish sketch",
  });
  await button(captureDialog, "Capture preview").click();
  await expect(captureDialog.getByRole("status")).toContainText(
    "Could not capture",
  );
  await expect(button(captureDialog, "Publish")).toBeDisabled();
  await button(captureDialog, "Close").click();
  const reported = await publish(ownerPage, later);
  assert.notEqual(reported.id, published.id);
  assert.notDeepEqual(
    await (await get(mobile, reported.previewUrl)).body(),
    bytes,
  );
  await phone.goto(root + "/s/" + reported.id + "?backend=webgl2");
  await button(phone, "Report sketch").tap();
  const reason = "Synthetic visitor report for moderation";
  await phone.getByLabel("Reason for reporting").fill(reason);
  await button(phone, "Send report").tap();
  await expect(
    phone.getByRole("dialog", { name: "Report sketch" }).getByRole("status"),
  ).toHaveText("Report received. A maintainer will review it.");
  assert.equal((await get(visitor, "/api/moderation/reports")).status(), 403);
  const maintainer = await browser.newContext();
  await installProvider(maintainer, 303);
  const review = await maintainer.newPage();
  await review.goto(root);
  await authorize(review, "Sign in");
  await button(review, "Review reports").click();
  await expect(review.getByText(reason, { exact: true })).toBeVisible();
  await button(review, "Remove sketch").click();
  await button(review, "Confirm removal").click();
  await expect(
    review.getByText("Published sketch removed.", { exact: true }),
  ).toBeVisible();
  await withdrawn(mobile, phone, reported);
  assert.equal(
    (await json(owner, privateApi)).sketch.revisionId,
    later.revisionId,
  );
  assert.deepEqual(
    (await json(owner, privateApi + "/checkpoints")).checkpoints,
    checkpointList,
  );
  assert.deepEqual((await json(visitor, forkApi)).sketch, fork);
  await phone.route(root + "/api/publications", (route) =>
    route.fulfill({ status: 503 }),
  );
  await phone.reload();
  await expect(
    phone.getByText("Published sketches are unavailable. Reload to try again."),
  ).toBeVisible();
  await expect(
    phone.getByRole("link", { name: "Textured Box", exact: true }),
  ).toBeVisible();
  assert.deepEqual(errors, []);
  console.log(
    "Owner unpublish and maintainer removal both withdrew gallery, public link, API and preview; the owner draft, checkpoint and visitor fork survived.",
  );
} finally {
  await browser.close();
  await site.stop();
  fixture.close();
}

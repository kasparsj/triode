import assert from "node:assert/strict";
import { chromium } from "playwright";
import { startPhaseTwoSite } from "../site/serve-phase-two-site.mjs";
import { makeAccountsFixture } from "./fixtures/phase-two-accounts.mjs";
import { unpackDraftUrl } from "../../site/static/phase-two-bridge.js";

const fixture = await makeAccountsFixture();
const site = await startPhaseTwoSite(fixture);
const browser = await chromium.launch({
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const id = "textured-box-jsx";
const markup =
  "globalThis.phaseTwoAccountCue = true;\nsolid(0.5).out(o1); render(o1);";
const card = (page) => page.locator(`article[data-sketch="${id}"]`);
const cardHeart = (page) => card(page).getByRole("button", { name: /^Heart / });
const detailHeart = (page) =>
  page.locator("#account-toolbar").getByRole("button", { name: /^Heart / });
const editor = (page) =>
  page.frameLocator("#app-main iframe").getByLabel("Scene cue");
const accountStatus = (page, message) =>
  page.locator("#account-toolbar [role=status]").filter({ hasText: message });
const providerUrl = /^https:\/\/github\.com\/login\/oauth\/authorize\?/;
const galleryPath = "/triode/docs/latest/";
let outcome = "cancel";

async function enterProvider(page, heart) {
  await heart.click();
  const chooser = page.getByRole("dialog");
  await chooser.getByRole("button", { name: "Continue with GitHub" }).click();
}

async function completeReturn(page, heart, result) {
  await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/auth/callback/github" &&
        response.status() === 303,
    ),
    enterProvider(page, heart),
  ]);
  await accountStatus(page, result).waitFor();
}

async function assertMembership(page, count, selected) {
  const response = await page.request.get(site.appOrigin + "/api/hearts/" + id);
  assert.equal(response.status(), 200);
  assert.deepEqual(await response.json(), { count, selected });
}

try {
  const context = await browser.newContext({
    viewport: { width: 1260, height: 900 },
  });
  await context.route(providerUrl, async (route) => {
    if (outcome === "back") {
      await route.fulfill({
        contentType: "text/html",
        body: "<p>Choose an account</p>",
      });
      return;
    }
    const callback = fixture.callback(route.request().url(), {
      cancel: outcome === "cancel",
    });
    if (outcome === "mismatch")
      callback.searchParams.set("state", "x".repeat(43));
    if (outcome === "failed")
      callback.searchParams.set("code", "fixture_invalid");
    if (outcome === "expired") fixture.advance(11 * 60 * 1000);
    await route.fulfill({ status: 302, headers: { Location: callback.href } });
  });

  const page = await context.newPage();
  const gallery = new URL(galleryPath, site.appOrigin);
  gallery.searchParams.set("q", "Textured Box");
  gallery.searchParams.set("backend", "webgl2");
  assert.equal((await page.goto(gallery.href)).status(), 200);
  const gallerySearch = () => page.locator(".sketch-search input[name=q]");
  await gallerySearch().fill("textured box");
  await completeReturn(page, cardHeart(page), "Sign-in canceled.");
  assert.equal(await gallerySearch().inputValue(), "textured box");
  await assertMembership(page, 0, false);

  outcome = "success";
  await completeReturn(page, cardHeart(page), "Signed in.");
  assert.equal(new URL(page.url()).pathname, galleryPath);
  assert.equal(await gallerySearch().inputValue(), "textured box");
  assert.equal(await cardHeart(page).getAttribute("aria-pressed"), "true");
  await assertMembership(page, 1, true);
  await page.reload();
  await cardHeart(page).filter({ hasText: "♥ 1" }).waitFor();

  await card(page).getByRole("link").click();
  await detailHeart(page).filter({ hasText: "♥ 1" }).waitFor();
  await detailHeart(page).click();
  await detailHeart(page).filter({ hasText: "♡ 0" }).waitFor();
  await assertMembership(page, 0, false);
  await page.reload();
  await detailHeart(page).filter({ hasText: "♡ 0" }).waitFor();

  await page.getByRole("button", { name: "Profile", exact: true }).click();
  const profile = page.getByRole("dialog", { name: "Profile" });
  await profile.getByLabel("Display name").fill("Local profile");
  await profile.getByRole("button", { name: "Save" }).click();
  await accountStatus(page, "Profile saved.").waitFor();
  await page.getByRole("button", { name: "Profile", exact: true }).click();
  assert.equal(
    await profile.getByLabel("Display name").inputValue(),
    "Local profile",
  );
  await profile.getByRole("button", { name: "Sign out" }).click();
  await accountStatus(page, "Signed out.").waitFor();

  const assertRestored = async (source) => {
    await page
      .frameLocator("#app-main iframe")
      .locator("#status")
      .filter({ hasText: "Run to apply it." })
      .waitFor();
    assert.equal(await editor(page).inputValue(), source);
    assert.equal(
      await editor(page).evaluate((element) =>
        Boolean(element.ownerDocument.defaultView.phaseTwoAccountCue),
      ),
      false,
    );
    assert.equal(unpackDraftUrl(page.url()).searchParams.get("code"), source);
    assert.equal(new URL(page.url()).searchParams.get("example"), id);
  };

  let source = markup;
  await editor(page).fill(source);
  outcome = "cancel";
  await completeReturn(page, detailHeart(page), "Sign-in canceled.");
  await assertRestored(source);
  await assertMembership(page, 0, false);

  source += "\n// provider failure checkpoint";
  await editor(page).fill(source);
  outcome = "failed";
  await completeReturn(page, detailHeart(page), "Sign-in failed.");
  await assertRestored(source);
  await assertMembership(page, 0, false);

  source += "\n// mismatch checkpoint";
  await editor(page).fill(source);
  outcome = "mismatch";
  await completeReturn(page, detailHeart(page), "Sign-in canceled.");
  await assertRestored(source);
  await assertMembership(page, 0, false);

  source += "\n// expired checkpoint";
  await editor(page).fill(source);
  outcome = "expired";
  await completeReturn(page, detailHeart(page), "Sign-in canceled.");
  await assertRestored(source);
  await assertMembership(page, 0, false);

  source += "\n// browser Back checkpoint";
  await editor(page).fill(source);
  outcome = "back";
  await enterProvider(page, detailHeart(page));
  await page.waitForURL(providerUrl);
  await page.goBack();
  await accountStatus(page, "Sign-in canceled.").waitFor();
  await assertRestored(source);
  await assertMembership(page, 0, false);

  source += "\n// changed while sign-in settles";
  await editor(page).fill(source);
  outcome = "success";
  let releaseProfile;
  const profileHold = new Promise((resolve) => {
    releaseProfile = resolve;
  });
  const meUrl = site.appOrigin + "/api/me";
  await context.route(meUrl, async (route) => {
    await profileHold;
    await route.continue();
  });
  await Promise.all([
    page.waitForRequest(meUrl),
    enterProvider(page, detailHeart(page)),
  ]);
  await assertRestored(source);
  const changedAfterReturn = source + "\n// last keystroke on return";
  await editor(page).fill(changedAfterReturn);
  await page.waitForURL(
    (url) =>
      unpackDraftUrl(url)?.searchParams.get("code") === changedAfterReturn,
  );
  releaseProfile();
  await accountStatus(page, "Your draft changed during sign-in.").waitFor();
  await context.unroute(meUrl);
  await assertMembership(page, 0, false);
  await page.getByRole("button", { name: "Profile", exact: true }).click();
  await profile.getByRole("button", { name: "Sign out" }).click();
  await accountStatus(page, "Signed out.").waitFor();

  source += "\n" + "// successful checkpoint &?# λ 🌱\n".repeat(1100);
  await editor(page).evaluate((field, value) => {
    field.value = value;
    field.dispatchEvent(new window.Event("input", { bubbles: true }));
  }, source);
  outcome = "success";
  let releaseResume;
  const resumeHold = new Promise((resolve) => {
    releaseResume = resolve;
  });
  let resumeRequest;
  const resuming = new Promise((resolve) => {
    resumeRequest = resolve;
  });
  await context.route(site.appOrigin + "/api/auth/resume", async (route) => {
    resumeRequest();
    await resumeHold;
    await route.continue();
  });
  await enterProvider(page, detailHeart(page));
  await resuming;
  await assertRestored(source);
  assert.equal(await detailHeart(page).isDisabled(), true);
  releaseResume();
  await accountStatus(page, "Signed in.").waitFor();
  await assertRestored(source);
  await assertMembership(page, 1, true);
  await detailHeart(page).click();
  await detailHeart(page).filter({ hasText: "♡ 0" }).waitFor();
  await assertMembership(page, 0, false);
  await detailHeart(page).click();
  await detailHeart(page).filter({ hasText: "♥ 1" }).waitFor();
  await page.reload();
  await detailHeart(page).filter({ hasText: "♥ 1" }).waitFor();

  await page.goto(site.appOrigin + "/docs/v1.0.0/index.html?q=textured+box");
  await cardHeart(page).filter({ hasText: "♥ 1" }).waitFor();

  await cardHeart(page).click();
  await cardHeart(page).filter({ hasText: "♡ 0" }).waitFor();
  let release;
  const hold = new Promise((resolve) => {
    release = resolve;
  });
  const heartUrl = site.appOrigin + "/api/hearts/" + id;
  let writeStatus;
  const written = new Promise((resolve) => {
    writeStatus = resolve;
  });
  await context.route(heartUrl, async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    const response = await route.fetch();
    writeStatus(response.status());
    await hold;
    await route.fulfill({ response });
  });
  await cardHeart(page).click();
  assert.equal(await written, 200);
  await page.getByRole("button", { name: "Profile", exact: true }).click();
  await profile.getByRole("button", { name: "Sign out" }).click();
  await accountStatus(page, "Signed out.").waitFor();
  const lateResponse = page.waitForResponse(
    (response) =>
      response.url() === heartUrl && response.request().method() === "PUT",
  );
  release();
  await lateResponse;
  await cardHeart(page).filter({ hasText: "♡ 1" }).waitFor();
  assert.equal(await cardHeart(page).getAttribute("aria-pressed"), "false");
  await assertMembership(page, 1, false);
  console.log(
    "Phase 2 account browser checks passed on Chromium with the synthetic provider.",
  );
} finally {
  await browser.close();
  await site.stop();
  fixture.close();
}

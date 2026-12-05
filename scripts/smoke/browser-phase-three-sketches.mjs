import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";
import { expect } from "playwright/test";
import { unpackDraftUrl } from "../../site/static/phase-two-bridge.js";
import { startPhaseTwoSite } from "../site/serve-phase-two-site.mjs";
import { makeAccountsFixture } from "./fixtures/phase-two-accounts.mjs";

const fixture = await makeAccountsFixture();
const site = await startPhaseTwoSite(fixture);
const browser = await chromium.launch({
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const root = site.appOrigin;
const title = "Fork of Terrain Component Pilot";
const component = "component:o0:terrain-surface:Ridge:relief";
const owner = await browser.newContext({
  viewport: { width: 1440, height: 980 },
});
const page = await owner.newPage();
const button = (page, name) => page.getByRole("button", { name, exact: true });
const renderer = (page) => page.frameLocator("#app-main iframe");
const editor = (page) => renderer(page).getByLabel("Scene cue");
const originalEditor = (page) => renderer(page).locator("#code-editor");
const reliefControl = (page) =>
  renderer(page)
    .locator('[data-component="Ridge"] [data-control="relief"]')
    .getByRole("spinbutton");
const accountStatus = (page) => page.locator("#account-toolbar [role=status]");
const assertRan = (field, marker, ran) =>
  expect
    .poll(
      () =>
        field.evaluate(
          (element, key) => Boolean(element.ownerDocument.defaultView[key]),
          marker,
        ),
      { timeout: 15000 },
    )
    .toBe(ran);
const get = (context, path) => context.request.get(new URL(path, root).href);
const state = async (path) => {
  const response = await get(owner, path);
  assert.equal(response.status(), 200, path);
  return response.json();
};
const assertSource = (page, expected) =>
  expect(editor(page)).toHaveValue(expected, { timeout: 15000 });
let outcome = "cancel";
let posts = 0;
const provider = /^https:\/\/github\.com\/login\/oauth\/authorize\?/;
const installProvider = (context, subject) =>
  context.route(provider, (route) =>
    route.fulfill({
      status: 302,
      headers: {
        Location: fixture.callback(route.request().url(), {
          subject,
          cancel: outcome === "cancel",
          providerFailure: outcome === "failed",
        }).href,
      },
    }),
  );
const authorize = async (page, action) => {
  await button(page, action).click();
  await button(page, "Continue with GitHub").click();
};
const waitOpen = async (target, field = editor(target)) => {
  await target.waitForURL((url) => url.searchParams.has("sketch"));
  await field.waitFor();
  return new URL(target.url()).searchParams.get("sketch");
};

async function reopen(title) {
  await page.goto(root);
  await button(page, "My Sketches").click();
  await page
    .getByRole("dialog", { name: "My Sketches" })
    .getByRole("link", { name: title, exact: true })
    .click();
}

async function editNewSketch(source) {
  const rendererScripts = site.rendererOrigin + "/playground/assets/*.js";
  let releaseRenderer;
  const rendererHeld = new Promise((resolve) => {
    releaseRenderer = resolve;
  });
  const holdRenderer = async (route) => {
    await rendererHeld;
    await route.continue();
  };
  await owner.route(rendererScripts, holdRenderer);
  try {
    await Promise.all([
      page.getByRole("link", { name: "New sketch", exact: true }).click(),
      (async () => {
        const input = editor(page);
        await expect(input).toBeVisible();
        await expect(input).not.toBeEditable();
        const writing = input.fill(source);
        releaseRenderer();
        await writing;
      })(),
    ]);
  } finally {
    releaseRenderer();
    await owner.unroute(rendererScripts, holdRenderer);
  }
}

async function checkOriginalFork() {
  const path = "/legacy-playground/playground/index.html";
  const code = "globalThis.phaseThreeOriginalRan = true;\nsolid(0.25).out(o0);";
  await page.goto(root + path + "?example=textured-box");
  const frequency = renderer(page).locator("#param-frequency");
  await frequency.waitFor();
  await originalEditor(page).fill(code);
  await frequency.press("End");
  const max = await frequency.getAttribute("max");
  assert.ok(max);
  await expect(frequency).toHaveValue(max);
  await renderer(page).locator("#runtime-mode").selectOption("restart");

  await button(page, "Fork").click();
  const id = await waitOpen(page, originalEditor(page));
  const { sketch } = await state("/api/sketches/" + id);
  assert.equal(sketch.rendererPath, path);
  assert.equal(sketch.snapshot.source, code);
  assert.equal(sketch.snapshot.parameterValues.frequency, Number(max));
  assert.equal(sketch.snapshot.mode, "restart");
  assert.equal(sketch.attribution.exampleId, "textured-box-jsx");

  await reopen(sketch.title);
  await expect(originalEditor(page)).toHaveValue(code);
  await expect(renderer(page).locator("#param-frequency")).toHaveValue(max);
  await expect(renderer(page).locator("#runtime-mode")).toHaveValue("restart");
  await assertRan(originalEditor(page), "phaseThreeOriginalRan", false);
  await button(renderer(page), "Run").click();
  await assertRan(originalEditor(page), "phaseThreeOriginalRan", true);
  console.log(
    "Original fork reopened with exact source, parameter and restart mode, then ran on request.",
  );
}

async function checkArchiveFork() {
  await page.goto(root + "/archive/archive-box/index.html");
  await button(page, "Fork").click();
  const id = await waitOpen(page, originalEditor(page));
  const { sketch } = await state("/api/sketches/" + id);
  assert.equal(sketch.attribution.exampleId, "archive-box");
  assert.equal(sketch.rendererPath, "/legacy-playground/playground/index.html");
  const demo = await owner.request.get(
    site.rendererOrigin + "/legacy-playground/examples/box.html",
  );
  assert.ok(demo.ok());
  const literal = (await demo.text()).match(
    /\bconst code = ("(?:[^"\\]|\\.)*");/,
  )?.[1];
  assert.ok(literal);
  assert.equal(sketch.snapshot.source, JSON.parse(literal));
  await reopen(sketch.title);
  await expect(originalEditor(page)).toHaveValue(sketch.snapshot.source);
  await expect(renderer(page).locator("#status")).toContainText(
    "Review the sketch",
  );
  console.log(
    "Archive-only Box fork reopened in the Original editor with exact pinned source and attribution.",
  );
}

async function checkSignOut(privateHref) {
  const secondTab = await owner.newPage();
  await secondTab.goto(privateHref);
  await editor(secondTab).waitFor();
  await page.goto(root);
  await button(page, "Profile").click();
  await page
    .getByRole("dialog", { name: "Profile" })
    .getByRole("button", { name: "Sign out", exact: true })
    .click();
  await expect(secondTab.locator("#app-status")).toHaveText(
    "Sign in to open this private sketch.",
  );
  await expect(secondTab.locator("#app-main iframe")).toHaveCount(0);
  await secondTab.close();
}

try {
  await installProvider(owner, 101);
  page.on("request", (r) => {
    if (new URL(r.url()).pathname === "/api/sketches" && r.method() === "POST")
      posts++;
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(
    root +
      "/playground/index.html?example=terrain-component-pilot-jsx&backend=webgl2",
  );
  const relief = reliefControl(page);
  await relief.waitFor();
  const initial = await editor(page).inputValue();
  assert.ok(initial.includes("TerrainSurface"));
  const code =
    initial + "\n// owner fixture λ\nglobalThis.phaseThreeRan = true;\n";
  await relief.fill("1.1");
  await editor(page).fill(code);
  for (outcome of ["cancel", "failed"]) {
    await authorize(page, "Fork");
    await expect(accountStatus(page)).toContainText(
      outcome === "cancel" ? "Sign-in canceled" : "Sign-in failed",
    );
    await assertSource(page, code);
    const params = JSON.parse(
      unpackDraftUrl(page.url()).searchParams.get("params"),
    );
    assert.equal(params[component], 1.1);
    assert.equal(posts, 0);
  }
  outcome = "success";
  let refresh = false;
  const requestIds = new Set();
  const createEndpoint = root + "/api/sketches";
  const intercept = async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    requestIds.add(route.request().postDataJSON().requestId);
    if (refresh) return route.continue();
    assert.ok((await route.fetch()).ok());
    await route.abort("failed");
  };
  await owner.route(createEndpoint, intercept);
  await authorize(page, "Fork");
  await expect(accountStatus(page)).toContainText(
    "Your fork could not be saved.",
  );
  assert.equal((await state("/api/sketches")).sketches.length, 1);
  assert.equal(new URL(page.url()).searchParams.has("sketch"), false);
  refresh = true;
  await page.reload();
  const id = await waitOpen(page);
  await owner.unroute(createEndpoint, intercept);
  await assertSource(page, code);
  assert.ok(posts >= 3);
  assert.equal(requestIds.size, 1);
  assert.ok([...requestIds][0]);
  const api = "/api/sketches/" + id;
  const fork = (await state(api)).sketch;
  assert.equal(fork.snapshot.source, code);
  assert.equal(fork.snapshot.parameterValues[component], 1.1);
  assert.equal(
    fork.snapshot.parameterDefaults.find((param) => param.name === component)
      ?.value,
    0.6,
  );
  assert.ok(fork.snapshot.runtimeVersion && fork.snapshot.dependencies.length);
  assert.ok(fork.attribution);
  assert.equal((await state("/api/sketches")).sketches.length, 1);
  await assertRan(editor(page), "phaseThreeRan", false);
  await expect(relief).toHaveValue("1.1");
  await editor(page).press("Control+Shift+Enter");
  await assertRan(editor(page), "phaseThreeRan", true);
  console.log(
    "Guest cancel, failure and refreshed fork retry preserved Unicode source and a changed component control.",
  );
  const credit = page.getByRole("region", { name: "Source attribution" });
  await credit.getByRole("link").first().waitFor();
  assert.equal(
    await credit.locator("code").getAttribute("title"),
    fork.attribution.revisionId,
  );
  await credit
    .getByRole("link", { name: fork.attribution.license.name, exact: true })
    .waitFor();
  console.log(
    "Visible fork attribution",
    (await credit.innerText()).replaceAll("\n", " "),
  );
  const privateHref = page.url();
  const privateDocumentSource = code + "\n// private checkpoint\n";
  await editor(page).fill(privateDocumentSource);
  const checkpointWritten = page.waitForResponse(
    (r) =>
      r.url().endsWith("/checkpoints") &&
      r.request().method() === "POST" &&
      r.ok(),
  );
  await button(page, "Save checkpoint").click();
  await checkpointWritten;
  const checkpoint = (await state(api + "/checkpoints")).checkpoints[0];
  const later = code + "\n// later working copy\n";
  await editor(page).fill(later);
  const saved = page.waitForResponse(
    (r) => r.url().endsWith(api) && r.request().method() === "PUT" && r.ok(),
  );
  await button(page, "Save draft").click();
  await saved;
  await page.reload();
  await assertSource(page, later);
  await button(page, "Checkpoints").click();
  await button(page, "Restore as draft").click();
  await assertSource(page, privateDocumentSource);
  await page.reload();
  await assertSource(page, privateDocumentSource);
  const current = (await state(api)).sketch;
  assert.equal(current.startingRevisionId, fork.startingRevisionId);
  assert.equal(current.snapshot.parameterValues[component], 1.1);
  assert.equal(
    await page.evaluate(() =>
      JSON.stringify([
        window.location.href,
        window.history.state,
        window.sessionStorage,
      ]).includes("private checkpoint"),
    ),
    false,
  );
  console.log(
    "Owner save, reload, checkpoint and restore retained edited source, values and starting revision.",
  );
  await reopen(title);
  await assertSource(page, privateDocumentSource);
  await assertRan(editor(page), "phaseThreeRan", false);
  const guest = await browser.newContext();
  const other = await browser.newContext();
  await installProvider(other, 202);
  const otherPage = await other.newPage();
  await otherPage.goto(root);
  await authorize(otherPage, "Sign in");
  await button(otherPage, "My Sketches").waitFor();
  for (const [context, expected] of [
    [guest, 401],
    [other, 404],
  ]) {
    for (const suffix of [
      "",
      "/checkpoints",
      "/checkpoints/" + checkpoint.id,
    ]) {
      assert.equal(
        (await get(context, api + suffix)).status(),
        expected,
        suffix,
      );
    }
    const blocked = await context.newPage();
    await blocked.goto(privateHref);
    await expect(blocked.locator("#app-status")).toHaveText(
      expected === 401
        ? "Sign in to open this private sketch."
        : "This private sketch is unavailable.",
    );
    await expect(blocked.locator("#app-main iframe")).toHaveCount(0);
    await blocked.close();
  }
  assert.deepEqual(
    (await (await get(other, "/api/sketches")).json()).sketches,
    [],
  );
  assert.equal(
    (await owner.request.get(site.rendererOrigin + api)).status(),
    404,
  );
  await guest.close();
  await other.close();
  console.log(
    "Independent guest and second-account contexts denied draft and checkpoint access.",
  );
  await page.goto(root);
  const newCode = "// new private sketch\nsolid(0.3).out(o0);";
  await editNewSketch(newCode);
  await button(page, "Save sketch").click();
  const newTitle = "Local new sketch";
  await page.getByLabel("Sketch title").fill(newTitle);
  await page
    .getByRole("dialog", { name: "Save sketch" })
    .getByRole("button", { name: "Save", exact: true })
    .click();
  const newId = await waitOpen(page);
  assert.notEqual(newId, id);
  assert.equal(
    (await state("/api/sketches/" + newId)).sketch.snapshot.source,
    newCode,
  );
  await reopen(newTitle);
  await assertSource(page, newCode);
  assert.equal((await state("/api/sketches")).sketches.length, 2);
  console.log(
    "New sketch saved and reopened through My Sketches in Chromium",
    browser.version(),
  );
  await checkOriginalFork();
  await checkArchiveFork();
  if (process.env.PHASE_THREE_CHANGED_PACKAGE) {
    const changed = await startPhaseTwoSite({
      ...fixture,
      directory: process.env.PHASE_THREE_CHANGED_PACKAGE,
    });
    try {
      const after = await owner.newPage();
      await after.goto(
        changed.appOrigin +
          "/playground/index.html?example=terrain-component-pilot-jsx&backend=webgl2",
      );
      const control = reliefControl(after);
      await control.waitFor();
      assert.equal(Number(await control.inputValue()), 0.8);
      assert.match(
        await editor(after).inputValue(),
        /changed upstream fixture/,
      );
      await after.goto(
        new URL(
          new URL(privateHref).pathname + new URL(privateHref).search,
          changed.appOrigin,
        ).href,
      );
      await assertSource(after, privateDocumentSource);
      await assertRan(editor(after), "phaseThreeRan", false);
      const old = await owner.request.get(changed.appOrigin + api);
      assert.deepEqual((await old.json()).sketch.snapshot, current.snapshot);
      const start = await owner.request.get(
        changed.appOrigin + api + "/revisions/" + fork.startingRevisionId,
      );
      assert.deepEqual((await start.json()).revision.snapshot, fork.snapshot);
      assert.equal(
        await after
          .getByRole("region", { name: "Source attribution" })
          .locator("code")
          .getAttribute("title"),
        fork.attribution.revisionId,
      );
      await editor(after).press("Control+Shift+Enter");
      await assertRan(editor(after), "phaseThreeRan", true);
      assert.equal(Number(await control.inputValue()), 1.1);
      const manifest = JSON.parse(
        await readFile(
          join(process.env.PHASE_THREE_CHANGED_PACKAGE, "manifest.json"),
          "utf8",
        ),
      );
      const activeId = manifest.revisionIdsByMount[""].current[""].revisionId;
      const activeRuntime = manifest.sourceRevisions[activeId].snapshot;
      const reedit =
        privateDocumentSource + "\n// resaved on updated runtime\n";
      await editor(after).fill(reedit);
      const [updatedResponse] = await Promise.all([
        after.waitForResponse(
          (response) =>
            response.url().endsWith(api) &&
            response.request().method() === "PUT" &&
            response.ok(),
        ),
        button(after, "Save draft").click(),
      ]);
      const { sketch: updated } = await updatedResponse.json();
      assert.equal(updated.snapshot.source, reedit);
      assert.equal(
        updated.snapshot.runtimeVersion,
        activeRuntime.runtimeVersion,
      );
      assert.deepEqual(
        updated.snapshot.dependencies,
        activeRuntime.dependencies,
      );
      assert.notDeepEqual(
        updated.snapshot.dependencies,
        current.snapshot.dependencies,
      );
      assert.equal(updated.startingRevisionId, fork.startingRevisionId);
      assert.deepEqual(updated.attribution, fork.attribution);
      assert.equal(updated.snapshot.parameterValues[component], 1.1);
      assert.equal(
        updated.snapshot.parameterDefaults.find(
          (param) => param.name === component,
        ).value,
        0.6,
      );

      const [newCheckpointResponse] = await Promise.all([
        after.waitForResponse(
          (response) =>
            response.url().endsWith(api + "/checkpoints") &&
            response.request().method() === "POST" &&
            response.ok(),
        ),
        button(after, "Save checkpoint").click(),
      ]);
      const { checkpoint: revisedCheckpoint } =
        await newCheckpointResponse.json();
      const checkpointStored = await owner.request.get(
        changed.appOrigin + api + "/checkpoints/" + revisedCheckpoint.id,
      );
      assert.ok(checkpointStored.ok());
      assert.deepEqual(
        (await checkpointStored.json()).checkpoint.snapshot,
        updated.snapshot,
      );

      const history = await owner.request.get(
        changed.appOrigin + api + "/revisions/" + fork.startingRevisionId,
      );
      assert.ok(history.ok());
      assert.deepEqual((await history.json()).revision.snapshot, fork.snapshot);
      const priorCheckpoint = await owner.request.get(
        changed.appOrigin + api + "/checkpoints/" + checkpoint.id,
      );
      assert.ok(priorCheckpoint.ok());
      assert.deepEqual(
        (await priorCheckpoint.json()).checkpoint.snapshot,
        current.snapshot,
      );
      console.log(
        "After the upstream change, the fork kept its saved code, defaults and parameters. New saves recorded the active renderer, and earlier revisions kept theirs.",
      );
    } finally {
      await changed.stop();
    }
  }
  await checkSignOut(privateHref);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await site.stop();
  fixture.close();
}

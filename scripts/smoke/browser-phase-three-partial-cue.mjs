import assert from "node:assert/strict";
import { chromium } from "playwright";
import { expect } from "playwright/test";
import { startPhaseTwoSite } from "../site/serve-phase-two-site.mjs";
import { makeAccountsFixture } from "./fixtures/phase-two-accounts.mjs";

const fixture = await makeAccountsFixture();
const site = await startPhaseTwoSite({
  ...fixture,
  directory: process.env.TRIODE_PHASE_THREE_TEST_PACKAGE,
});
const browser = await chromium.launch({
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const owner = await browser.newContext({
  viewport: { width: 1440, height: 980 },
});
const page = await owner.newPage();
page.setDefaultTimeout(20000);
page.setDefaultNavigationTimeout(20000);
const renderer = page.frameLocator("#app-main iframe");
const editor = renderer.getByLabel("Scene cue");
const rendererStatus = renderer.locator("#status");
const button = (name) => page.getByRole("button", { name, exact: true });
const count = (name) =>
  renderer
    .locator(`[data-component="${name}"] [data-control="count"]`)
    .getByRole("spinbutton");
const towerKey = "component:o2:column-field:Towers:count";
const ridgeKey = "component:o1:column-field:Ridge:count";
const action = async (label, path, method) => {
  const response = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === path &&
      response.request().method() === method &&
      response.ok(),
  );
  await button(label).click();
  return (await response).json();
};

try {
  await owner.route(
    /^https:\/\/github\.com\/login\/oauth\/authorize\?/,
    (route) =>
      route.fulfill({
        status: 302,
        headers: { Location: fixture.callback(route.request().url()).href },
      }),
  );
  await page.goto(
    site.appOrigin +
      "/playground/index.html?example=column-field-rehearsal-jsx&backend=webgl2",
  );
  await button("Fork").click();
  await button("Continue with GitHub").click();
  await page.waitForURL((url) => url.searchParams.has("sketch"));
  const id = new URL(page.url()).searchParams.get("sketch");
  const api = "/api/sketches/" + id;

  await expect(count("Towers")).toHaveValue("900", { timeout: 15000 });
  await expect(
    renderer.getByRole("button", { name: "Run", exact: true }),
  ).toBeEnabled();
  const source = await editor.inputValue();
  const ridgeCue = source.indexOf("renderScene");
  assert(ridgeCue >= 0);
  await count("Towers").fill("2000");
  await editor.evaluate((field, caret) => {
    field.focus();
    field.setSelectionRange(caret, caret);
  }, ridgeCue);
  await editor.press("Alt+Enter");
  await expect(rendererStatus).toContainText("Scene committed", {
    timeout: 20000,
  });
  const result = await action("Save checkpoint", api + "/checkpoints", "POST");
  const checkpointId = result.checkpoint.id;
  const response = await owner.request.get(
    site.appOrigin + api + "/checkpoints/" + checkpointId,
  );
  assert.equal(response.status(), 200);
  const { checkpoint } = await response.json();
  assert.equal(checkpoint.snapshot.parameterDefaults.length, 12);
  assert.equal(checkpoint.snapshot.parameterValues[towerKey], 2000);
  assert.equal(
    checkpoint.snapshot.parameterDefaults.find(({ name }) => name === towerKey)
      .value,
    900,
  );

  await count("Towers").fill("3000");
  await action("Save draft", api, "PUT");
  await button("Checkpoints").click();
  await action(
    "Restore as draft",
    api + "/checkpoints/" + checkpointId + "/restore",
    "POST",
  );
  await expect(count("Towers")).toHaveValue("2000");
  await page.reload();
  await expect(count("Towers")).toHaveValue("2000", { timeout: 15000 });
  await expect(editor).toHaveValue(source);

  const changedSource =
    source
      .slice(0, source.indexOf("// Towers"))
      .replace("count: 400", "count: 700") + "\nrender(o1);\n";
  assert(changedSource.includes("count: 700"));
  await editor.fill(changedSource);
  const beforeRun = await action("Save draft", api, "PUT");
  assert.equal(beforeRun.sketch.snapshot.source, changedSource);
  assert.equal(beforeRun.sketch.snapshot.parameterDefaults.length, 12);
  assert.equal(
    beforeRun.sketch.snapshot.parameterDefaults.find(
      ({ name }) => name === ridgeKey,
    ).value,
    400,
  );
  await page.reload();
  await expect(editor).toHaveValue(changedSource, { timeout: 15000 });
  await expect(count("Towers")).toHaveValue("2000");
  await expect(
    renderer.getByRole("button", { name: "Run", exact: true }),
  ).toBeEnabled();
  await editor.press("Control+Shift+Enter");
  await expect(rendererStatus).toContainText("Scene committed", {
    timeout: 20000,
  });
  const afterRun = await action("Save draft", api, "PUT");
  assert.equal(afterRun.sketch.snapshot.parameterDefaults.length, 6);
  assert.equal(
    afterRun.sketch.snapshot.parameterDefaults.find(
      ({ name }) => name === ridgeKey,
    ).value,
    700,
  );
  assert.equal(afterRun.sketch.snapshot.parameterValues[towerKey], undefined);
  const providerDefaultSource = changedSource.replace("count: 700, ", "");
  await editor.fill(providerDefaultSource);
  await action("Save draft", api, "PUT");
  await page.reload();
  await expect(editor).toHaveValue(providerDefaultSource, { timeout: 15000 });
  await expect(
    renderer.getByRole("button", { name: "Run", exact: true }),
  ).toBeEnabled();
  await editor.press("Control+Shift+Enter");
  await expect(rendererStatus).toContainText("Scene committed", {
    timeout: 20000,
  });
  const reverted = await action("Save draft", api, "PUT");
  const defaultFromRenderer = reverted.sketch.snapshot.parameterDefaults.find(
    ({ name }) => name === ridgeKey,
  );
  assert.equal(defaultFromRenderer.value, 50000);
  assert.equal(defaultFromRenderer.authoredDefault, undefined);
  console.log(
    "Partial Run kept the Towers checkpoint. After reload, full Run applied the changed and removed Ridge declarations.",
  );
} finally {
  await browser.close();
  await site.stop();
  fixture.close();
}

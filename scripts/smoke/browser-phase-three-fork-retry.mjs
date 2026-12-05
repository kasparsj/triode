import assert from "node:assert/strict";
import { chromium } from "playwright";
import { expect } from "playwright/test";
import { startPhaseTwoSite } from "../site/serve-phase-two-site.mjs";
import { makeAccountsFixture } from "./fixtures/phase-two-accounts.mjs";

const fixture = await makeAccountsFixture();
const site = await startPhaseTwoSite({ ...fixture, directory: process.argv[2] });
const browser = await chromium.launch({
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});

try {
  const page = await browser.newPage();
  const button = (name) => page.getByRole("button", { name, exact: true });
  const editor = page.frameLocator("#app-main iframe").getByLabel("Scene cue");
  const source = "// fork after a missing acknowledgement\nsolid(0.31).out(o0);";
  const status = page.locator("#account-toolbar [role=status]");
  const retry = button("Retry");
  const cancelSwitch = async (description) => {
    await page.locator("#app-gallery").click();
    const confirmation = page.getByRole("dialog", { name: "Switch sketches?" });
    await expect(confirmation).toHaveAccessibleDescription(description);
    await confirmation.getByRole("button", { name: "Cancel", exact: true }).click();
  };
  let creates = 0;
  let requestId;

  // Drop only the return's acknowledgements until the test releases them.
  await page.addInitScript(() => {
    if (window.parent !== window || new URL(window.location.href).searchParams.get("auth") !== "success") return;
    let blocked = true;
    window.addEventListener("fixture:release-ack", () => { blocked = false; });
    window.addEventListener("message", (event) => {
      if (blocked && event.data?.protocol === "triode:renderer:v1" && event.data.type === "acknowledged") {
        document.documentElement.dataset.blockedAck = "true";
        event.stopImmediatePropagation();
      }
    });
  });
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/sketches" && request.method() === "POST") {
      creates++;
      requestId = request.postDataJSON().requestId;
    }
  });
  await page.route(/^https:\/\/github\.com\/login\/oauth\/authorize\?/, (route) =>
    route.fulfill({ status: 302, headers: { Location: fixture.callback(route.request().url()).href } }),
  );
  await page.goto(site.appOrigin + "/playground/index.html?example=textured-box-jsx&backend=webgl2");
  await editor.fill(source);
  await button("Fork").waitFor();
  await cancelSwitch("Use Back to return to this draft.");
  await expect(editor).toHaveValue(source);
  await button("Fork").click();
  await button("Continue with GitHub").click();

  await expect(page.locator("html")).toHaveAttribute("data-blocked-ack", "true");
  await expect(status).toHaveText("Signed in. The editor could not confirm your draft.");
  await expect(retry).toBeEnabled();
  await expect(button("Fork")).toBeDisabled();
  await expect(editor).toHaveValue(source);
  assert.equal(creates, 0);
  const pending = await page.evaluate(() => JSON.parse(window.sessionStorage.getItem("triode:account-action")));
  assert.equal(pending.resumed, true);
  assert.equal(pending.fork.snapshot.source, source);

  await page.evaluate(() => window.dispatchEvent(new window.Event("fixture:release-ack")));
  await retry.click();
  await page.waitForURL((url) => url.searchParams.has("sketch"));
  await expect(editor).toHaveValue(source);
  assert.equal(creates, 1);
  assert.equal(requestId, pending.fork.requestId);
  assert.equal(await page.evaluate(() => window.sessionStorage.getItem("triode:account-action")), null);
  const list = await page.request.get(site.appOrigin + "/api/sketches");
  assert.equal(list.status(), 200);
  assert.equal((await list.json()).sketches.length, 1);

  const changed = source + "\n// unsaved";
  await editor.fill(changed);
  await cancelSwitch("Switching will discard unsaved changes. You can reopen the saved draft in My Sketches.");
  await expect(editor).toHaveValue(changed);

  console.log("Chromium verified a missing fork acknowledgement can be retried exactly once, and canceling a private switch keeps unsaved changes.");
} finally {
  await browser.close();
  await site.stop();
  fixture.close();
}

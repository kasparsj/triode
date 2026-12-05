import assert from "node:assert/strict";
import { editorExamples } from "../../site/playground-r3f/example-ports.js";

const archived = new Map([
  ["archive-box", "box"],
  ["archive-linestrip--thread", "linestrip/thread"],
]);
const box = "textured-box-jsx";
const settled = (page, message) =>
  page
    .locator("#status")
    .filter({ hasText: message })
    .waitFor({ timeout: 45000 });

async function checkCatalog(page, root, hostedAssetUrl) {
  const response = await page.goto(root.href);
  assert.equal(response.status(), 200);
  const html = await response.text();
  assert.match(html, /New sketch/);
  const cards = page.locator(".sketch-card");
  assert.match(html, /data-sketch="textured-box-jsx"/);
  const actual = await cards.evaluateAll((entries) =>
    entries.map((card) => ({
      id: card.dataset.sketch,
      href: card.querySelector("a").href,
      image: card.querySelector("img").src,
    })),
  );
  const expected = new Set([
    ...editorExamples.map(({ id }) => id),
    ...archived.keys(),
  ]);
  assert.equal(actual.length, expected.size);
  assert.deepEqual(new Set(actual.map(({ id }) => id)), expected);
  for (const { id, href } of actual) {
    const url = new URL(href);
    if (archived.has(id)) {
      assert.equal(
        url.pathname,
        new URL(`archive/${id}/index.html`, root).pathname,
      );
    } else {
      assert.equal(
        url.pathname,
        new URL("playground/index.html", root).pathname,
      );
      assert.equal(url.searchParams.get("example"), id);
    }
    assert.equal(
      url.searchParams.get("backend"),
      root.searchParams.get("backend"),
    );
  }
  await Promise.all(
    actual.map(async ({ image, id }) => {
      const result = await page.request.get(hostedAssetUrl(image));
      assert.equal(result.status(), 200, id);
      assert.equal((await result.body()).toString("ascii", 8, 12), "WEBP", id);
    }),
  );
  assert.equal(await page.locator("canvas, iframe").count(), 0);
  assert.equal(await page.evaluate(() => window.galleryPermissions), 0);
}

async function checkBrowseReturn(page, root) {
  const search = page.getByRole("searchbox", { name: "Search sketches" });
  await search.fill("no sketch matches this");
  await page.getByRole("heading", { name: "No sketches found" }).waitFor();
  await page.getByRole("button", { name: "Clear search" }).click();
  assert.equal(await search.inputValue(), "");
  await page.locator('[data-filter="Archive"]').click();
  assert.deepEqual(
    new Set(
      await page
        .locator(".sketch-card:visible")
        .evaluateAll((cards) => cards.map((card) => card.dataset.sketch)),
    ),
    new Set(archived.keys()),
  );
  await page.locator('[data-filter="Geometry"]').click();
  await search.fill("box");
  const card = page.getByRole("link", { name: "Textured Box", exact: true });
  assert.equal(
    await page.locator(".sketch-card:visible").count(),
    Number((await page.locator(".sketch-count").textContent()).match(/\d+/)[0]),
  );
  await search.press("Enter");
  const gallery = new URL(page.url());
  await card.focus();
  await card.press("Enter");
  await settled(page, "Scene committed");
  await page.goBack();
  await page.waitForURL(gallery.href);
  assert.equal(await search.inputValue(), "box");
  assert.equal(
    await page.locator('[data-filter="Geometry"]').getAttribute("aria-pressed"),
    "true",
  );
  await page.waitForFunction(
    () =>
      document.activeElement?.closest(".sketch-card")?.dataset.sketch ===
      "textured-box-jsx",
  );

  const opener = page.url();
  const [newTab] = await Promise.all([
    page.context().waitForEvent("page"),
    card.click({ modifiers: ["ControlOrMeta"] }),
  ]);
  await settled(newTab, "Scene committed");
  assert.equal(page.url(), opener);
  await newTab.close();

  // A compatibility entry never creates a second history stop.
  const compat = new URL("examples/", root);
  compat.search = root.search;
  compat.searchParams.set("example", box);
  compat.searchParams.set("q", "box");
  compat.searchParams.set("technique", "gEoMeTrY");
  await page.goto(compat.href);
  await page.waitForURL((url) =>
    url.pathname.endsWith("/playground/index.html"),
  );
  await page.goBack();
  await page.waitForURL(gallery.href);
  await page.goto(compat.href);
  await page.waitForURL((url) =>
    url.pathname.endsWith("/playground/index.html"),
  );
  await settled(page, "Scene committed");
  await page.locator("#example-details").click();
  await page.waitForFunction(
    () => document.querySelector('input[name="q"]')?.value === "box",
  );
  assert.equal(
    await page.locator('[data-filter="Geometry"]').getAttribute("aria-pressed"),
    "true",
  );
}

async function checkCompatibility(page, root) {
  const examples = new URL("examples/index.html", root);
  const playground = new URL("playground/index.html", root);
  const code =
    "// Saved edit 🎛️, & + ? #\r\nwindow.communityEvaluated = (window.communityEvaluated ?? 0) + 1;\r\nsolid(params.spin / 4).out(o1);\r\n";
  const params = '{ "spin" : 3 }';
  for (const id of ["mixed-sketch", "yellow-box-jsx"]) {
    await page.goto(new URL(`?example=${id}`, examples).href);
    await page.getByRole("heading", { name: "Sketch not found" }).waitFor();
    await page.goto(new URL(`?example=${id}&backend=webgl2`, playground).href);
    await settled(page, "Scene committed (1)");
    assert.equal(await page.locator("#example-select").inputValue(), box);
  }
  const oldDraft = new URL(examples);
  oldDraft.search = new URLSearchParams({
    example: "mixed-sketch",
    code,
    params,
    backend: "webgl2",
  });
  oldDraft.hash = "saved";
  await page.goto(oldDraft.href);
  await page.waitForURL((url) => url.pathname === playground.pathname);
  const converted = new URL(page.url());
  assert.equal(converted.hash, "#saved");
  assert.equal(converted.searchParams.get("code"), code);
  assert.equal(converted.searchParams.get("params"), params);
  await settled(page, "Shared sketch loaded");
  const editor = page.locator("#code-editor");
  assert.equal(await editor.inputValue(), code.replaceAll("\r\n", "\n"));
  assert.equal(await page.evaluate(() => window.communityEvaluated), undefined);
  await page.locator("#copy-link-btn").click();
  const recovered = new URL(page.url());
  assert.equal(recovered.searchParams.get("example"), "textured-box");
  assert.equal(recovered.searchParams.get("code"), code);
  assert.equal(recovered.searchParams.get("params"), params);
  await editor.press("Control+Shift+Enter");
  await page.waitForFunction(() => window.communityEvaluated === 1);

  const emptyCode = new URL(examples);
  emptyCode.search = new URLSearchParams({
    example: box,
    code: "",
    params: "malformed {",
    backend: "webgl2",
  });
  await page.goto(emptyCode.href);
  await page.waitForURL((url) => url.pathname === playground.pathname);
  await settled(page, "Shared sketch loaded");
  assert.equal(await editor.inputValue(), "");
  assert.equal(new URL(page.url()).searchParams.get("code"), "");

  const withParams = new URL(playground);
  withParams.search = new URLSearchParams({
    example: box,
    params: '{ "frequency": 17 }',
    backend: "webgl2",
  });
  await page.goto(withParams.href);
  await settled(page, "Scene committed (1)");
  assert.equal(
    await page
      .getByRole("spinbutton", { name: "Frequency value" })
      .inputValue(),
    "17",
  );

  const archivedDraft = new URL("playground/", root);
  archivedDraft.search = new URLSearchParams({
    example: "textured-box",
    params,
    backend: "webgl2",
  });
  await page.goto(archivedDraft.href);
  const legacy = new URL(
    await page.locator("#legacy-link").evaluate((link) => link.href),
  );
  assert.equal(
    legacy.pathname,
    new URL("legacy-playground/playground/index.html", root).pathname,
  );
  assert.deepEqual([...legacy.searchParams], [...archivedDraft.searchParams]);
  const glsl = new URL(
    await page.locator("#glsl-archive-link").evaluate((link) => link.href),
  );
  assert.ok(glsl.pathname.startsWith(root.pathname));
  assert.equal((await page.request.get(glsl.href)).status(), 200);
}

async function checkComponentShare(page, root) {
  const url = new URL("playground/index.html", root);
  const params = '{ "component:o0:terrain-surface:Ridge:relief" : 1.10 }';
  url.search = new URLSearchParams({
    example: "terrain-component-pilot-jsx",
    params,
    backend: "webgl2",
  });
  await page.goto(url.href);
  await settled(page, "Scene committed (1)");
  const relief = page.locator(
    '[data-component="Ridge"] [data-control="relief"] input[type="number"]',
  );
  assert.equal(await relief.inputValue(), "1.1");
  await page.locator("#copy-link-btn").click();
  assert.equal(new URL(page.url()).searchParams.get("params"), params);
  await relief.fill("1.2");
  await page.locator("#copy-link-btn").click();
  assert.deepEqual(JSON.parse(new URL(page.url()).searchParams.get("params")), {
    "component:o0:terrain-surface:Ridge:relief": 1.2,
  });
}

async function checkNeutralDraft(page, root, context) {
  await page.goto(root.href);
  await page.locator("[data-new-sketch]").first().click();
  await page.waitForURL((url) => url.searchParams.get("new") === "1");
  await settled(page, "New sketch ready");
  const editor = page.locator("#code-editor");
  const draft =
    "// A new draft 🎛️\nwindow.communityEvaluated = (window.communityEvaluated ?? 0) + 1;\nsolid(0.7).out(o0);";
  assert.equal(await editor.inputValue(), "");
  assert.equal(await page.locator("#controls").innerText(), "");
  assert.equal(await page.locator("#legacy-link").isVisible(), false);
  const stayed = await page
    .locator("#example-details")
    .evaluate((link, code) => {
      const field = document.querySelector("#code-editor");
      field.value = code;
      field.dispatchEvent(new window.Event("input", { bubbles: true }));
      const replace = window.history.replaceState;
      const set = window.Storage.prototype.setItem;
      const current = window.location.href;
      try {
        window.history.replaceState = () => {
          throw new Error("History denied by test");
        };
        window.Storage.prototype.setItem = () => {
          throw new Error("Storage denied by test");
        };
        link.click();
        return window.location.href === current;
      } finally {
        window.history.replaceState = replace;
        window.Storage.prototype.setItem = set;
      }
    }, draft);
  assert.equal(stayed, true);
  assert.match(
    await page.locator("#share-status").textContent(),
    /Could not save this draft/,
  );
  assert.equal(await editor.inputValue(), draft);
  // With both writes unavailable, Back offers the native stay-on-page dialog.
  await editor.click();
  const originalUrl = page.url();
  await Promise.all([
    page.waitForEvent("dialog", { timeout: 10000 }).then(async (dialog) => {
      assert.equal(dialog.type(), "beforeunload");
      await dialog.dismiss();
    }),
    page.evaluate((code) => {
      const field = document.querySelector("#code-editor");
      const replace = window.history.replaceState;
      const set = window.Storage.prototype.setItem;
      window.restoreDraftPersistenceForTest = () => {
        window.history.replaceState = replace;
        window.Storage.prototype.setItem = set;
      };
      window.history.replaceState = () => {
        throw new Error("History denied by test");
      };
      window.Storage.prototype.setItem = () => {
        throw new Error("Storage denied by test");
      };
      field.value = code;
      field.dispatchEvent(new window.Event("input", { bubbles: true }));
      window.history.back();
    }, draft),
  ]);
  assert.equal(page.url(), originalUrl);
  assert.equal(await editor.inputValue(), draft);
  await page.evaluate(() => window.restoreDraftPersistenceForTest());
  // A same-tab Gallery click checkpoints input even before the debounce and with denied storage.
  await page.locator("#example-details").evaluate((link) => {
    const set = window.Storage.prototype.setItem;
    try {
      window.Storage.prototype.setItem = () => {
        throw new Error("Storage denied by test");
      };
      link.click();
    } finally {
      window.Storage.prototype.setItem = set;
    }
  });
  await page.waitForURL(
    (url) =>
      url.pathname === root.pathname ||
      url.pathname === root.pathname + "index.html",
  );
  await page.goBack();
  await settled(page, "Shared sketch loaded");
  assert.equal(await editor.inputValue(), draft);
  assert.equal(await page.evaluate(() => window.communityEvaluated), undefined);
  await page.locator("#copy-link-btn").click();
  const shared = new URL(page.url());
  assert.equal(shared.searchParams.get("code"), draft);
  assert.equal(shared.searchParams.get("new"), "1");
  const second = await context.newPage();
  try {
    await second.goto(shared.href);
    await settled(second, "Shared sketch loaded");
    assert.equal(await second.locator("#code-editor").inputValue(), draft);
    assert.equal(
      await second.evaluate(() => window.communityEvaluated),
      undefined,
    );
  } finally {
    await second.close();
  }
  const before = page.url();
  page.once("dialog", (dialog) => dialog.dismiss());
  await page.locator("#example-select").selectOption(box);
  assert.equal(page.url(), before);
  assert.equal(await editor.inputValue(), draft);
  page.once("dialog", (dialog) => dialog.accept());
  await page.locator("#example-select").selectOption(box);
  await settled(page, "Scene committed (1)");
  assert.equal(new URL(page.url()).searchParams.has("new"), false);
  await page.goBack();
  await settled(page, "Shared sketch loaded");
  assert.equal(await editor.inputValue(), draft);
  assert.equal(await page.evaluate(() => window.communityEvaluated), undefined);
  const presetWins = new URL(page.url());
  presetWins.searchParams.set("example", box);
  await page.goto(presetWins.href);
  await settled(page, "Shared sketch loaded");
  assert.equal(await page.locator("#example-select").inputValue(), box);
  assert.equal(await editor.inputValue(), draft);
}

async function checkSameDocumentRecovery(page, root) {
  const url = new URL("playground/index.html?new=1&backend=webgl2", root);
  await page.goto(url.href);
  await settled(page, "New sketch ready");
  await page.locator("#example-select").selectOption(box);
  await settled(page, "Scene committed (1)");
  const studio = page.url();
  const skip = page.locator('.skip-link[href="#main-content"]');
  await skip.press("Enter");
  assert.equal(page.url(), studio);
  assert.equal(
    await page.evaluate(() => document.activeElement?.id),
    "main-content",
  );
  assert.equal(
    await page.locator("#status").textContent(),
    "Scene committed (1)",
  );
  const draft =
    "// Unsaved across same-document Back\nwindow.communityEvaluated = 1;\nsolid(1).out(o0);";
  await page.evaluate((code) => {
    const field = document.querySelector("#code-editor");
    const replace = window.history.replaceState;
    const set = window.Storage.prototype.setItem;
    window.restoreSameDocumentPersistenceForTest = () => {
      window.history.replaceState = replace;
      window.Storage.prototype.setItem = set;
    };
    window.history.replaceState = () => {
      throw new Error("History denied by test");
    };
    window.Storage.prototype.setItem = () => {
      throw new Error("Storage denied by test");
    };
    window.originalStageForTest = document.querySelector("#playground-canvas");
    field.value = code;
    field.dispatchEvent(new window.Event("input", { bubbles: true }));
    window.history.back();
  }, draft);
  await page
    .locator("#share-status")
    .filter({ hasText: "Could not save this draft" })
    .waitFor();
  await page.waitForURL(studio);
  assert.equal(await page.locator("#code-editor").inputValue(), draft);
  assert.equal(await page.locator("#example-select").inputValue(), box);
  assert.equal(
    await page.evaluate(
      () =>
        window.originalStageForTest ===
        document.querySelector("#playground-canvas"),
    ),
    true,
  );
  await page.evaluate(() => window.restoreSameDocumentPersistenceForTest());
  await page.locator("#copy-link-btn").click();
  await page.goBack();
  await settled(page, "New sketch ready");
  await page.goForward();
  await settled(page, "Shared sketch loaded");
  assert.equal(await page.locator("#code-editor").inputValue(), draft);
  assert.equal(await page.evaluate(() => window.communityEvaluated), undefined);
}

export async function checkCommunityRoutes(
  browser,
  baseUrl,
  { selectedBackend, hostedAssetUrl },
) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  try {
    await context.addInitScript(() => {
      window.galleryPermissions = 0;
      for (const method of ["getUserMedia", "getDisplayMedia"]) {
        const original = navigator.mediaDevices?.[method]?.bind(
          navigator.mediaDevices,
        );
        if (!original) continue;
        navigator.mediaDevices[method] = (...args) => {
          window.galleryPermissions++;
          return original(...args);
        };
      }
    });
    const page = await context.newPage();
    const root = selectedBackend(new URL("/", baseUrl));
    await checkCatalog(page, root, hostedAssetUrl);
    await checkBrowseReturn(page, root);
    await checkNeutralDraft(page, root, context);
    await checkSameDocumentRecovery(page, root);
    await checkComponentShare(page, root);
    const versions = await page.request.get(
      new URL("/docs/versions.json", baseUrl).href,
    );
    const prefixes = ["triode/"];
    const manifest = versions.ok() ? await versions.json() : {};
    if (manifest.generatedAt) {
      prefixes.push(
        ...manifest.versions.map((version) => `triode/docs/${version}/`),
      );
    }
    await checkCompatibility(page, root);
    for (const prefix of prefixes) {
      const mount = selectedBackend(new URL(prefix, baseUrl));
      await page.setViewportSize({ width: 390, height: 844 });
      await checkCatalog(page, mount, hostedAssetUrl);
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      );
      await page.goto(
        new URL(
          "examples/?q=thread&technique=liNEs&backend=webgl2#main-content",
          mount,
        ).href,
      );
      await page.waitForURL(
        (url) => url.pathname === mount.pathname + "index.html",
      );
      assert.equal(new URL(page.url()).hash, "#main-content");
      assert.equal(new URL(page.url()).searchParams.get("backend"), "webgl2");
      assert.equal(
        await page
          .getByRole("searchbox", { name: "Search sketches" })
          .inputValue(),
        "thread",
      );
      assert.equal(
        await page
          .locator('[data-filter="Lines"]')
          .getAttribute("aria-pressed"),
        "true",
      );
      await page.goto(new URL("examples/linestrip/thread.html", mount).href);
      await page.waitForURL(
        new URL("legacy-playground/examples/linestrip/thread.html", mount).href,
      );
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(
        new URL(
          "examples/index.html?example=archive-linestrip--thread&q=thread&technique=Lines",
          mount,
        ).href,
      );
      await page.waitForURL(
        (url) =>
          url.pathname ===
          new URL("archive/archive-linestrip--thread/index.html", mount)
            .pathname,
      );
      await page
        .locator('.sketch-stage[data-preview-state="playing"]')
        .waitFor({ timeout: 45000 });
      await page.locator("#archive-gallery").click();
      await page.waitForFunction(
        () => document.querySelector('input[name="q"]')?.value === "thread",
      );
      await checkCompatibility(page, mount);
    }
    console.log(
      `Community routes passed in Chromium ${browser.version()} at /, ${prefixes.join(", ")}`,
    );
  } finally {
    await context.close();
  }
}

export async function checkArchiveViewer(browser, baseUrl) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  try {
    const page = await context.newPage();
    const root = new URL("/triode/", baseUrl);
    for (const [id, original] of archived) {
      let delayedStyles = false;
      if (original === "linestrip/thread") {
        await page.route(
          "**/legacy-playground/assets/site.css",
          async (route) => {
            delayedStyles = true;
            await new Promise((resolve) => setTimeout(resolve, 500));
            await route.continue();
          },
          { times: 1 },
        );
      }
      await page.goto(root.href);
      await page.locator(`[data-sketch="${id}"] > a`).click();
      const entry = new URL(`archive/${id}/index.html`, root);
      assert.equal(new URL(page.url()).pathname, entry.pathname);
      const frozen = new URL(
        `legacy-playground/examples/${original}.html`,
        root,
      );
      assert.equal(
        await page.locator("#archive-original").evaluate((link) => link.href),
        frozen.href,
      );
      const stage = page.locator(".sketch-stage");
      const still = stage.locator("img");
      assert.ok((await still.getAttribute("alt")).trim());
      await stage.locator("iframe").waitFor({ state: "attached" });
      assert.equal(await stage.locator("iframe").count(), 1);
      const frame = page.frames().find((frame) => frame.url() === frozen.href);
      assert.ok(
        frame ||
          (await page.waitForEvent("framenavigated", {
            predicate: (f) => f.url() === frozen.href,
          })),
      );
      await stage
        .and(page.locator('[data-preview-state="playing"]'))
        .waitFor({ timeout: 45000 });

      if (original === "linestrip/thread") assert.equal(delayedStyles, true);

      const liveFrame = page
        .frames()
        .find((frame) => frame.url() === frozen.href);
      await liveFrame.evaluate(() => {
        const banner = document.querySelector("#error-banner");
        banner.textContent = "Renderer lost during archive smoke";
        banner.hidden = false;
        banner.style.display = "block";
      });
      const failed = stage.and(page.locator('[data-preview-state="failed"]'));
      await failed.waitFor({ timeout: 15000 });
      assert.ok(await still.isVisible());
      assert.match(
        await page.locator(".sketch-preview-status").textContent(),
        /Renderer lost/,
      );
      await page.locator("[data-preview-action]").click();
      await stage
        .and(page.locator('[data-preview-state="playing"]'))
        .waitFor({ timeout: 45000 });
      assert.equal(await stage.locator("iframe").count(), 1);

      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(entry.href);
      assert.equal(await stage.locator("iframe").count(), 0);
      assert.ok(await still.isVisible());
      await page.locator("[data-preview-action]").click();
      await stage
        .and(page.locator('[data-preview-state="playing"]'))
        .waitFor({ timeout: 45000 });
      await page.emulateMedia({ reducedMotion: "no-preference" });
    }
    console.log(
      "Pinned Box and Linestrip Thread passed under the project prefix with archive retry and reduced motion",
    );
  } finally {
    await context.close();
  }
}

import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";

const example = "terrain-component-pilot-jsx";
const title = "Terrain Component Pilot";
const sceneCue = "renderScene(";
const liveKey = (name) => `component:o0:terrain-surface:${name}:relief`;
const planeVertices = (subdivisions) => (subdivisions + 1) ** 2;

function installTerrainProbe() {
  window.observeTriodePlayground = (runtime, host, _getLoop, { DataUtils }) => {
    const tick = runtime.tick.bind(runtime);
    // Keep painting and feedback drawing while holding the shader clock for pixel comparisons.
    let moving = false;
    runtime.tick = (delta) => tick(moving ? delta : 0);
    const present = runtime.presentation.draw;
    let displayedFrames = 0;
    let presented;
    runtime.presentation.draw = function (...args) {
      displayedFrames++;
      presented = args[3] ? "all" : args[1].label;
      return present.apply(this, args);
    };
    const run = host.run;
    let evaluations = 0;
    host.run = (lease, evaluate, options) =>
      run(
        lease,
        (scope) => {
          evaluations++;
          return evaluate(scope);
        },
        options,
      );
    const passIds = new WeakMap();
    let nextPass = 0;
    const passId = (pass) => {
      if (!passIds.has(pass)) passIds.set(pass, ++nextPass);
      return passIds.get(pass);
    };
    const pixels = async (slot) => {
      const target = runtime.o[slot].history.read;
      const { width, height } = target;
      const data = await runtime.renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height);
      return { data, width, height };
    };
    const references = new Map();
    window.terrainPilot = {
      frameCount: () => displayedFrames,
      setMoving: (enabled) => { moving = enabled; },
      presentation: () => ({
        presented,
        authored: runtime.isRenderingAll ? "all" : runtime.output.label,
        evaluations,
      }),
      snapshot: () => {
        const { o } = runtime;
        const scene = o[0].passes[0]?.scene;
        const surfaces = Object.fromEntries(["Ridge", "Basin", "Shelf"].flatMap((name) => {
          const mesh = scene?.getObjectByName(name);
          return mesh ? [[name, [mesh.geometry.type, mesh.geometry.attributes.position.count]]] : [];
        }));
        return {
          rendering: runtime.rendering,
          commit: host.inspect(o[0]).commit,
          liveParams: host.inspect(o[0]).liveParams,
          passes: o.map((output) => output.passes.map(passId)),
          display: runtime.output.label,
          surfaces,
        };
      },
      remember: async (slot) => { references.set(slot, await pixels(slot)); },
      changes: async (slot) => {
        const { data: before, width, height } = references.get(slot);
        const current = await pixels(slot);
        if (width !== current.width || height !== current.height) throw new Error("Terrain probe resized");
        const changed = [0, 0];
        const visible = [0, 0];
        for (let i = 0; i < before.length; i += 4) {
          const x = (i / 4) % width;
          const side = x < width / 2 ? 0 : 1;
          for (let channel = 0; channel < 3; channel++) {
            const offset = i + channel;
            const from = DataUtils.fromHalfFloat(before[offset]);
            const to = DataUtils.fromHalfFloat(current.data[offset]);
            if (Math.abs(to) > 0.1) visible[side]++;
            if (Math.abs(to - from) > 0.05) changed[side]++;
          }
        }
        return { changed, visible };
      },
    };
  };
}

export async function checkTerrainComponentPilot(
  browser,
  baseUrl,
  { selectedBackend, checkRenderer, waitForCueStatus, runCueBlock, splitSite },
) {
  const context = await browser.newContext({
    viewport: { width: 1260, height: 900 },
  });
  try {
    const evidence = process.env.TRIODE_REHEARSAL_OUTPUT;
    if (evidence) await mkdir(evidence, { recursive: true });
    await context.addInitScript(installTerrainProbe);
    if (splitSite) {
      await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: baseUrl });
      await context.route("**/*", (route) => {
        const { origin } = new URL(route.request().url());
        return [baseUrl, splitSite.rendererOrigin].includes(origin) ? route.continue() : route.abort();
      });
    }
    const tab = await context.newPage();
    const activeRenderer = async (tab) => {
      if (!splitSite) return tab;
      const element = await tab.locator("#app-main iframe").elementHandle();
      const frame = await element.contentFrame();
      assert(frame, "Expected the mounted renderer");
      await frame.waitForURL((url) => url.origin === splitSite.rendererOrigin);
      return frame;
    };
    const controls = splitSite ? tab.frameLocator("#app-main iframe") : tab;
    const galleryUrl = selectedBackend(new URL(splitSite?.galleryPath ?? "/", baseUrl));
    assert.equal((await tab.goto(galleryUrl.href)).status(), 200);
    await tab.getByRole("link", { name: title, exact: true }).click();
    let page = await activeRenderer(tab);
    await waitForCueStatus(page, "");
    assert.equal(new URL(tab.url()).searchParams.get("example"), example);
    assert.match(await controls.locator("#sketch-source-link").getAttribute("href"),
      /\/site\/playground-r3f\/components\/terrain-surface\.jsx$/);
    assert.match(await controls.locator("#component-guide-link").getAttribute("href"), /#terrain-component-pilot$/);
    const status = controls.locator("#status");
    const editor = controls.getByLabel("Scene cue");
    const row = (name, control) => controls.locator(`[data-component="${name}"] [data-control="${control}"]`);
    const value = (name, control) => row(name, control).getByRole("spinbutton");
    const snapshot = () => page.evaluate(() => window.terrainPilot.snapshot());
    const remember = (slot) => page.evaluate((slot) => window.terrainPilot.remember(slot), slot);
    const changes = (slot) => page.evaluate((slot) => window.terrainPilot.changes(slot), slot);
    const afterFrames = async () => {
      const before = await page.evaluate(() => window.terrainPilot.frameCount());
      await page.waitForFunction((frame) => window.terrainPilot.frameCount() >= frame + 3, before);
    };
    const run = async (source, marker) => {
      const previous = await status.textContent();
      await runCueBlock(editor, source, marker);
      await waitForCueStatus(page, previous);
      return snapshot();
    };
    const runFull = async () => {
      const previous = await status.textContent();
      await editor.press("Control+Shift+Enter");
      await waitForCueStatus(page, previous);
      return snapshot();
    };
    const outputPicker = controls.locator("#inspect-output");
    const outputOptions = () => outputPicker.locator("option").evaluateAll((options) => options.map(({ value }) => value));
    const jump = controls.locator("#jump-to-cue");
    const returnToAuthored = controls.locator("#return-authored-output");
    const presentation = () =>
      page.evaluate(() => window.terrainPilot.presentation());
    const waitForDisplay = (display) =>
      page.waitForFunction(
        (target) => window.terrainPilot.presentation().presented === target,
        display,
      );
    const inspectHeightAndJump = async ({ narrow = false, screenshot } = {}) => {
      const before = await presentation();
      const installed = await snapshot();
      await outputPicker.selectOption("o2");
      await waitForDisplay("o2");
      await jump.click();
      const selected = await editor.evaluate((input) =>
        input.value.slice(input.selectionStart, input.selectionEnd),
      );
      assert.match(
        selected.trim(),
        /^\/\/ Height[^\n]*\nconst height[^\n]*\nheight\.out\(o2,[^\n]*\);$/,
      );
      assert.deepEqual(await presentation(), { ...before, presented: "o2" });
      assert.deepEqual(await snapshot(), installed);
      if (narrow) assert.equal(await controls.locator("#code-tab").getAttribute("aria-selected"), "true");
      if (evidence && screenshot) await tab.screenshot({ path: path.join(evidence, screenshot) });
      if (narrow) await controls.locator("#preview-tab").click();
      await returnToAuthored.click();
      await waitForDisplay(before.authored);
      assert.deepEqual(await presentation(), {
        ...before,
        presented: before.authored,
      });
    };
    const assertRejected = async (source, reason) => {
      await runCueBlock(editor, source, sceneCue);
      await status.filter({ hasText: reason }).waitFor();
      assert.equal(await status.getAttribute("data-state"), "error");
    };

    let score = await editor.inputValue();
    assert.deepEqual(await outputOptions(), ["", "o0", "o1", "o2", "o3"]);
    await inspectHeightAndJump({ screenshot: "terrain-height-desktop.png" });
    await runFull();
    await inspectHeightAndJump();
    await tab.setViewportSize({ width: 390, height: 844 });
    await controls.locator("#preview-tab").click();
    await inspectHeightAndJump({ narrow: true, screenshot: "terrain-height-phone-viewport.png" });
    await tab.setViewportSize({ width: 1260, height: 900 });

    await outputPicker.selectOption("o2");
    await waitForDisplay("o2");
    await run(score.replace("render(o3);", "render();"), "render();");
    assert.equal((await presentation()).authored, "all");
    assert.equal((await presentation()).presented, "o2");
    await returnToAuthored.click();
    await waitForDisplay("all");
    await outputPicker.selectOption("o3");
    await waitForDisplay("o3");
    await returnToAuthored.click();
    await waitForDisplay("all");
    await run(score, "render(o3);");
    await waitForDisplay("o3");
    const authored = await presentation();
    for (const output of ["o0", "o1", "o3", "o3"]) {
      await outputPicker.selectOption(output);
      await waitForDisplay(output);
      assert.deepEqual(await presentation(), { ...authored, presented: output });
      await returnToAuthored.click();
      await waitForDisplay("o3");
    }

    const beforeFailure = await snapshot();
    await remember(3);
    await page.evaluate(() => window.terrainPilot.setMoving(true));
    const failMarker = 'throw new Error("Height rehearsal error");';
    const brokenHeight = score.replace(
      "height.out(o2,",
      failMarker + "\nheight.out(o2,",
    );
    await runCueBlock(editor, brokenHeight, failMarker);
    await status.filter({ hasText: "Height rehearsal error" }).waitFor();
    const error = controls.locator("#error");
    assert.match(await error.textContent(), /Height/);
    const expectedLine = brokenHeight
      .slice(0, brokenHeight.indexOf(failMarker))
      .split("\n").length;
    assert.match(
      await error.textContent(),
      new RegExp(`(?:Line ${expectedLine}\\b|${expectedLine}:\\d+)`, "i"),
    );
    if (evidence) await tab.screenshot({ path: path.join(evidence, "terrain-height-error.png") });
    await afterFrames();
    assert.deepEqual(await snapshot(), beforeFailure);
    const errorFeedback = await changes(3);
    assert.ok(errorFeedback.changed.some((count) => count > 100), JSON.stringify(errorFeedback));
    await page.evaluate(() => window.terrainPilot.setMoving(false));
    await outputPicker.selectOption("o2");
    assert.equal(await jump.isDisabled(), true);
    assert.match(
      await controls.locator("#inspection-status").textContent(),
      /cue/i,
    );
    await returnToAuthored.click();
    await waitForDisplay("o3");

    const withoutLocation = 'throw "Height rehearsal without location";';
    await runCueBlock(editor, brokenHeight.replace(failMarker, withoutLocation), withoutLocation);
    await status.filter({ hasText: "Height rehearsal without location" }).waitFor();
    assert.match(await error.textContent(), /Cue failed · Height\n/);
    assert.doesNotMatch(await error.textContent(), /^Line \d+/m);
    await afterFrames();
    assert.deepEqual(await snapshot(), beforeFailure);

    await run(score, "const height");
    await inspectHeightAndJump();

    const ambiguous = score + "\n\nsolid(0.5).out(o2);";
    await editor.fill(ambiguous);
    await runFull();
    await outputPicker.selectOption("o2");
    await waitForDisplay("o2");
    assert.equal(await jump.isDisabled(), true);
    await returnToAuthored.click();
    await editor.fill(score);
    await runFull();
    await inspectHeightAndJump();

    const initial = await snapshot();
    checkRenderer(initial.rendering);
    assert.equal(initial.display, "o3");
    assert.ok(initial.passes.every((passes) => passes.length === 1));
    for (const name of ["Ridge", "Basin"]) {
      const group = controls.locator(`[data-component="${name}"]`);
      await group.getByRole("group", { name: "Surface" }).waitFor();
      await group.getByRole("group", { name: "Geometry" }).waitFor();
      assert.equal(await row(name, "relief").getAttribute("data-parameter-state"), "live");
      assert.match(await row(name, "subdivisions").textContent(), /Requires Run/);
      assert.deepEqual(initial.surfaces[name], ["PlaneGeometry", planeVertices(64)]);
    }
    await remember(0);
    await value("Ridge", "relief").fill("1.1");
    await afterFrames();
    const live = await snapshot();
    assert.equal(live.liveParams[liveKey("Ridge")], 1.1);
    assert.equal(live.liveParams[liveKey("Basin")], initial.liveParams[liveKey("Basin")]);
    assert.deepEqual(live.passes, initial.passes);
    assert.deepEqual(live.surfaces, initial.surfaces);
    const livePixels = await changes(0);
    assert.ok(livePixels.visible.every((count) => count > 100), JSON.stringify(livePixels));
    assert.ok(livePixels.changed[0] > 100 && livePixels.changed[1] < livePixels.changed[0] * 0.04,
      `Relief must affect Ridge alone: ${JSON.stringify(livePixels)}`);

    await value("Ridge", "subdivisions").fill("24");
    assert.equal(await row("Ridge", "subdivisions").getAttribute("data-parameter-state"), "pending");
    assert.deepEqual((await snapshot()).surfaces, initial.surfaces);
    const subdivided = await run(score, sceneCue);
    assert.equal(await row("Ridge", "subdivisions").getAttribute("data-parameter-state"), "applied");
    assert.deepEqual(subdivided.surfaces.Ridge, ["PlaneGeometry", planeVertices(24)]);
    assert.deepEqual(subdivided.surfaces.Basin, initial.surfaces.Basin);
    assert.deepEqual(subdivided.passes.slice(1), initial.passes.slice(1));

    const producerResults = [];
    let prior = subdivided;
    for (const [from, to, marker, slot] of [
      ["fbm(0.7", "fbm(1.3", "const height", 2],
      ["osc(36", "osc(17", "const paint", 1],
    ]) {
      await remember(0);
      await remember(3);
      score = score.replace(from, to);
      const next = await run(score, marker);
      assert.notDeepEqual(next.passes[slot], prior.passes[slot]);
      assert.deepEqual(next.passes.filter((_, index) => index !== slot),
        prior.passes.filter((_, index) => index !== slot));
      assert.equal(next.commit, prior.commit);
      assert.equal(next.display, "o3");
      await afterFrames();
      const scene = await changes(0);
      const feedback = await changes(3);
      assert.ok(scene.changed.every((count) => count > 100), JSON.stringify(scene));
      assert.ok(feedback.changed.every((count) => count > 100), JSON.stringify(feedback));
      producerResults.push({ marker, scene: scene.changed, feedback: feedback.changed });
      prior = next;
    }
    score = score.replace("0.09)", "0.14)");
    const feedbackEdit = await run(score, "src(o3).scale");
    assert.deepEqual(feedbackEdit.passes.slice(0, 3), prior.passes.slice(0, 3));
    assert.notDeepEqual(feedbackEdit.passes[3], prior.passes[3]);
    assert.equal(feedbackEdit.display, "o3");
    prior = feedbackEdit;

    await value("Basin", "relief").fill("0.24");
    await value("Basin", "subdivisions").fill("40");
    assert.equal(await row("Basin", "subdivisions").getAttribute("data-parameter-state"), "pending");
    assert.deepEqual((await snapshot()).surfaces.Basin, initial.surfaces.Basin);
    const beforeExtension = await run(score, sceneCue);
    assert.equal(await row("Basin", "subdivisions").getAttribute("data-parameter-state"), "applied");
    assert.deepEqual(beforeExtension.surfaces.Basin, ["PlaneGeometry", planeVertices(40)]);
    await remember(0);
    await remember(3);
    const ridgePosition = "position={[-1.17, 0, 0]}";
    score = score.replace(ridgePosition,
      ridgePosition + " geometry={sides => <circleGeometry args={[0.95, sides]} />}");
    const extension = await run(score, sceneCue);
    assert.deepEqual(extension.surfaces.Ridge, ["CircleGeometry", 26]);
    assert.deepEqual(extension.surfaces.Basin, beforeExtension.surfaces.Basin);
    assert.deepEqual(extension.liveParams, { [liveKey("Ridge")]: 1.1, [liveKey("Basin")]: 0.24 });
    assert.deepEqual(extension.passes.slice(1), prior.passes.slice(1));
    await afterFrames();
    const extensionPixels = await changes(0);
    assert.ok(extensionPixels.changed[0] > 100 && extensionPixels.changed[1] < extensionPixels.changed[0] * 0.04,
      `Extension must affect Ridge alone: ${JSON.stringify(extensionPixels)}`);
    const extensionFeedback = await changes(3);
    assert.ok(extensionFeedback.changed[0] > 100, JSON.stringify(extensionFeedback));
    await remember(0);

    for (const [failed, reason] of [
      [score.replace('name="Basin"', 'name="Ridge"'), /duplicate/i],
      [score.replace('name="Basin"', ''), /stable name/],
      [score.replace("sides => <circleGeometry args={[0.95, sides]} />", "() => <bufferGeometry />"),
        /position, normal, and UV/],
    ]) {
      await assertRejected(failed, reason);
      assert.deepEqual(await snapshot(), extension);
      assert.equal(await value("Basin", "relief").inputValue(), "0.24");
      assert.equal(await value("Ridge", "subdivisions").inputValue(), "24");
      await afterFrames();
      assert.deepEqual((await changes(0)).changed, [0, 0]);
    }

    await editor.fill(score);
    await tab.getByRole("button", { name: "Copy Link" }).click();
    if (splitSite) await tab.locator("#app-status").filter({ hasText: "Link copied." }).waitFor();
    const shared = new URL(splitSite
      ? await tab.evaluate(() => navigator.clipboard.readText())
      : tab.url());
    assert.equal(shared.origin, baseUrl);
    assert.equal(shared.searchParams.get("code"), score);
    assert.deepEqual(JSON.parse(shared.searchParams.get("params")), {
      [liveKey("Ridge")]: 1.1,
      "component:o0:terrain-surface:Ridge:subdivisions": 24,
      [liveKey("Basin")]: 0.24,
      "component:o0:terrain-surface:Basin:subdivisions": 40,
    });
    const shareTab = await context.newPage();
    assert.equal((await shareTab.goto(shared.href)).status(), 200);
    const reopened = await activeRenderer(shareTab);
    await reopened.locator("#status").filter({ hasText: "Shared sketch loaded" }).waitFor();
    assert.equal(await reopened.locator("[data-component]").count(), 0);
    const sharedEditor = reopened.getByLabel("Scene cue");
    assert.equal(await sharedEditor.inputValue(), score);
    // Hydration must survive publishing only a producer before the scene is run.
    await runCueBlock(sharedEditor, score, "const height");
    await waitForCueStatus(reopened, "");
    assert.equal(await reopened.locator("[data-component]").count(), 0);
    await sharedEditor.press("Control+Shift+Enter");
    await waitForCueStatus(reopened, "Scene committed (1)");
    const replay = await reopened.evaluate(() => window.terrainPilot.snapshot());
    assert.equal(replay.display, "o3");
    assert.deepEqual(replay.surfaces, extension.surfaces);
    assert.deepEqual(replay.liveParams, extension.liveParams);
    assert.ok(replay.passes.every((passes) => passes.length === 1));
    await shareTab.close();

    // Textured Box only claims o0. A delayed feedback cue must lose its lease when this draft closes.
    const feedbackCue = "src(o3).scale";
    const delayed = score.replace(feedbackCue,
      "await new Promise(resolve => { window.releaseTerrainCue = resolve; });\ntry {\n" + feedbackCue)
      .replace(".layer(src(o0)).out(o3);", ".layer(src(o0)).out(o3);\n} finally { window.terrainCueAttempted = true; }");
    await runCueBlock(editor, delayed, "await new Promise");
    await page.waitForFunction(() => typeof window.releaseTerrainCue === "function");
    await editor.fill(score);
    const previous = await status.textContent();
    const selector = controls.locator("#example-select");
    if (splitSite) {
      const confirmation = tab.getByRole("dialog", { name: "Switch sketches?" });
      await selector.selectOption("textured-box-jsx");
      await confirmation.getByRole("button", { name: "Cancel" }).click();
      assert.equal(await editor.inputValue(), score);
      assert.equal(await selector.inputValue(), example);
      await controls.locator("#example-select:focus").waitFor();
      await selector.selectOption("textured-box-jsx");
      const departing = page;
      const detached = tab.waitForEvent("framedetached", { predicate: (frame) => frame === departing });
      await confirmation.getByRole("button", { name: "Switch", exact: true }).click();
      await detached;
      assert.equal(departing.isDetached(), true);
      await tab.waitForURL((url) => url.searchParams.get("example") === "textured-box-jsx");
      page = await activeRenderer(tab);
      await waitForCueStatus(page, "");
    } else {
      tab.on("dialog", (dialog) => dialog.accept());
      await selector.selectOption("textured-box-jsx");
      await waitForCueStatus(page, previous);
    }
    assert.equal(await controls.locator("[data-component]").count(), 0);
    const switched = await snapshot();
    assert.deepEqual(switched.passes.map((passes) => passes.length), [1, 0, 0, 0]);
    assert.deepEqual(await outputOptions(), ["", "o0"]);
    if (splitSite) {
      assert.equal(await page.evaluate(() => window.terrainCueAttempted), undefined);
    } else {
      await page.evaluate(() => window.releaseTerrainCue());
      await page.waitForFunction(() => window.terrainCueAttempted === true);
    }
    await afterFrames();
    assert.deepEqual(await snapshot(), switched);
    await tab.goBack();
    page = await activeRenderer(tab);
    await status.filter({ hasText: "Shared sketch loaded" }).waitFor();
    assert.equal(await editor.inputValue(), score);
    const restored = await runFull();
    assert.deepEqual(restored.surfaces, extension.surfaces);
    assert.deepEqual(restored.liveParams, extension.liveParams);

    const renamed = await run(score.replace('name="Basin"', 'name="Shelf"'), sceneCue);
    assert.equal(await controls.locator('[data-component="Basin"]').count(), 0);
    assert.equal(await value("Shelf", "relief").inputValue(), "0.6");
    assert.deepEqual(renamed.surfaces.Shelf, initial.surfaces.Basin);
    assert.deepEqual(renamed.surfaces.Ridge, extension.surfaces.Ridge);
    assert.deepEqual(renamed.passes.slice(1), restored.passes.slice(1));
    if (splitSite) {
      await tab.goForward();
      await tab.waitForURL((url) => url.searchParams.get("example") === "textured-box-jsx");
      await status.filter({ hasText: "Run to apply it." }).waitFor();
    }

    console.log(
      JSON.stringify({
        score: title,
        rendering: initial.rendering,
        livePixels,
        producers: producerResults,
        subdivision: subdivided.surfaces.Ridge,
        extension: extension.surfaces,
        extensionPixels,
        extensionFeedback,
        feedbackEdited: true,
        switchPassCounts: switched.passes.map((passes) => passes.length),
        lateFeedbackRetired: true,
        share: replay.liveParams,
        failuresRetained: true,
        backRestored: true,
        ...(splitSite && { forwardRestoredForReview: true, rendererOrigin: splitSite.rendererOrigin }),
        inspectedFreshAndWholeBuffer: true,
        phoneViewportJump: true,
        authoredAllRestored: true,
        failedHeightLocation: expectedLine,
        errorFeedback,
        ambiguousProducerWithheld: true,
        renamed: renamed.surfaces,
      }),
    );
  } finally {
    await context.close();
  }
}

import assert from "node:assert/strict";
import { chromium, firefox } from "playwright";

const url = process.env.TRIODE_PREVIEW_URL
  ?? "http://127.0.0.1:8772/site/playground-r3f/preview.html";
const browserName = process.argv.includes("--firefox") ? "firefox" : "chromium";
const launcher = browserName === "firefox" ? firefox : chromium;
const browser = await launcher.launch({
  headless: !process.argv.includes("--headed"),
  timeout: 15000,
  ...(browserName === "chromium" ? { channel: "chrome" } : {}),
});
const page = await browser.newPage({ viewport: { width: 1000, height: 780 } });
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));

try {
  const response = await page.goto(url);
  assert.equal(response.status(), 200);
  const editor = page.getByLabel("Scene cue");
  const build = await page.locator('body script[type="module"]').getAttribute("src");
  const get = () => page.evaluate(() => window.sampleTriodePreview());
  const awaitStatus = (expected) => page.waitForFunction(
    (text) => document.querySelector("output").textContent.includes(text),
    expected, { timeout: 8000 },
  );
  await awaitStatus("Scene committed (1)");
  const original = await editor.inputValue();
  const stage = page.getByLabel("Triode stage");
  const rect = await stage.boundingBox();
  const initial = await get();
  await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width / 2 + 32, rect.y + rect.height / 2 + 20, { steps: 4 });
  await page.mouse.up();
  const baseline = await get();
  assert.notDeepEqual(baseline.pose, initial.pose);
  assert.equal(baseline.refBound, true);
  assert.ok(baseline.scenePixel[3] > 0.95, JSON.stringify(baseline.scenePixel));

  const changes = [];
  const assertContinuity = (before, after) => {
    assert.equal(after.mesh, baseline.mesh);
    assert.equal(after.camera, baseline.camera);
    assert.deepEqual(after.pose, baseline.pose);
    assert.deepEqual(after.textureIds, baseline.textureIds);
    assert.ok(after.rotation > before.rotation, "the live cube advances");
    assert.equal(after.callbacks, 1);
    assert.equal(after.refBound, true);
  };
  async function run(label, source, expected, rejected) {
    const before = await get();
    await page.evaluate(() => window.recordTriodePreview());
    await editor.fill(source);
    await page.getByRole("button", { name: "Run" }).click();
    await awaitStatus(expected);
    const statusFrame = (await get()).frame;
    await page.waitForFunction((frame) => window.inspectTriodePreview().frame > frame + 3, statusFrame);
    const after = await get();
    const frames = await page.evaluate(() => window.readTriodePreview());
    assertContinuity(before, after);
    if (rejected) assert.equal(after.commit, before.commit);
    else assert.ok(after.commit > before.commit);
    changes.push({ label, before, after, frames });
    return { before, after, frames };
  }

  await run("Malformed JSX", "// @cue writes=o2\n" + original.replace("<boxGeometry />", "<boxGeometry >"), "Parse:", true);
  await run("JSX mount", original.replace("function Spin() {", "function Spin() { throw new Error('bad JSX render');"),
    "JSX: bad JSX render", true);
  await run("Invalid shader", original.replace("<TriodeMaterial signal={src(o1)} />",
    '<nodeMaterial fragmentNode={TSL.expression("triode_undefined_value", "vec4")} />'), "Shader:", true);

  const firstDraw = original.replace("const cube", "let draws = 0;\nconst cube")
    .replace("<mesh ref={cube}>",
      "<mesh ref={cube} onBeforeRender={() => { if (++draws === 2) throw new Error('first publication draw'); }}>");
  const abort = await run("First publication draw", firstDraw, "Draw: first publication draw", true);
  const retained = abort.frames.findIndex((frame, index) => {
    const previous = abort.frames[index - 1];
    const next = abort.frames[index + 1];
    return previous && next
      && frame.readIds.slice(0, 3).every((id, i) => id === previous.readIds[i] && id !== next.readIds[i]);
  });
  assert.ok(retained > 0, "the aborted tick retains the o0/o1/o2 read pointers");
  const [prior, aborted] = abort.frames.slice(retained - 1, retained + 1);
  assert.ok(aborted.rotation > prior.rotation);
  assert.deepEqual(aborted.scenePixel, prior.scenePixel);

  const material = original.replace("src(o1)", "solid(0.9, 0.05, 0.02)");
  const edited = await run("Material edit", material, "Scene committed", false);
  assert.ok(edited.after.scenePixel[0] > edited.after.scenePixel[2], "edited material reaches the GPU");

  const rate = await run("Spin-rate edit", material.replace("0.8 * dt", "1.6 * dt"), "Scene committed", false);
  const commits = rate.frames.filter((frame) => frame.commit === rate.after.commit);
  assert.ok(commits.length >= 2);
  const first = rate.frames.indexOf(commits[0]);
  assert.ok(first > 0);
  assert.ok(Math.abs(commits[0].rotation - rate.frames[first - 1].rotation
    - 0.8 * (commits[0].time - rate.frames[first - 1].time)) < 1e-6, "commit retains accumulated phase");
  const elapsed = commits.at(-1).time - commits[0].time;
  assert.ok(elapsed > 0);
  assert.ok(Math.abs((commits.at(-1).rotation - commits[0].rotation) / elapsed - 1.6) < 1e-6);
  const ranges = [];
  async function rangeRun(label, source, from, to, action, expected, shouldCommit) {
    const before = await get();
    await editor.fill(source);
    await editor.evaluate((el, [start, end]) => {
      el.focus();
      el.setSelectionRange(start, end);
    }, [from, to]);
    if (action === "Run") await page.getByRole("button", { name: "Run" }).click();
    else await editor.press(action);
    await awaitStatus(expected);
    const after = await get();
    assert.equal(after.commit > before.commit, shouldCommit);
    assert.equal(after.mesh, baseline.mesh);
    ranges.push({ label, before: before.commit, after: after.commit });
  }
  const malformedNeighbor = "const broken = <mesh>\n\n";
  await rangeRun("Selected cue with invalid neighbor", malformedNeighbor + original,
    malformedNeighbor.length, malformedNeighbor.length + original.length, "Run", "Scene committed", true);
  const multiline = original.replace("ref={cube}", "ref={\n\n  cube\n}");
  const nested = multiline.indexOf("  cube\n") + 3;
  const block = multiline + "\n\nthrow new Error('neighbor must not run');";
  await rangeRun("Multiline JSX block", block, nested, nested, "Alt+Enter", "Scene committed", true);
  const physicalLine = block.indexOf("renderScene(") + 2;
  await rangeRun("Incomplete line diagnostic", block, physicalLine, physicalLine,
    "Control+Enter", "Try Block Run", false);
  const oneLine = original.replace(/\s*\n\s*/g, " ");
  await rangeRun("Complete physical line", "throw new Error('neighbor');\n" + oneLine, 38, 38,
    "Control+Enter", "Scene committed", true);
  await rangeRun("Whole buffer ignores selection", original, 0, 4,
    "Control+Shift+Enter", "Scene committed", true);

  const transactions = {};
  async function fullCue(text, expected) {
    await editor.fill(text);
    await editor.press("Control+Shift+Enter");
    if (expected) await awaitStatus(expected);
  }

  // Both output writes and presentation share one publication result.
  const beforeAtomic = await get();
  await fullCue("solid(0, 0.8, 0).out(o1); render(o1);\n" + firstDraw,
    "Draw: first publication draw");
  const afterFailedAtomic = await get();
  assert.equal(afterFailedAtomic.commit, beforeAtomic.commit);
  assert.equal(afterFailedAtomic.display, beforeAtomic.display);
  assert.deepEqual(afterFailedAtomic.patternPixel, beforeAtomic.patternPixel);
  await fullCue("solid(0, 0.8, 0).out(o1); render(o1);\n" + material, "Scene committed");
  const afterAtomic = await get();
  assert.ok(afterAtomic.commit > afterFailedAtomic.commit);
  assert.equal(afterAtomic.display, "o1");
  assert.ok(afterAtomic.patternPixel[1] > 0.75);
  assert.ok(afterAtomic.scenePixel[0] > 0.75);
  transactions.atomic = { beforeAtomic, afterFailedAtomic, afterAtomic };

  const beforeRace = afterAtomic;
  await page.evaluate(() => {
    window.cueWaiting = false;
    window.cueGate = new Promise((resolve) => { window.resolveCue = resolve; });
  });
  await fullCue("window.cueWaiting = true; await window.cueGate;\n" + original);
  await page.waitForFunction(() => window.cueWaiting === true);
  await fullCue("solid(0.15, 0.25, 0.5).out(o1); render(o0);", "Scene committed");
  const independent = await get();
  assert.equal(independent.commit, beforeRace.commit);
  assert.deepEqual(independent.patternPixel, baseline.patternPixel);
  await fullCue("// @cue writes=o2\nrenderScene(<mesh>", "Parse:");
  await page.evaluate(() => window.resolveCue());
  await page.waitForFunction((frame) => window.inspectTriodePreview().frame > frame + 5, independent.frame);
  const afterRace = await get();
  assert.equal(afterRace.commit, beforeRace.commit);
  assert.equal(afterRace.display, "o0");
  await awaitStatus("Parse:");
  transactions.failedSupersession = { beforeRace, independent, afterRace };

  const portals = "{\n" + original + "\n}\n{\n"
    + original.replace("  o2,", "  o3,").replace("controls: true", "controls: false") + "\n}";
  await fullCue(portals, "Scene committed");
  const dual = await get();
  assert.equal(dual.commit, dual.otherScene.commit);
  assert.notEqual(dual.mesh, dual.otherScene.mesh);
  assert.notEqual(dual.camera, dual.otherScene.camera);

  const draft = "throw new Error('resize must not execute the draft')";
  await editor.fill(draft);
  await page.setViewportSize({ width: 416, height: 760 });
  await page.waitForFunction(() => window.inspectTriodePreview().stageSize[0] < 480);
  const resized = await get();
  assert.equal(resized.commit, dual.commit);
  assert.equal(resized.mesh, dual.mesh);
  assert.equal(resized.camera, dual.camera);
  assert.equal(resized.otherScene.commit, dual.otherScene.commit);
  assert.ok(resized.time > dual.time);
  await page.setViewportSize({ width: 1000, height: 780 });
  await page.waitForFunction(() => window.inspectTriodePreview().stageSize[0] === 480);
  transactions.resize = { dual, resized };

  let current = await get();
  const resets = [];
  for (let cycle = 0; cycle < 6; cycle++) {
    await page.evaluate(() => window.recordTriodePreview());
    await page.getByRole("button", { name: "Clear Scene" }).click();
    await awaitStatus("Scene cleared");
    const cleared = await get();
    assert.equal(cleared.mesh, undefined);
    assert.equal(cleared.camera, baseline.camera);
    assert.deepEqual(cleared.pose, baseline.pose);
    assert.deepEqual(cleared.textureIds, baseline.textureIds);
    assert.deepEqual(cleared.scenePixel, [0, 0, 0, 0]);
    assert.deepEqual(cleared.patternPixel, baseline.patternPixel);
    assert.equal(cleared.callbacks, 0);
    await editor.fill(material.replace("0.8 * dt", "1.6 * dt"));
    await page.getByRole("button", { name: "Run" }).click();
    await awaitStatus("Scene committed");
    const remounted = await get();
    assert.notEqual(remounted.mesh, current.mesh);
    assert.equal(remounted.camera, baseline.camera);
    assert.deepEqual(remounted.pose, baseline.pose);
    assert.deepEqual(remounted.textureIds, baseline.textureIds);
    assert.ok(remounted.time > cleared.time && cleared.time > current.time);
    const frames = await page.evaluate(() => window.readTriodePreview());
    const firstEmpty = frames.find((frame) => frame.commit === cleared.commit);
    assert.deepEqual(firstEmpty.scenePixel, [0, 0, 0, 0]);
    resets.push({ cleared, remounted, frames });
    current = remounted;
  }
  const pulseCue = `solid(() => window.triodePulseValue || 0, 0, 0, 1).out(o1);
${original}
src(o2).out(o3);
solid(0, 0, 0, 1).layer(src(o2)).blend(src(o0), 0.5).out(o0);
render(o0);`;
  await fullCue(pulseCue, "Scene committed");
  const pulseStart = (await get()).frame;
  await page.waitForFunction((frame) => window.inspectTriodePreview().frame > frame + 12, pulseStart);
  await page.evaluate(() => window.recordTriodePreview());
  const peak = await page.evaluate(() => window.scheduleTriodePulse());
  await page.waitForFunction((frame) => window.inspectTriodePreview().frame > frame + 6, peak);
  const captured = await page.evaluate(() => window.readTriodePreview());
  const pulse = captured.filter(({ frame }) => frame >= peak - 1 && frame <= peak + 5);
  assert.equal(pulse.length, 7);
  for (const { frame, targets, presented } of pulse) {
    const offset = frame - peak;
    const expected = offset <= 0 ? 0 : 2 ** -offset;
    assert.ok(Math.abs(targets[0][0] - expected) < 0.002, JSON.stringify({ offset, targets }));
    assert.deepEqual(targets.slice(1).map(([red]) => red), Array(3).fill(Number(offset === 0)));
    assert.ok(Math.abs(presented[0] - Math.round(expected * 255)) <= 1, JSON.stringify({ offset, presented }));
  }

  await page.getByRole("button", { name: "Shutdown" }).click();
  await awaitStatus("Shut down");
  await page.waitForFunction(() => window.inspectTriodePreview().contextLost);
  const stopped = await get();
  assert.equal(stopped.pendingFrame, false);
  assert.equal(stopped.mesh, undefined);

  // R3F 9.8.2 calls reportError even for errors caught by a React boundary.
  assert.deepEqual(errors, ["bad JSX render"]);

  console.log(JSON.stringify({
    browser: browserName, version: browser.version(), build, viewport: page.viewportSize(), baseline, changes, ranges, transactions, resets, pulse, stopped, reportedErrors: errors,
  }, null, 2));
} finally {
  await browser.close();
}

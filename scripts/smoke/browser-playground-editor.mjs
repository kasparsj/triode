import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chromium, firefox } from "playwright";

function observePlayground() {
  const pendingFrames = new Set();
  const requestFrame = window.requestAnimationFrame.bind(window);
  const cancelFrame = window.cancelAnimationFrame.bind(window);
  window.requestAnimationFrame = (callback) => {
    const owned = /\/playground\/assets\/[^\s)]+\.js/.test(new Error().stack ?? "");
    const id = requestFrame((time) => {
      pendingFrames.delete(id);
      callback(time);
    });
    if (owned) pendingFrames.add(id);
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    pendingFrames.delete(id);
    cancelFrame(id);
  };
  const canvasContexts = new Set();
  const originalGetContext = window.HTMLCanvasElement.prototype.getContext;
  window.HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
    const context = originalGetContext.call(this, kind, ...args);
    if (context && this.id === "playground-canvas" && /webgl|webgpu/.test(kind)) canvasContexts.add(context);
    return context;
  };
  const watched = /^(resize|keydown|keyup|wheel|click|mouse(down|up|move)|pointer(down|up|move|cancel)|webglcontext(lost|restored))$/;
  const bindings = [];
  const add = window.EventTarget.prototype.addEventListener;
  const remove = window.EventTarget.prototype.removeEventListener;
  const capture = (options) => typeof options === "boolean" ? options : Boolean(options?.capture);
  window.EventTarget.prototype.addEventListener = function (name, handler, options) {
    const harnessListener = this === window && new Error().stack?.includes("addHitTargetInterceptorListeners");
    if (!harnessListener && watched.test(name)
      && (this === window || this === document || this instanceof window.HTMLCanvasElement)) {
      if (!options?.signal?.aborted && !bindings.some((entry) =>
        entry.target === this && entry.name === name && entry.handler === handler && entry.capture === capture(options),
      )) {
        const entry = { target: this, name, handler, capture: capture(options) };
        bindings.push(entry);
        options?.signal?.addEventListener("abort", () => {
          const index = bindings.indexOf(entry);
          if (index >= 0) bindings.splice(index, 1);
        }, { once: true });
      }
    }
    return add.call(this, name, handler, options);
  };
  window.EventTarget.prototype.removeEventListener = function (name, handler, options) {
    const index = bindings.findIndex((entry) =>
      entry.target === this && entry.name === name && entry.handler === handler && entry.capture === capture(options),
    );
    if (index >= 0) bindings.splice(index, 1);
    return remove.call(this, name, handler, options);
  };
  window.observeTriodePlayground = (runtime, host, scheduled, { DataUtils, Mesh }) => {
    const { synth, renderer, canvas } = runtime;
    const { o1, o2 } = synth;
    const rendering = runtime.rendering;
    let frame = 0;
    let capture, pulseFrame;
    const canvasSample = document.createElement('canvas');
    canvasSample.width = canvasSample.height = 1;
    const sampleContext = canvasSample.getContext('2d', { willReadFrequently: true });

    async function sampleOutput(output, x = 0.5) {
      if (runtime._disposed) return null;
      const target = output.history.read;
      const pixels = await renderer.readRenderTargetPixelsAsync(target,
        Math.floor(target.width * x), Math.floor(target.height / 2), 1, 1);
      return Array.from(pixels.subarray(0, 4), DataUtils.fromHalfFloat);
    }
    function inspect() {
      return {
        ...host.inspect(o2),
        frame,
        time: synth.time,
        gpu: rendering.adapter, backend: rendering.backend,
        textureIds: runtime.o.map(({ history }) => [history.read.texture.uuid, history.write.texture.uuid].sort()),
        readIds: runtime.o.map((output) => output.getTexture().uuid),
        display: runtime.isRenderingAll ? 'all' : runtime.output.label,
        stageSize: [canvas.width, canvas.height],
        outputSizes: runtime.o.map(({ history }) => [history.read.width, history.read.height]),
        projectionAspect: runtime.o[2].passes[0]?.camera?.aspect,
        pendingFrame: scheduled() != null,
        pendingAppFrames: pendingFrames.size,
        webglContexts: canvasContexts.size,
        stageCanvases: document.querySelectorAll("#stage-frame canvas").length,
        contextLost: runtime._disposed || runtime._lost || false,
        otherScene: host.inspect(synth.o3),
        speed: synth.speed,
        mediaIds: runtime.s.map((slot) => slot.tex?.uuid),
        passes: runtime.o.map(slot => slot.passes.length),
        listeners: bindings.filter(({ target }) => target === canvas || target === document || target === window).length,
        listenerNames: bindings.filter(({ target }) => target === canvas || target === document || target === window)
          .map(({ target, name }) => [target === canvas ? "canvas" : target === document ? "document" : "window", name]),
        rendererResources: Object.fromEntries(['geometries', 'textures', 'programs'].map(key => [key, renderer.info.memory[key]])),
      };
    }

    window.inspectTriodePreview = inspect;
    window.sampleTriodeOutput = (index, x) => sampleOutput(runtime.o[index], x);
    window.supersedeTriodeCandidate = () => { host.admit(['o2']); };
    window.sampleTriodePreview = async () => {
      const state = inspect();
      const [patternPixel, scenePixel] = await Promise.all([sampleOutput(o1), sampleOutput(o2)]);
      return { ...state, scenePixel, patternPixel };
    };
    window.recordTriodePreview = () => { capture = []; };
    window.scheduleTriodePulse = () => {
      pulseFrame = frame + 4;
      return pulseFrame;
    };
    window.readTriodePreview = () => {
      const frames = capture;
      capture = undefined;
      return Promise.all(frames ?? []);
    };

    for (const slot of runtime.o) {
      const outputTick = slot.tick.bind(slot);
      slot.tick = (...args) => {
        window.frameProbe?.passes.push(slot.label);
        return outputTick(...args);
      };
    }
    const present = runtime.presentation.draw.bind(runtime.presentation);
    runtime.presentation.draw = (...args) => {
      if (window.frameProbe) window.frameProbe.presents++;
      return present(...args);
    };
    window.triodeMeshClass = Mesh;
    const tick = runtime.tick.bind(runtime);
    runtime.tick = (delta) => {
      if (pulseFrame !== undefined) window.triodePulseValue = Number(frame + 1 === pulseFrame);
      if (window.frameProbe) {
        Object.assign(window.frameProbe, { passes: [], calls: [], presents: 0 });
      }
      tick(delta);
      frame++;
      if (window.frameProbe && window.frameProbe.logs.length < 10) {
        const { passes, calls, presents } = window.frameProbe;
        window.frameProbe.logs.push({ frame, delta, time: synth.time, passes, calls, presents });
      }
      if (!capture) return;
      sampleContext.globalCompositeOperation = 'copy';
      sampleContext.drawImage(canvas, Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1, 0, 0, 1, 1);
      const presented = Array.from(sampleContext.getImageData(0, 0, 1, 1).data);
      const state = inspect();
      capture.push(Promise.all(runtime.o.map(output => sampleOutput(output))).then(targets => ({
        ...state, scenePixel: targets[2], patternPixel: targets[1], targets, presented,
      })));
      if (capture.length > 300) capture.shift();
    };
  };
}

const url = process.env.TRIODE_PLAYGROUND_URL
  ?? "http://127.0.0.1:8772/playground/";
const browserName = process.argv.includes("--firefox") ? "firefox" : "chromium";
const launcher = browserName === "firefox" ? firefox : chromium;
const browser = await launcher.launch({
  headless: !process.argv.includes("--headed"),
  timeout: 15000,
  ...(browserName === "chromium" ? { channel: "chrome" } : {
    firefoxUserPrefs: { "dom.webgpu.enabled": false, "webgl.force-enabled": true },
  }),
});
const page = await browser.newPage({ viewport: { width: 1000, height: 780 } });
await page.addInitScript(observePlayground);
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));

async function checkHookTargetReset() {
  const start = new URL(url);
  start.searchParams.set("example", "textured-box-jsx");
  assert.equal((await page.goto(start.href)).status(), 200);
  const status = page.locator("#status");
  const waitForStatus = (prefix) => status.filter({ hasText: new RegExp("^" + prefix) }).waitFor();
  await waitForStatus("Scene committed");
  const { backend, gpu: adapter } = await page.evaluate(() => window.inspectTriodePreview());
  console.log(JSON.stringify({ probe: "hook-target-reset", browser: browser.version(), backend, adapter }));
  if (start.searchParams.get("backend") === "webgl2") assert.equal(backend, "webgl2");
  if (process.argv.includes("--require-webgpu")) {
    assert.equal(backend, "webgpu");
    assert.equal(adapter.isFallbackAdapter, false);
  }
  const editor = page.getByLabel("Scene cue");
  const picker = page.locator("#example-select");
  const run = async (cue) => {
    await editor.fill(cue);
    await editor.press("Control+Shift+Enter");
    await waitForStatus("Scene committed");
  };
  await run(`const baked = solid(0, 1, 0).tex(o3, { width: 11, height: 13 });
window.hookReset = { hookDisposals: 0, sharedDisposals: 0, updateTicks: 0, afterUpdateTicks: 0 };
baked.renderTarget.addEventListener('dispose', () => window.hookReset.hookDisposals++);
onFrame(() => { if (baked.isTexture) window.hookReset.updateTicks++; });`);
  const draft = `const shared = solid(1, 0, 0).tex(o3, { width: 11, height: 13 });
shared.renderTarget.addEventListener('dispose', () => window.hookReset.sharedDisposals++);
afterUpdate = () => { if (shared.isTexture) window.hookReset.afterUpdateTicks++; };
setFunction({ name: 'resetProbePaint', type: 'src', inputs: [], node: uv => TSL.texture(shared, uv) });`;
  await run(draft);
  await page.waitForFunction(() => window.hookReset.updateTicks > 0 && window.hookReset.afterUpdateTicks > 0);
  const readProbe = () => page.evaluate(() => window.hookReset);
  const { hookDisposals, sharedDisposals } = await readProbe();
  assert.deepEqual([hookDisposals, sharedDisposals], [0, 0]);

  await Promise.all([
    page.waitForEvent("dialog").then(dialog => dialog.accept()),
    picker.selectOption({ label: "New sketch" }),
  ]);
  await waitForStatus("New sketch ready");
  assert.equal(await editor.inputValue(), "");
  const afterReset = await readProbe();
  const frame = await page.evaluate(() => window.inspectTriodePreview().frame);
  await page.waitForFunction(previous => window.inspectTriodePreview().frame >= previous + 2, frame);
  assert.deepEqual(await readProbe(), afterReset, "New sketch clears both frame callbacks");
  assert.equal(afterReset.hookDisposals, 1, "New sketch disposes the hook-only render target exactly once");
  assert.equal(afterReset.sharedDisposals, 0, "A registered function keeps its shared target alive");

  await page.goBack();
  await waitForStatus("Shared sketch loaded");
  assert.equal(await editor.inputValue(), draft);
  await page.goForward();
  await waitForStatus("New sketch ready");
  assert.equal(await editor.inputValue(), "");
  assert.deepEqual(await readProbe(), afterReset, "Back and Forward restore drafts unevaluated");
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ probe: "hook-target-reset", afterReset, draftHistory: "passed" }));
}

async function checkEditor() {
  const response = await page.goto(url);
  assert.equal(response.status(), 200);
  const editor = page.getByLabel("Scene cue");
  const build = await page.locator('script[type="module"]').getAttribute("src");
  const get = () => page.evaluate(() => window.sampleTriodePreview());
  const awaitStatus = (expected) => page.waitForFunction(
    (text) => document.querySelector("output").textContent.includes(text),
    expected, { timeout: 8000 },
  );
  const starterMaterial = '<TriodeMaterial signal={osc().rotateDeg(noise(1).mult(45))} lighting="phong" />';
  const original = `const cube = React.createRef();
renderScene(
  <>
    <ambientLight intensity={0.65} />
    <directionalLight position={[2, 3, 4]} intensity={0.9} />
    <mesh ref={cube}>
      <boxGeometry />
      ${starterMaterial}
    </mesh>
    <Spin target={cube} y={0.8} />
  </>,
  o2,
  { clearAlpha: 0, controls: true },
);`;
  const spinNode = "<Spin target={cube}";
  const withFrameFixture = (body) => `function FrameFixture() {
  useFrame(({ clock }, dt) => { ${body} });
  return null;
}
${original.replace(spinNode, "<FrameFixture />" + spinNode)}`;
  // Start with a test-only scene, an independent signal and a feedback composite.
  await awaitStatus("Scene committed (1)");
  await page.getByRole("button", { name: "Side by side" }).click();
  await editor.fill(`solid(0.15, 0.25, 0.5).out(o1);

${original}

src(o1).layer(src(o2)).blend(src(o0), 0.15).out(o0);
render(o0);`);
  await editor.press("Control+Shift+Enter");
  await awaitStatus("Scene committed (2)");
  const bundle = await (await page.request.get(new URL(build, page.url()).href)).body();
  const sha256 = createHash("sha256").update(bundle).digest("hex");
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

  const samePose = (actual, expected) => {
    assert.ok(actual.every((value, index) => Math.abs(value - expected[index]) < 1e-12));
  };
  const changes = [];
  const assertContinuity = (before, after) => {
    assert.equal(after.mesh, baseline.mesh);
    assert.equal(after.camera, baseline.camera);
    samePose(after.pose, baseline.pose);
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
  const brokenMount = "function BrokenMount() { throw new Error('bad JSX render'); }\n"
    + original.replace(spinNode, "<BrokenMount />" + spinNode);
  await run("JSX mount", brokenMount,
    "JSX: bad JSX render", true);
  await run("Invalid shader", original.replace(starterMaterial,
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

  const material = original.replace("React.createRef()", "ref()").replace(starterMaterial,
    "<TriodeMaterial signal={solid(0.9, 0.05, 0.02)} />");
  const edited = await run("Material and ref shorthand edit", material, "Scene committed", false);
  assert.ok(edited.after.scenePixel[0] > edited.after.scenePixel[2], "edited material reaches the GPU");

  const rate = await run("Spin-rate edit", material.replace("y={0.8}", "y={1.6}"), "Scene committed", false);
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
  await editor.fill("solid(0.15, 0.25, 0.5).out(o1);\n\nconst broken = <mesh>");
  await editor.evaluate((el) => el.setSelectionRange(8, 8));
  await editor.press("Alt+Enter");
  await awaitStatus("Scene committed");
  const afterLocal = await get();
  assert.deepEqual(afterLocal.patternPixel, baseline.patternPixel);
  await editor.evaluate((el) => {
    const blank = el.value.indexOf("\n\n") + 1;
    el.setSelectionRange(blank, blank);
  });
  const beforeSeparator = await page.locator("output").textContent();
  await editor.press("Alt+Enter");
  assert.equal(await page.locator("output").textContent(), beforeSeparator);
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

  const resetGate = () => page.evaluate(() => {
    window.enteredRace = [];
    window.raceControls = {};
    window.raceGates = Object.fromEntries(["old", "new"].map((id) => [id, new Promise((resolve, reject) => {
      window.raceControls[id] = { resolve, reject };
    })]));
  });
  const held = (id, source) => "window.enteredRace.push('" + id + "'); await window.raceGates." + id + ";\n" + source;
  const entered = (id) => page.waitForFunction((label) => window.enteredRace.includes(label), id);
  const release = (id, reject = false) => page.evaluate(({ id, reject }) => {
    const control = window.raceControls[id];
    reject ? control.reject(Error("late rejection")) : control.resolve();
  }, { id, reject });
  const advanceFrames = async () => {
    const { frame } = await get();
    await page.waitForFunction((start) => window.inspectTriodePreview().frame >= start + 4, frame);
  };
  const successRaces = [];
  for (const first of ["old", "new"]) {
    await resetGate();
    await fullCue(held("old", "solid(1, 0, 0).out(o1); render(o1);\n" + original));
    await entered("old");
    await fullCue(held("new", material));
    await entered("new");
    const prior = await get();
    await release(first);
    await advanceFrames();
    const intermediate = await get();
    assert.equal(intermediate.display, prior.display);
    assert.deepEqual(intermediate.patternPixel, prior.patternPixel);
    if (first === "old") assert.equal(intermediate.commit, prior.commit);
    await release(first === "old" ? "new" : "old", first === "new");
    await awaitStatus("Scene committed");
    await advanceFrames();
    const newest = await get();
    assert.ok(newest.commit > prior.commit);
    assert.equal(newest.display, prior.display);
    assert.deepEqual(newest.patternPixel, prior.patternPixel);
    successRaces.push({ first, prior, intermediate, newest });
  }
  await fullCue("solid(0, 0, 1).out(o0); render(o0);", "Scene committed");
  await advanceFrames();
  const [width, height] = (await get()).outputSizes[0];
  const half = Math.floor(width / 2);
  await fullCue("solid(1, 0, 0).viewport(0, 0, " + half + ", " + height + ").out(o0);", "Scene committed");
  await advanceFrames();
  const readRight = () => page.evaluate(() => window.sampleTriodeOutput(0, 0.75));
  assert.deepEqual(await readRight(), [0, 0, 1, 1]);
  await fullCue("solid(0, 1, 0).out(o0); render(o1);\n" + firstDraw, "Draw: first publication draw");
  for (let frame = 0; frame < 3; frame++) {
    await advanceFrames();
    assert.deepEqual(await readRight(), [0, 0, 1, 1]);
  }
  const reentrant = firstDraw.replace("throw new Error('first publication draw');", "window.supersedeTriodeCandidate();");
  const beforeReentrant = await get();
  await fullCue("solid(0, 1, 0).out(o0); render(o1);\n" + reentrant, "Cue was superseded");
  await advanceFrames();
  const afterReentrant = await get();
  assert.equal(afterReentrant.commit, beforeReentrant.commit);
  assert.equal(afterReentrant.display, beforeReentrant.display);
  assert.deepEqual(await readRight(), [0, 0, 1, 1]);
  const invalidBuilder = [
    "setFunction({ name: 'invalidBuilder', type: 'src', inputs: [],",
    "  node: () => TSL.Fn(() => { throw Error('node builder failed'); })() });",
    "invalidBuilder().out(o0); render(o1);",
  ].join("\n");
  await fullCue(invalidBuilder, "Shader:");
  await advanceFrames();
  assert.deepEqual(await readRight(), [0, 0, 1, 1]);
  const directSample = index => page.evaluate(index => window.sampleTriodeOutput(index), index);
  await fullCue("solid(0, 0, 1, 1).out(o3); render(o0);", "Scene committed");
  await advanceFrames();
  assert.deepEqual(await directSample(3), [0, 0, 1, 1]);
  await fullCue("solid(1, 0, 0, 1).tex(o3, { width: 11, height: 13 }); render(o3); throw Error('rollback after tex');",
    "Evaluation: rollback after tex");
  await advanceFrames();
  assert.deepEqual(await directSample(3), [0, 0, 1, 1]);
  assert.equal((await get()).display, "o0");
  assert.equal((await get()).passes[3], 1);
  await fullCue("const baked = solid(0, 1, 0, 1).texture(o3, { width: 11, height: 13 }); src(baked).out(o0);",
    "Scene committed");
  assert.deepEqual(await directSample(0), [0, 1, 0, 1]);
  assert.deepEqual(await directSample(3), [0, 0, 1, 1]);
  if (baseline.backend === "webgpu") {
    const invalidPublication = [
      "let draws = 0;",
      "renderScene(<mesh onBeforeRender={(r, s, c, g, material) => {",
      "  if (++draws === 2) {",
      "    material.fragmentNode = TSL.wgslFn('fn broken() -> vec4f { return undefinedSymbol; }')();",
      "    material.needsUpdate = true;",
      "  }",
      "}}><planeGeometry args={[20, 20]} /><meshBasicNodeMaterial color='red' /></mesh>, o3);",
      "render(o3);",
    ].join("\n");
    await fullCue(invalidPublication, "Shader:");
    await advanceFrames();
    assert.deepEqual(await directSample(3), [0, 0, 1, 1]);
    assert.equal((await get()).display, "o0");
  }
  const bakedFunction = [
    "const bake = solid(0, 1, 0, 1).tex(o3, { width: 11, height: 13 });",
    "window.bakedTextureRetired = false;",
    "bake.renderTarget.addEventListener('dispose', () => { window.bakedTextureRetired = true; });",
    "setFunction({ name: 'bakedSource', type: 'src', inputs: [], node: uv => TSL.texture(bake, uv) });",
    "bakedSource().out(o0);",
  ].join("\n");
  await fullCue(bakedFunction, "Scene committed");
  await fullCue("bakedSource().out(o1); render(o1);", "Scene committed");
  assert.deepEqual(await directSample(1), [0, 1, 0, 1]);
  await fullCue([
    "setFunction({ name: 'bakedSource', type: 'src', inputs: [], node: () => TSL.vec4(1, 0, 0, 1) });",
    "bakedSource().out(o0);",
  ].join("\n"), "Scene committed");
  await advanceFrames();
  assert.deepEqual(await directSample(1), [0, 1, 0, 1]);
  assert.equal(await page.evaluate(() => window.bakedTextureRetired), false);
  await fullCue("solid(0.15, 0.25, 0.5).out(o1); render(o0);", "Scene committed");
  assert.equal(await page.evaluate(() => window.bakedTextureRetired), true);

  const typedFunction = [
    "const image = dataTexture(new Uint8Array([0, 255, 0, 255]), { width: 1, height: 1 });",
    "window.transformTextureDisposals = 0;",
    "image.addEventListener('dispose', () => window.transformTextureDisposals++);",
    "setFunction({ name: 'typedSource', type: 'src', inputs: [], node: uv => TSL.texture(image, uv) });",
    "typedSource().out(o0);",
  ].join("\n");
  await fullCue(typedFunction, "Scene committed");
  await fullCue("typedSource().out(o1); render(o1);", "Scene committed");
  assert.deepEqual(await directSample(1), [0, 1, 0, 1]);
  assert.equal(await page.evaluate(() => window.transformTextureDisposals), 0);
  await fullCue([
    "setFunction({ name: 'typedSource', type: 'src', inputs: [], node: () => TSL.vec4(1, 0, 0, 1) });",
    "typedSource().out(o0);",
  ].join("\n"), "Scene committed");
  await advanceFrames();
  assert.deepEqual(await directSample(1), [0, 1, 0, 1]);
  assert.equal(await page.evaluate(() => window.transformTextureDisposals), 0);
  await fullCue("solid(0.15).out(o1);", "Scene committed");
  assert.equal(await page.evaluate(() => window.transformTextureDisposals), 1);

  const groupedTransform = [
    "const images = { maps: [",
    "  dataTexture(new Uint8Array([0, 255, 0, 255]), { width: 1, height: 1 }),",
    "  dataTexture(new Uint8Array([255, 0, 0, 255]), { width: 1, height: 1 }),",
    "] };",
    "window.groupedTextureDisposals = [0, 0];",
    "images.maps.forEach((image, i) => image.addEventListener('dispose', () => window.groupedTextureDisposals[i]++));",
    "setFunction({ name: 'groupedSource', type: 'src', inputs: [], node: uv => TSL.texture(images.maps[0], uv) });",
  ].join("\n");
  await fullCue(groupedTransform, "Scene committed");
  assert.deepEqual(await page.evaluate(() => window.groupedTextureDisposals), [0, 1]);
  await fullCue("groupedSource().out(o1); render(o1);", "Scene committed");
  assert.deepEqual(await directSample(1), [0, 1, 0, 1]);
  await fullCue("setFunction({ name: 'groupedSource', type: 'src', node: () => TSL.vec4(1, 0, 0, 1) });", "Scene committed");
  assert.deepEqual(await page.evaluate(() => window.groupedTextureDisposals), [0, 1]);
  await fullCue("solid(0.15).out(o1);", "Scene committed");
  assert.deepEqual(await page.evaluate(() => window.groupedTextureDisposals), [1, 1]);

  const sampledTransform = [
    "const image = dataTexture(new Uint8Array([0, 0, 255, 255]), { width: 1, height: 1 });",
    "const sample = TSL.texture(image);",
    "window.sampledTextureDisposals = 0;",
    "image.addEventListener('dispose', () => window.sampledTextureDisposals++);",
    "setFunction({ name: 'sampledSource', type: 'src', inputs: [], node: uv => sample.sample(uv) });",
  ].join("\n");
  await fullCue(sampledTransform, "Scene committed");
  assert.equal(await page.evaluate(() => window.sampledTextureDisposals), 0);
  await fullCue("sampledSource().out(o1); render(o1);", "Scene committed");
  assert.deepEqual(await directSample(1), [0, 0, 1, 1]);
  await fullCue("setFunction({ name: 'sampledSource', type: 'src', node: () => TSL.vec4(1, 0, 0, 1) });", "Scene committed");
  assert.equal(await page.evaluate(() => window.sampledTextureDisposals), 0);
  await fullCue("solid(0.15).out(o1);", "Scene committed");
  assert.equal(await page.evaluate(() => window.sampledTextureDisposals), 1);

  const background = [
    "const image = dataTexture(new Uint8Array([0, 255, 0, 255]), { width: 1, height: 1 });",
    "window.backgroundTexture = image;",
    "window.backgroundTextureDisposals = 0;",
    "image.addEventListener('dispose', () => window.backgroundTextureDisposals++);",
    "renderScene(<primitive object={image} attach='background' />, o0);",
  ].join("\n");
  await fullCue(background, "Scene committed");
  await fullCue("src(window.backgroundTexture).out(o1); render(o1);", "Scene committed");
  assert.deepEqual(await directSample(1), [0, 1, 0, 1]);
  assert.equal(await page.evaluate(() => window.backgroundTextureDisposals), 0);
  await fullCue("solid(0.15).out(o0);", "Scene committed");
  assert.equal(await page.evaluate(() => window.backgroundTextureDisposals), 0);
  await fullCue("solid(0.15).out(o1);", "Scene committed");
  assert.equal(await page.evaluate(() => window.backgroundTextureDisposals), 1);

  const unrelatedTransform = [
    "const image = dataTexture(new Uint8Array([0, 255, 0, 255]), { width: 1, height: 1 });",
    "window.unrelatedTextureDisposals = 0;",
    "image.addEventListener('dispose', () => window.unrelatedTextureDisposals++);",
    "src(image).out(o1);",
    "setFunction({ name: 'flatBlue', type: 'src', inputs: [], node: () => TSL.vec4(0, 0, 1, 1) });",
    "flatBlue().out(o0); render(o0);",
  ].join("\n");
  await fullCue(unrelatedTransform, "Scene committed");
  await advanceFrames();
  assert.deepEqual(await directSample(0), [0, 0, 1, 1]);
  assert.deepEqual(await directSample(1), [0, 1, 0, 1]);
  assert.equal(await page.evaluate(() => window.unrelatedTextureDisposals), 0);
  await fullCue("solid(0.15, 0.25, 0.5).out(o1);", "Scene committed");
  assert.deepEqual(await directSample(0), [0, 0, 1, 1]);
  assert.equal(await page.evaluate(() => window.unrelatedTextureDisposals), 1);
  await fullCue("bakedSource().out(o0); render(o0);", "Scene committed");

  transactions.publicationRollback = { afterReentrant, retainedTexturePixel: await directSample(3) };

  await resetGate();
  await fullCue(held("old", "solid(1, 0, 0).out(o1); render(o1);\n" + original));
  await entered("old");
  const beforeEvalFailure = await get();
  await fullCue("solid(1, 0, 0).out(o1); throw Error('new evaluation failed');", "new evaluation failed");
  await release("old");
  await advanceFrames();
  const afterEvalFailure = await get();
  assert.equal(afterEvalFailure.commit, beforeEvalFailure.commit);
  assert.deepEqual(afterEvalFailure.patternPixel, beforeEvalFailure.patternPixel);
  assert.equal(afterEvalFailure.display, beforeEvalFailure.display);
  await awaitStatus("new evaluation failed");
  await fullCue("const selected = o2; renderScene(<mesh />, selected);", "Declare cue destinations");
  await fullCue("// @cue writes=display\nconst selected = o2; renderScene(<mesh />, selected);", "Undeclared write to o2");
  await resetGate();
  await fullCue(held("old", "solid(1, 0, 0).out(o1); render(o1);"));
  await entered("old");
  await fullCue("render(o3);", "Scene committed");
  await release("old");
  await advanceFrames();
  const displayWinner = await get();
  assert.equal(displayWinner.display, "o3");
  assert.deepEqual(displayWinner.patternPixel, beforeEvalFailure.patternPixel);
  await fullCue("render(o0);", "Scene committed");
  transactions.overlap = { successRaces, beforeEvalFailure, afterEvalFailure, displayWinner };

  const instrumentScene = (label) => withFrameFixture(
    "window.frameProbe?.calls.push({ label: '" + label + "', t: clock.elapsedTime, dt, mesh: cube.current instanceof window.triodeMeshClass });",
  );
  const portals = "{\n" + instrumentScene("o2") + "\n}\n{\n"
    + instrumentScene("o3").replace("  o2,", "  o3,").replace("controls: true", "controls: false") + "\n}";
  await fullCue(portals, "Scene committed");
  const dual = await get();
  assert.equal(dual.pendingAppFrames, 1);
  assert.equal(dual.webglContexts, 1);
  assert.equal(dual.stageCanvases, 1);
  assert.equal(dual.commit, dual.otherScene.commit);
  assert.notEqual(dual.mesh, dual.otherScene.mesh);
  assert.notEqual(dual.camera, dual.otherScene.camera);
  await page.evaluate(() => { window.frameProbe = { logs: [], passes: [], calls: [], presents: 0 }; });
  await page.waitForFunction(() => window.frameProbe.logs.length === 10);
  const frameProof = await page.evaluate(() => {
    const data = window.frameProbe.logs;
    delete window.frameProbe;
    return data;
  });
  for (const frame of frameProof) {
    assert.deepEqual(frame.passes, ["o0", "o1", "o2", "o3"]);
    assert.equal(frame.presents, 1);
    assert.deepEqual(frame.calls.map(({ label }) => label).sort(), ["o2", "o3"]);
    for (const call of frame.calls) {
      assert.ok(call.mesh);
      assert.ok(Math.abs(call.t - frame.time) < 1e-9);
      assert.ok(Math.abs(call.dt - frame.delta / 1000) < 1e-9);
    }
  }
  transactions.frameProof = frameProof;

  const draft = "throw new Error('resize must not execute the draft')";
  await editor.fill(draft);
  await page.setViewportSize({ width: 620, height: 900 });
  await page.waitForFunction((width) => window.inspectTriodePreview().stageSize[0] !== width, dual.stageSize[0]);
  const resized = await get();
  assert.equal(resized.commit, dual.commit);
  assert.equal(resized.mesh, dual.mesh);
  assert.equal(resized.camera, dual.camera);
  assert.equal(resized.otherScene.commit, dual.otherScene.commit);
  assert.ok(resized.time > dual.time);
  assert.deepEqual(resized.outputSizes, Array(4).fill(resized.stageSize));
  assert.equal(resized.projectionAspect, resized.stageSize[0] / resized.stageSize[1]);
  await page.evaluate(() => { window.resizeDraws = []; });
  const resizesWhileMounting = original.replace("const cube = React.createRef();", `
const cube = React.createRef();
function ResizeDuringPreparation() {
  React.useLayoutEffect(() => {
    const stage = document.querySelector("#stage-frame");
    window.previousCandidateHeight = stage.style.height;
    window.sizeWhenPrepared = [width, height];
    stage.style.height = (height - 31) + "px";
    window.dispatchEvent(new Event("resize"));
  }, []);
  return null;
}
`).replace(spinNode, "<ResizeDuringPreparation />" + spinNode).replace(
    "<mesh ref={cube}>",
    "<mesh ref={cube} onBeforeRender={(renderer, _, camera) => { const target = renderer.getRenderTarget(); window.resizeDraws.push([target.width, target.height, camera.aspect]); }}>",
  );
  await fullCue(resizesWhileMounting, "Scene committed");
  const preparedResize = await page.evaluate(() => ({
    preparedSize: window.sizeWhenPrepared,
    draws: window.resizeDraws.slice(0, 2),
    current: window.inspectTriodePreview(),
  }));
  assert.deepEqual(preparedResize.preparedSize, resized.stageSize);
  assert.notDeepEqual(preparedResize.current.stageSize, resized.stageSize);
  assert.equal(preparedResize.current.mesh, resized.mesh);
  assert.equal(preparedResize.current.camera, resized.camera);
  assert.deepEqual(preparedResize.draws, Array(2).fill([
    ...preparedResize.current.stageSize, preparedResize.current.projectionAspect,
  ]));
  await page.evaluate(() => {
    document.querySelector("#stage-frame").style.height = window.previousCandidateHeight;
    window.dispatchEvent(new window.Event("resize"));
  });
  await page.setViewportSize({ width: 1000, height: 780 });
  await page.waitForFunction((width) => window.inspectTriodePreview().stageSize[0] === width, dual.stageSize[0]);
  transactions.resize = { dual, resized, preparedResize };

  let current = await get();
  const resets = [];
  for (let cycle = 0; cycle < 6; cycle++) {
    if (cycle === 0) {
      await resetGate();
      await fullCue(held("old", original));
      await entered("old");
    }
    await page.evaluate(() => window.recordTriodePreview());
    await page.getByRole("button", { name: "Clear Scene" }).click();
    await awaitStatus("Scene cleared");
    const cleared = await get();
    assert.equal(cleared.mesh, undefined);
    assert.equal(cleared.camera, current.camera);
    samePose(cleared.pose, current.pose);
    assert.deepEqual(cleared.textureIds, baseline.textureIds);
    assert.deepEqual(cleared.scenePixel, [0, 0, 0, 0]);
    assert.deepEqual(cleared.patternPixel, baseline.patternPixel);
    assert.equal(cleared.callbacks, 0);
    if (cycle === 0) {
      await release("old");
      await advanceFrames();
      assert.equal((await get()).commit, cleared.commit);
      await awaitStatus("Scene cleared");
    }
    await editor.fill(material.replace("y={0.8}", "y={1.6}"));
    await page.getByRole("button", { name: "Run" }).click();
    await awaitStatus("Scene committed");
    const remounted = await get();
    assert.notEqual(remounted.mesh, current.mesh);
    assert.equal(remounted.camera, cleared.camera);
    samePose(remounted.pose, cleared.pose);
    assert.deepEqual(remounted.textureIds, baseline.textureIds);
    assert.ok(remounted.time > cleared.time && cleared.time > current.time);
    const frames = await page.evaluate(() => window.readTriodePreview());
    const firstEmpty = frames.find((frame) => frame.commit === cleared.commit);
    assert.deepEqual(firstEmpty.scenePixel, [0, 0, 0, 0]);
    resets.push({ cleared, remounted, frames });
    current = remounted;
  }
  const structural = await get();
  await fullCue(original.replace("<boxGeometry />", "<sphereGeometry />"), "Scene committed");
  const replaced = await get();
  assert.notEqual(replaced.mesh, structural.mesh);
  assert.equal(replaced.camera, structural.camera);
  const pulseScene = original.replace(starterMaterial, "<TriodeMaterial signal={src(o1)} />");
  const pulseCue = `solid(() => window.triodePulseValue || 0, 0, 0, 1).out(o1);
${pulseScene}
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

  const editorIntegration = {};
  const beforeDraft = await get();
  await editor.fill(`window.draftExecution = (window.draftExecution || 0) + 1;
solid(params.frequency / 24, 0, 0).out(o1);
speed = 2;
update = () => { window.hookTicks = (window.hookTicks || 0) + 1; };`);
  const parameter = page.getByRole("spinbutton", { name: "Frequency value" });
  await parameter.fill("18");
  assert.match(await page.locator("#parameter-status").textContent(), /Parameters pending/);
  await page.waitForFunction((frame) => window.inspectTriodePreview().frame > frame + 4, beforeDraft.frame);
  assert.equal(await page.evaluate(() => window.draftExecution), undefined);
  await editor.press("Control+Shift+Enter");
  await awaitStatus("Scene committed");
  const withParams = await get();
  assert.ok(Math.abs(withParams.patternPixel[0] - 0.75) < 0.002);
  assert.equal(withParams.speed, 2);
  await page.waitForFunction(() => window.hookTicks >= 2);
  await fullCue("speed = 1; update = () => { window.brokenHook = true; }; throw Error('hook rollback')", "hook rollback");
  assert.equal((await get()).speed, 2);
  assert.equal(await page.evaluate(() => window.brokenHook), undefined);
  await page.getByRole("button", { name: "Copy Link" }).click();
  const shareUrl = new URL(page.url());
  assert.equal(shareUrl.searchParams.get("code"), await editor.inputValue());
  assert.deepEqual(JSON.parse(shareUrl.searchParams.get("params")), { frequency: 18 });
  editorIntegration.params = { beforeDraft, withParams, shared: shareUrl.searchParams.get("params") };

  await fullCue(`const ctx = s0.initCanvas(8, 8);
ctx.fillStyle = 'red';
ctx.fillRect(0, 0, 8, 8);
src(s0).out(o1);`, "Scene committed");
  const withCanvasMedia = await get();
  assert.ok(withCanvasMedia.mediaIds[0]);
  assert.equal(withCanvasMedia.patternPixel[0], 1);
  await fullCue(`s0.initImage('data:image/png;base64,bad'); solid(0, 1, 0).out(o1);`, "Media:");
  const rejectedMedia = await get();
  assert.deepEqual(rejectedMedia.mediaIds, withCanvasMedia.mediaIds);
  assert.deepEqual(rejectedMedia.patternPixel, withCanvasMedia.patternPixel);
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = () => new Promise((resolve) => {
      const canvas = document.createElement("canvas");
      canvas.width = 8;
      canvas.height = 8;
      canvas.getContext("2d").fillRect(0, 0, 8, 8);
      const stream = canvas.captureStream();
      window.lateTrack = stream.getTracks()[0];
      window.releaseMedia = () => resolve(stream);
    });
  });
  await fullCue("s0.initCam(); solid(0, 1, 0).out(o1);");
  await page.waitForFunction(() => Boolean(window.releaseMedia));
  await fullCue("s0.clear();", "Scene committed");
  await page.evaluate(() => window.releaseMedia());
  await page.waitForFunction(() => window.lateTrack.readyState === "ended");
  assert.deepEqual((await get()).patternPixel, [0, 0, 0, 0]);
  editorIntegration.media = { withCanvasMedia, rejectedMedia, superseded: await get(), released: true };

  await fullCue(`setFunction({name: 'cueBlue', type: 'src', inputs: [],
node: () => TSL.vec4(0, 0, 1, 1)});
cueBlue().out(o1);`, "Scene committed");
  assert.deepEqual((await get()).patternPixel, [0, 0, 1, 1]);
  await fullCue("cueBlue().out(o1);", "Scene committed");
  assert.deepEqual((await get()).patternPixel, [0, 0, 1, 1]);

  const callbackFault = withFrameFixture(
    "if (window.raiseFrameFault) throw Object.freeze(new Error('animation fixture'));",
  );
  await fullCue(callbackFault, "Scene committed");
  const beforeFault = await get();
  await page.evaluate(() => { window.raiseFrameFault = true; });
  await awaitStatus("Animation: animation fixture");
  const fault = await get();
  await page.waitForFunction((frame) => window.inspectTriodePreview().frame > frame + 2, fault.frame);
  const afterFault = await get();
  assert.equal(afterFault.mesh, beforeFault.mesh);
  assert.equal(afterFault.readIds[2], fault.readIds[2]);
  assert.deepEqual(afterFault.scenePixel, fault.scenePixel);
  assert.ok(afterFault.time > fault.time);
  editorIntegration.quarantine = { beforeFault, fault, afterFault };

  const budgetCue = material + "\nsolid(0.15, 0.25, 0.5).out(o1); src(o1).layer(src(o2)).out(o0); solid(0).out(o3); render(o0);";
  const selectBudget = ({ textureIds, passes, callbacks, listeners, rendererResources, pendingAppFrames }) => ({
    textureIds, passes, callbacks, listeners, rendererResources, pendingAppFrames,
  });
  const resourceLoop = async () => {
    for (let cycle = 0; cycle < 3; cycle++) {
      await fullCue("solid(0).out(o2);", "Scene committed");
      await fullCue(budgetCue, "Scene committed");
      await fullCue(firstDraw, "first publication draw");
      await page.getByRole("button", { name: "Clear Scene" }).click();
      await awaitStatus("Scene cleared");
      await fullCue(budgetCue, "Scene committed");
    }
    const frame = (await get()).frame;
    await page.waitForFunction((start) => window.inspectTriodePreview().frame > start + 12, frame);
    return selectBudget(await get());
  };
  const budget = await resourceLoop();
  const batches = [await resourceLoop(), await resourceLoop()];
  for (const snapshot of batches) {
    assert.equal(snapshot.pendingAppFrames, 1);
    for (const [name, count] of Object.entries(snapshot.rendererResources)) {
      assert.ok(count <= budget.rendererResources[name], JSON.stringify({ name, snapshot, budget }));
    }
    assert.deepEqual(snapshot.textureIds, budget.textureIds);
    assert.deepEqual(snapshot.passes, budget.passes);
    assert.equal(snapshot.callbacks, budget.callbacks);
    assert.equal(snapshot.listeners, budget.listeners);
  }
  editorIntegration.resources = { budget, batches };

  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = () => new Promise((resolve) => {
      const canvas = document.createElement("canvas");
      canvas.getContext("2d").fillRect(0, 0, 8, 8);
      const stream = canvas.captureStream();
      window.shutdownTrack = stream.getTracks()[0];
      window.releaseShutdownMedia = () => resolve(stream);
    });
  });
  await fullCue("solid3(vec3(0, 1, 0)).out(o0); render(o0);", "Scene committed");
  assert.deepEqual(await page.evaluate(() => window.sampleTriodeOutput(0)), [0, 1, 0, 1]);
  await fullCue("s0.initCam(); solid(1).out(o0);");
  await page.waitForFunction(() => Boolean(window.releaseShutdownMedia));
  await page.getByRole("button", { name: "Shutdown" }).click();
  await page.evaluate(() => window.releaseShutdownMedia());
  await page.waitForFunction(() => window.shutdownTrack.readyState === "ended");
  await awaitStatus("Shut down");
  await page.waitForFunction(() => window.inspectTriodePreview().contextLost);
  await page.waitForFunction(() => Object.values(window.inspectTriodePreview().rendererResources).every((count) => count === 0),
    null, { timeout: 4000 });
  const stopped = await get();
  assert.equal(stopped.pendingFrame, false);
  assert.equal(stopped.mesh, undefined);
  assert.deepEqual(stopped.listenerNames, []);
  assert.deepEqual(stopped.passes, [0, 0, 0, 0]);
  assert.deepEqual(stopped.rendererResources, { geometries: 0, textures: 0, programs: 0 });
  assert.equal(stopped.pendingAppFrames, 0);

  // R3F 9.8.2 calls reportError even for errors caught by a React boundary.
  assert.deepEqual(errors, ["bad JSX render"]);

  const delayedEditor = await browser.newPage({ viewport: page.viewportSize() });
  try {
    await delayedEditor.addInitScript(() => {
      if (window.sessionStorage.getItem("test-released-renderer")) return;
      const gpu = navigator.gpu;
      const requestAdapter = gpu?.requestAdapter.bind(gpu);
      const delayed = async (...args) => {
        await new Promise((resolve) => { window.releaseDraftRenderer = resolve; });
        return requestAdapter ? requestAdapter(...args) : null;
      };
      if (gpu) Object.defineProperty(gpu, "requestAdapter", { value: delayed });
      else Object.defineProperty(navigator, "gpu", { value: { requestAdapter: delayed } });
    });
    const startingCode = delayedEditor.getByLabel("Scene cue");
    const run = delayedEditor.getByRole("button", { name: "Run", exact: true });
    const picker = delayedEditor.getByRole("combobox", { name: "Example", exact: true });
    const startupStatus = delayedEditor.locator("#status");
    const releaseRenderer = () => delayedEditor.evaluate(() => window.releaseDraftRenderer());
    async function openDuringStartup(test, example = "textured-box-jsx") {
      const query = new URLSearchParams({ example, startup: test });
      await delayedEditor.goto(new URL("?" + query + "#startup-draft", url).href);
      await delayedEditor.waitForFunction(() => Boolean(window.releaseDraftRenderer));
      assert.equal(await run.isEnabled(), false);
    }

    await openDuringStartup("preset");
    await picker.selectOption("scene-texture-bridge-jsx");
    await releaseRenderer();
    await startupStatus.filter({ hasText: "Scene committed (1)" }).waitFor();
    assert.equal(await picker.inputValue(), "scene-texture-bridge-jsx");
    assert.equal(await delayedEditor.locator("#stage-output-label").textContent(), "Output o2");

    await openDuringStartup("reset");
    const presetSource = await startingCode.inputValue();
    const frequency = delayedEditor.getByRole("spinbutton", { name: "Frequency value" });
    const presetFrequency = await frequency.inputValue();
    await startingCode.fill("throw Error('reset should discard this edited cue');");
    await frequency.fill("13");
    await delayedEditor.getByRole("button", { name: "Reset sketch", exact: true }).click();
    assert.equal(await startingCode.inputValue(), presetSource);
    assert.equal(await frequency.inputValue(), presetFrequency);
    await releaseRenderer();
    await startupStatus.filter({ hasText: "Scene committed (1)" }).waitFor();
    assert.equal(await delayedEditor.locator("#stage-output-label").textContent(), "Output o0");

    await openDuringStartup("params", "scene-texture-bridge-jsx");
    await picker.selectOption("textured-box-jsx");
    await frequency.fill("13");
    await releaseRenderer();
    await startupStatus.filter({ hasText: "Draft ready" }).waitFor();
    assert.equal(await startingCode.inputValue(), presetSource);
    assert.equal(await frequency.inputValue(), "13");

    await openDuringStartup("draft", "scene-texture-bridge-jsx");
    await picker.selectOption("textured-box-jsx");
    assert.equal(await startingCode.inputValue(), presetSource);

    const draft = "window.startupDraftRuns = (window.startupDraftRuns || 0) + 1; solid(params.frequency / 24).out(o0); render(o0);";
    await startingCode.fill(draft);
    await frequency.fill("13");
    await delayedEditor.evaluate(() => {
      window.sessionStorage.setItem("test-released-renderer", "1");
      window.releaseDraftRenderer();
    });
    await delayedEditor.waitForFunction(() => document.querySelector("#status").textContent.startsWith("Draft ready"));
    assert.equal(await startingCode.inputValue(), draft);
    assert.equal(await frequency.inputValue(), "13");
    assert.equal(await delayedEditor.evaluate(() => window.startupDraftRuns), undefined);
    await startingCode.press("Control+Shift+Enter");
    await delayedEditor.waitForFunction(() => document.querySelector("#status").textContent.startsWith("Scene committed"));
    assert.equal(await delayedEditor.evaluate(() => window.startupDraftRuns), 1);
    await delayedEditor.waitForURL((href) => href.searchParams.get("code") === draft);
    await delayedEditor.reload();
    await delayedEditor.waitForFunction(() => document.querySelector("#status").textContent.startsWith("Shared sketch loaded"));
    assert.equal(await startingCode.inputValue(), draft);
    assert.equal(await frequency.inputValue(), "13");
    assert.equal(await delayedEditor.evaluate(() => window.startupDraftRuns), undefined);
    editorIntegration.startupDraft = {
      cleanPresetRan: true, defaultsRanAfterReset: true, paramsStayedUnevaluated: true,
      preserved: true, explicitRun: true, restoredUnevaluated: true,
    };
  } finally {
    await delayedEditor.close();
  }

  let startupShutdown;
  if (baseline.backend === "webgpu") {
    const startup = await browser.newPage({ viewport: page.viewportSize() });
    try {
      await startup.addInitScript(() => {
        window.startupObserved = false;
        window.observeTriodePlayground = () => { window.startupObserved = true; };
        const requestAdapter = window.GPU.prototype.requestAdapter;
        window.GPU.prototype.requestAdapter = async function (...args) {
          await new Promise((resolve) => { window.releaseStartupAdapter = resolve; });
          return requestAdapter.apply(this, args);
        };
        const requestDevice = window.GPUAdapter.prototype.requestDevice;
        window.GPUAdapter.prototype.requestDevice = async function (...args) {
          const device = await requestDevice.apply(this, args);
          device.lost.then(({ reason }) => { window.startupDeviceLost = reason; });
          return device;
        };
      });
      await startup.goto(url);
      await startup.waitForFunction(() => Boolean(window.releaseStartupAdapter));
      await startup.getByRole("button", { name: "Shutdown" }).click();
      await startup.waitForFunction(() => document.querySelector("output").textContent === "Shut down");
      await startup.evaluate(() => window.releaseStartupAdapter());
      await startup.waitForFunction(() => window.startupDeviceLost === "destroyed");
      startupShutdown = await startup.evaluate(() => ({
        hostStarted: window.startupObserved,
        deviceLost: window.startupDeviceLost,
        status: document.querySelector("output").textContent,
      }));
      assert.deepEqual(startupShutdown, { hostStarted: false, deviceLost: "destroyed", status: "Shut down" });
    } finally {
      await startup.close();
    }
  }

  const links = {};
  const legacy = await browser.newPage({ viewport: page.viewportSize() });
  try {
    const legacyFields = {
      example: "textured-box", mode: "restart",
      code: "// café 🎛️\r\nsolid(0.2, 0.3, 0.5).out();\r\nrender(o0);\r\n",
      params: '{ "frequency": 8, "spinX": 0.022 }',
    };
    await legacy.goto(new URL("?" + new URLSearchParams(legacyFields), url).href);
    await legacy.waitForFunction(() => document.querySelector("#status").textContent.startsWith("Shared sketch loaded"));
    await legacy.getByLabel("Scene cue").press("Control+Shift+Enter");
    await legacy.waitForFunction(() => document.querySelector("#status").textContent.startsWith("Scene committed"));
    await legacy.getByRole("button", { name: "Copy Link" }).click();
    for (const [name, value] of Object.entries(legacyFields)) {
      assert.equal(new URL(legacy.url()).searchParams.get(name), value);
    }
    links.inline = legacyFields;

    const archiveLink = legacy.getByRole("link", { name: "Open original sketch in the legacy Playground" });
    const originalScene = "// café 🎛️\r\nscene().box().out();\r\n";
    for (const [label, example, params, control, value] of [
      ["maintainedId", "feedback-kaleid", '{ "sides": 8 }', "#param-sides", "8"],
      ["codeOnly", null, '{ "frequency": 12.5 }', "#param-frequency", "12.5"],
    ]) {
      const fields = { code: originalScene, mode: "restart", params, ...(example && { example }) };
      await legacy.goto(new URL("?" + new URLSearchParams(fields), url).href);
      await legacy.waitForFunction(() => document.querySelector("#status").textContent.startsWith("Shared sketch loaded"));
      assert.equal(await legacy.locator(control).inputValue(), value);
      const archiveHref = new URL(await archiveLink.getAttribute("href"), legacy.url());
      for (const [name, expected] of Object.entries(fields)) {
        assert.equal(archiveHref.searchParams.get(name), expected);
      }
      await archiveLink.click();
      await legacy.waitForFunction(() => document.querySelector("#status").textContent === "Live (restart)");
      assert.equal(await legacy.locator("#code-editor").inputValue(), originalScene.replaceAll("\r\n", "\n"));
      assert.equal(await legacy.locator(control).inputValue(), value);
      links[label] = { fields, archive: archiveHref.pathname, control, value };
    }

    const exampleOnly = { example: "textured-box", mode: "continuous", params: '{"frequency":12.5,"spinX":0.022}' };
    await legacy.goto(new URL("?" + new URLSearchParams(exampleOnly), url).href);
    await legacy.waitForFunction(() => document.querySelector("#status").textContent.startsWith("Original sketch loaded"));
    const sourceBefore = await legacy.locator("#code-editor").inputValue();
    assert.equal(await legacy.locator("#param-frequency").inputValue(), "12.5");
    await legacy.getByRole("spinbutton", { name: "Frequency value" }).fill("9");
    assert.equal(await legacy.locator("#param-frequency").inputValue(), "9");
    await archiveLink.click();
    await legacy.waitForFunction(() => document.querySelector("#status").textContent === "Live (continuous)");
    assert.equal(await legacy.locator("#code-editor").inputValue(), sourceBefore);
    assert.equal(await legacy.locator("#param-frequency").inputValue(), "9");
    assert.equal(await legacy.locator("#param-spinX").inputValue(), "0.022");
    const originalUrl = new URL("../dist/triode.js", legacy.url()).href;
    const originalBundle = await (await legacy.request.get(originalUrl)).body();
    const originalSha = createHash("sha256").update(originalBundle).digest("hex");
    assert.equal(originalSha, "de56ac227d91d228c1c0f6a97be9a852e60c7fc7b3c69e84aabb6c6529644faa");
    links.exampleOnly = { ...exampleOnly, archivedFrequency: 9, originalSha };
  } finally {
    await legacy.close();
  }

  const historyPage = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await historyPage.goto(new URL("?example=textured-box-jsx&mode=restart#review", url).href);
    const historyEditor = historyPage.getByLabel("Scene cue");
    const picker = historyPage.locator("#example-select");
    const status = historyPage.locator("#status");
    await status.filter({ hasText: "Scene committed" }).waitFor({ state: "attached" });
    await historyPage.locator("#code-tab").click();
    const firstDraft = "solid(params.frequency / 24, 0, 1).out(o0); render(o0);";
    await historyEditor.fill(firstDraft);
    const stage = historyPage.locator("#playground-canvas");
    const dimensions = () => stage.evaluate((canvas) => [canvas.width, canvas.height]);
    const hiddenSize = await dimensions();
    assert.ok(hiddenSize.every((value) => value > 200));
    assert.equal(await stage.isVisible(), false);
    await historyPage.locator("#preview-tab").click();
    assert.deepEqual(await dimensions(), hiddenSize);
    const frequency = historyPage.getByRole("spinbutton", { name: "Frequency value" });
    await frequency.fill("14");
    await historyPage.locator("#code-tab").click();

    await Promise.all([
      historyPage.waitForEvent("dialog").then((dialog) => dialog.dismiss()),
      picker.selectOption("scene-texture-bridge-jsx"),
    ]);
    assert.equal(await picker.inputValue(), "textured-box-jsx");
    assert.equal(await historyEditor.inputValue(), firstDraft);
    await Promise.all([
      historyPage.waitForEvent("dialog").then((dialog) => dialog.accept()),
      picker.selectOption("scene-texture-bridge-jsx"),
    ]);
    await historyPage.waitForURL(/example=scene-texture-bridge-jsx/);

    const latestDraft = "// café 🎛️\nsolid(0, 1, 1).out(o0); render(o0);";
    const hadDebounced = await historyEditor.evaluate((editor, code) => {
      editor.value = code;
      editor.dispatchEvent(new window.Event("input", { bubbles: true }));
      const saved = new URLSearchParams(window.location.search).has("code");
      window.history.back();
      return saved;
    }, latestDraft);
    assert.equal(hadDebounced, false);
    await historyPage.waitForURL(/example=textured-box-jsx/);
    await status.filter({ hasText: "Shared sketch loaded" }).waitFor({ state: "attached" });
    assert.equal(await historyEditor.inputValue(), firstDraft);
    assert.equal(new URL(historyPage.url()).searchParams.get("params"), '{"frequency":14}');
    await historyPage.goForward();
    await status.filter({ hasText: "Shared sketch loaded" }).waitFor({ state: "attached" });
    assert.equal(await historyEditor.inputValue(), latestDraft);
    await historyPage.reload();
    await status.filter({ hasText: "Shared sketch loaded" }).waitFor({ state: "attached" });
    assert.equal(await historyEditor.inputValue(), latestDraft);
    assert.equal(new URL(historyPage.url()).searchParams.get("mode"), "restart");
    assert.equal(new URL(historyPage.url()).hash, "#review");
    await historyPage.goto(new URL("?example=textured-box-jsx&mode=restart#review", url).href);
    await status.filter({ hasText: "Scene committed" }).waitFor({ state: "attached" });
    await historyPage.locator("#code-tab").click();
    const defaults = await historyEditor.inputValue();
    const reset = historyPage.getByRole("button", { name: "Reset sketch", exact: true });
    const originalHistoryLength = await historyPage.evaluate(() => window.history.length);
    await reset.click();
    assert.equal(await historyPage.evaluate(() => window.history.length), originalHistoryLength);

    const resetDraft = "// keep this 🎛️\nsolid(1).out(o0); render(o0);";
    const hadResetDebounced = await historyEditor.evaluate((editor, code) => {
      editor.value = code;
      editor.dispatchEvent(new window.Event("input", { bubbles: true }));
      const frequency = document.querySelector("#param-frequency");
      frequency.value = "13";
      frequency.dispatchEvent(new window.Event("input", { bubbles: true }));
      const saved = new URLSearchParams(window.location.search).has("code");
      document.querySelector("#reset-btn").click();
      return saved;
    }, resetDraft);
    assert.equal(hadResetDebounced, false);
    await status.filter({ hasText: "Scene committed" }).waitFor({ state: "attached" });
    assert.equal(await historyEditor.inputValue(), defaults);
    assert.equal(new URL(historyPage.url()).searchParams.has("params"), false);
    assert.equal(new URL(historyPage.url()).searchParams.has("code"), false);
    await historyPage.goBack();
    await status.filter({ hasText: "Shared sketch loaded" }).waitFor({ state: "attached" });
    assert.equal(await historyEditor.inputValue(), resetDraft);
    assert.equal(await historyPage.locator("#param-frequency").inputValue(), "13");
    assert.equal(new URL(historyPage.url()).searchParams.get("mode"), "restart");
    assert.equal(new URL(historyPage.url()).hash, "#review");
    await historyPage.goForward();
    await status.filter({ hasText: "Scene committed" }).waitFor({ state: "attached" });
    assert.equal(await historyEditor.inputValue(), defaults);

    await historyPage.locator("#preview-tab").click();
    await frequency.fill("12");
    await historyPage.locator("#code-tab").click();
    await reset.evaluate((button) => {
      const pushState = window.history.pushState;
      try {
        window.history.pushState = () => { throw new Error("History unavailable"); };
        button.click();
      } finally {
        window.history.pushState = pushState;
      }
    });
    await historyPage.getByText("Could not open a new history entry. Your draft is still here.").waitFor();
    assert.equal(await historyPage.locator("#param-frequency").inputValue(), "12");
    await reset.click();
    assert.equal(await historyPage.locator("#param-frequency").inputValue(), "8");
    await historyPage.goBack();
    await status.filter({ hasText: "Shared sketch loaded" }).waitFor({ state: "attached" });
    assert.equal(new URL(historyPage.url()).searchParams.has("code"), false);
    assert.equal(await historyPage.locator("#param-frequency").inputValue(), "12");

    editorIntegration.history = {
      canceled: true, beforeDebounce: true, restoredAfterReload: true, hiddenSize,
      resetDraft: true, resetWithParamsOnly: true, retainedWhenPushFails: true,
    };
  } finally {
    await historyPage.close();
  }

  console.log(JSON.stringify({
    browser: browserName, version: browser.version(), build, sha256, editorIntegration, links, viewport: page.viewportSize(), baseline, changes, ranges, transactions, resets, pulse, stopped, startupShutdown, reportedErrors: errors,
  }, null, 2));
}

try {
  await checkHookTargetReset();
  if (!process.argv.includes("--hook-target-reset-only")) await checkEditor();
} finally {
  await browser.close();
}

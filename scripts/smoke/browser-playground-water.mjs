import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const directory =
  process.env.TRIODE_REHEARSAL_OUTPUT ?? ".omx/evidence/dynamic-water";
const base =
  process.env.TRIODE_PLAYGROUND_URL ?? "http://127.0.0.1:8779/playground/";
const formula = "0.35 * Math.sin(i / 5 + (t + i) / 7)";
const revisedFormula = formula.replace("i / 5", "i / 9");
const preset = "dynamic-water-geometry-jsx";
const backends = process.argv.includes("--force-webgl2")
  ? ["webgl2"]
  : ["webgpu", "webgl2"];
await mkdir(directory, { recursive: true });
const browser = await chromium.launch({
  channel: "chrome",
  ...(backends.includes("webgpu") &&
    process.platform === "linux" && {
      args: [
        "--enable-unsafe-webgpu",
        "--enable-features=Vulkan",
        "--use-angle=vulkan",
        "--disable-vulkan-surface",
      ],
    }),
});

async function rehearse(backend) {
  const page = await browser.newPage({
    viewport: { width: 1100, height: 800 },
  });
  await page.addInitScript(() => {
    const observedTypes = new Set([
      "keydown",
      "keyup",
      "blur",
      "pointerdown",
      "pointermove",
    ]);
    const active = new Map([...observedTypes].map((type) => [type, new Map()]));
    let listenerId = 0;
    for (const [method, handle] of [
      [
        "addEventListener",
        (listeners, listener) => listeners.set(listener, ++listenerId),
      ],
      [
        "removeEventListener",
        (listeners, listener) => listeners.delete(listener),
      ],
    ]) {
      const original = window.EventTarget.prototype[method];
      window.EventTarget.prototype[method] = function (
        type,
        listener,
        options,
      ) {
        if (this.id === "playground-canvas" && observedTypes.has(type)) {
          handle(active.get(type), listener);
        }
        return original.call(this, type, listener, options);
      };
    }
    window.observeTriodePlayground = (
      runtime,
      host,
      _getLoop,
      { DataUtils },
    ) => {
      const tick = runtime.tick.bind(runtime);
      let watchPublication = false;
      runtime.tick = (delta) => tick(watchPublication ? delta : 0);
      window.auditWaterPublication = (divisor) => {
        const output = runtime.o[0];
        const pass = output.passes[0];
        const mesh = pass.scene.children.find((object) => object.isMesh);
        const probe = () => ({
          phase: host.inspect(output).waterElapsed,
          pose: [
            ...pass.camera.position.toArray(),
            ...pass.camera.quaternion.toArray(),
          ],
          heights: [0, 7, 17, 47].map((i) =>
            mesh.geometry.attributes.position.getY(i),
          ),
        });
        const draw = pass.draw;
        const present = runtime.presentation.draw;
        let drawn;
        pass.draw = function (...args) {
          drawn = { ...probe(), synthTime: runtime.synth.time };
          return draw.apply(this, args);
        };
        runtime.presentation.draw = function (...args) {
          const live = probe();
          const isEdited = [0, 7, 17, 47].every((i, index) => {
            const expected = Math.fround(
              0.35 * Math.sin(i / divisor + (live.phase + i) / 7),
            );
            return live.heights[index] === expected;
          });
          if (isEdited) {
            window.waterPublication = {
              drawn,
              live: { ...live, synthTime: runtime.synth.time },
            };
            watchPublication = false;
            pass.draw = draw;
            runtime.presentation.draw = present;
          }
          return present.apply(this, args);
        };
        watchPublication = true;
      };
      window.waterSample = async (frames, capture) => {
        for (let n = 0; n < frames; n++) tick(1000 / 60);
        tick(0);
        const output = runtime.o[0];
        const hostState = host.inspect(output);
        const pass = output.passes[0];
        const mesh = pass?.scene?.children.find((object) => object.isMesh);
        let image;
        if (capture) {
          // A headless WebGPU swapchain may already have released its canvas image.
          const target = output.history.read;
          const { width, height } = target;
          const data = await runtime.renderer.readRenderTargetPixelsAsync(
            target,
            0,
            0,
            width,
            height,
          );
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const context = canvas.getContext("2d");
          const pixels = context.createImageData(width, height);
          for (let i = 0; i < pixels.data.length; i++) {
            pixels.data[i] = 255 * DataUtils.fromHalfFloat(data[i]);
          }
          context.putImageData(pixels, 0, 0);
          image = canvas.toDataURL("image/png").split(",")[1];
        }
        return {
          renderer: runtime.rendering,
          display: runtime.isRenderingAll ? "all" : runtime.output.label,
          ...hostState,
          scene: pass?.scene?.uuid,
          geometry: mesh?.geometry.uuid,
          texture: mesh?.material.map.uuid,
          textureSize: mesh && [
            mesh.material.map.image.width,
            mesh.material.map.image.height,
          ],
          fog: pass?.scene?.fog?.density,
          tabIndex: runtime.canvas.getAttribute("tabindex"),
          position: pass?.camera?.position.toArray(),
          listeners: Object.fromEntries(
            [...active].map(([type, listeners]) => [
              type,
              [...listeners.values()],
            ]),
          ),
          heights:
            mesh &&
            Array.from({ length: 128 }, (_, i) =>
              mesh.geometry.attributes.position.getY(i),
            ),
          image,
        };
      };
    };
  });

  const url = new URL(base);
  url.searchParams.set("example", preset);
  if (backend === "webgl2") url.searchParams.set("backend", backend);
  await page.goto(url.href);
  const editor = page.getByLabel("Scene cue");
  const status = page.locator("#status");
  const canvas = page.locator("#playground-canvas");
  const wait = async (before, prefix) => {
    try {
      await page.waitForFunction(
        ({ before, prefix }) => {
          const text = document.querySelector("#status").textContent;
          return text !== before && text.startsWith(prefix);
        },
        { before, prefix },
        { timeout: 10000 },
      );
    } catch (error) {
      throw new Error(await status.textContent(), { cause: error });
    }
  };
  await wait(null, "Scene committed");
  const stock = await editor.inputValue();
  const revised = stock.replace(formula, revisedFormula);
  assert.notEqual(stock, revised);
  const records = {};
  async function sample(label, frames = 0, capture = false) {
    const { image, ...state } = await page.evaluate(
      ({ frames, capture }) => window.waterSample(frames, capture),
      { frames, capture },
    );
    assert.equal(state.renderer.backend, backend);
    if (backend === "webgpu")
      assert.equal(state.renderer.adapter.isFallbackAdapter, false);
    if (image) {
      const png = Buffer.from(image, "base64");
      state.pixels = createHash("sha256").update(png).digest("hex");
      await writeFile(path.join(directory, `${backend}-${label}.png`), png);
    }
    records[label] = state;
    return state;
  }
  async function submit(source, marker, shortcut = "Alt+Enter") {
    await editor.fill(source);
    const at = source.indexOf(marker);
    assert.ok(at >= 0);
    await editor.evaluate((field, caret) => {
      field.setSelectionRange(caret, caret);
    }, at);
    const before = await status.textContent();
    await editor.press(shortcut);
    return before;
  }
  async function run(source, marker, prefix = "Scene committed") {
    await wait(await submit(source, marker), prefix);
  }
  function retained(before, after) {
    for (const key of [
      "commit",
      "scene",
      "camera",
      "geometry",
      "texture",
      "listeners",
      "pose",
      "position",
    ]) {
      assert.deepEqual(after[key], before[key], key);
    }
    assert.equal(after.waterElapsed, before.waterElapsed);
  }
  function expectWave(snapshot, divisor) {
    snapshot.heights.forEach((value, i) => {
      const expected = Math.fround(
        0.35 * Math.sin(i / divisor + (snapshot.waterElapsed + i) / 7),
      );
      assert.ok(
        Math.abs(value - expected) < 0.000001,
        `vertex ${i} on ${backend}`,
      );
    });
    let crossings = 0;
    for (let i = 1; i < snapshot.heights.length; i++) {
      if (snapshot.heights[i - 1] < 0 && snapshot.heights[i] >= 0) crossings++;
    }
    return crossings;
  }
  async function walkAndTurn(label, speed) {
    const before = await sample(label + "-before-input");
    const box = await canvas.boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 32, y + 12, { steps: 4 });
    await page.mouse.up();
    assert.ok(
      await canvas.evaluate((element) => document.activeElement === element),
    );
    await page.keyboard.down("w");
    const after = await sample(label, 12, true);
    await page.keyboard.up("w");
    const moved = Math.hypot(
      ...after.position.map((value, i) => value - before.position[i]),
    );
    assert.ok(
      Math.abs(moved - speed * 0.2) < 0.00001,
      `${label}: walked ${moved}`,
    );
    assert.notDeepEqual(after.pose, before.pose);
    for (const key of ["listeners", "camera", "geometry", "texture"])
      assert.deepEqual(after[key], before[key], key);
    return after;
  }

  try {
    const initial = await sample("initial");
    assert.ok(initial.textureSize.every((value) => value > 0));
    assert.equal(initial.fog, 0.07);
    const before = await walkAndTurn("before", initial.liveParams.movement);
    const originalCrossings = expectWave(before, 5);
    await run(revised, "deformHeight");
    const edited = await sample("edited", 0, true);
    retained(before, edited);
    const editedCrossings = expectWave(edited, 9);
    assert.ok(originalCrossings > editedCrossings);
    assert.notEqual(edited.pixels, before.pixels);
    const moving = await sample("edited-moving", 12, true);
    assert.ok(
      Math.abs(moving.waterElapsed - edited.waterElapsed - 2) < 0.00001,
    );
    expectWave(moving, 9);
    assert.notEqual(edited.pixels, moving.pixels);
    const navigated = await walkAndTurn(
      "edited-navigated",
      edited.liveParams.movement,
    );

    for (const [label, invalid, error] of [
      [
        "throw",
        `(i === 16383 ? (() => { throw Error("rehearsal throw") })() : ${revisedFormula})`,
        "Draw: rehearsal throw",
      ],
      [
        "nan",
        `(i === 16383 ? NaN : ${revisedFormula})`,
        "Draw: Expected a finite height at vertex 16383",
      ],
    ]) {
      await run(
        revised.replace(revisedFormula, invalid),
        "deformHeight",
        error,
      );
      const rejected = await sample(label, 0, true);
      retained(navigated, rejected);
      assert.equal(rejected.pixels, navigated.pixels);
      assert.deepEqual(rejected.heights, navigated.heights);
    }

    const deadline = navigated.waterElapsed + 0.5;
    const late = revised.replace(
      revisedFormula,
      `(t > ${deadline} && i === 16383 ? Infinity : 0.12 * Math.sin(i / 9 + (t + i) / 7))`,
    );
    await run(late, "deformHeight");
    const accepted = await sample("late-rule-published");
    retained(navigated, accepted);
    assert.notDeepEqual(accepted.heights, navigated.heights);
    await page.locator("#inspect-output").selectOption("o0");
    const jump = page.locator("#jump-to-cue");
    assert.equal(await jump.isEnabled(), true);
    const recovered = await sample("late-failure-recovered", 12, true);
    await wait(null, "Deformation: Expected a finite height at vertex 16383");
    expectWave(recovered, 9);
    assert.deepEqual(recovered.listeners, navigated.listeners);
    assert.deepEqual(recovered.position, navigated.position);
    assert.equal(await jump.isDisabled(), true);
    assert.match(
      await page.locator("#inspection-status").textContent(),
      /producing cue unavailable/i,
    );
    await page.locator("#return-authored-output").click();
    await walkAndTurn("after-recovery", initial.liveParams.movement);

    await run(revised.replace("render(o0);", "render(o1);"), "render(o1);");
    const hidden = await sample("display-o1");
    assert.equal(hidden.display, "o1");
    for (const [type, listeners] of Object.entries(hidden.listeners)) {
      assert.equal(before.listeners[type].length - listeners.length, 1, type);
    }
    await run(revised, "render(o0);");
    const shown = await sample("display-o0");
    assert.equal(shown.display, "o0");
    for (const [type, listeners] of Object.entries(hidden.listeners)) {
      assert.equal(shown.listeners[type].length - listeners.length, 1, type);
    }
    assert.equal(shown.scene, before.scene);
    expectWave(shown, 9);

    const rejectedBuffer = revised.replace(
      revisedFormula,
      "(i === 16383 ? NaN : 0)",
    );
    await wait(
      await submit(rejectedBuffer, "deformHeight", "Control+Shift+Enter"),
      "Draw: Expected a finite height at vertex 16383",
    );
    retained(shown, await sample("failed-full-buffer"));
    await run(
      revised.replace(
        "speed={movement}",
        "speed={(() => { throw Error('bad movement'); })}",
      ),
      "const speed",
      "Draw: bad movement",
    );
    retained(shown, await sample("failed-scene"));
    await run(
      revised.replace("speed={movement}", "speed={() => movement() * 2}"),
      "const speed",
    );
    const replaced = await sample("scene-only");
    assert.notEqual(replaced.scene, shown.scene);
    replaced.pose.forEach((value, i) =>
      assert.ok(Math.abs(value - shown.pose[i]) < 0.000001),
    );
    assert.deepEqual(replaced.position, shown.position);
    expectWave(replaced, 5);
    await walkAndTurn("new-movement", initial.liveParams.movement * 2);

    const blocked = revised.replace(
      "deformHeight",
      "await new Promise(resolve => { window.releaseOldWave = resolve; });\ndeformHeight",
    );
    await submit(blocked, "deformHeight");
    await page.waitForFunction(() => window.releaseOldWave);
    await run(stock, "deformHeight");
    await page.evaluate(() => window.releaseOldWave());
    const newest = await sample("superseded-wave");
    expectWave(newest, 5);
    assert.equal(newest.scene, replaced.scene);

    await page.evaluate(() => window.auditWaterPublication(9));
    await run(revised, "deformHeight");
    const boundary = await page.evaluate(() => window.waterPublication);
    const { synthTime: drawTime, ...drawn } = boundary.drawn;
    const { synthTime: presentTime, ...live } = boundary.live;
    assert.deepEqual(
      live,
      drawn,
      "first presented frame must match live pose and wave sample",
    );
    if (backend === "webgpu")
      assert.ok(presentTime > drawTime, "WebGPU validation crossed RAF ticks");
    records.publicationBoundary = boundary;
    const resumed = await sample("resumed-clock");
    const deferredWaveTime = (presentTime - drawTime) * 10;
    assert.ok(
      Math.abs(resumed.waterElapsed - live.phase - deferredWaveTime) < 0.00001,
    );

    const speedSlider = page.getByRole("slider", { name: "Wave speed" });
    const withLiveHeight = revised.replace(
      `deformHeight((i, t) => ${revisedFormula})`,
      'const waveAmount = liveParam("speed", o0);\ndeformHeight(() => waveAmount() / 4)',
    );
    await run(withLiveHeight, "deformHeight");
    const initialHeight = await sample("live-wave-initial");
    assert.equal(initialHeight.heights[0], 0.25);
    await speedSlider.focus();
    await speedSlider.press("End");
    const liveHeight = await sample("live-wave-slider", 12);
    assert.ok(liveHeight.heights.every((height) => height === 0.5));
    assert.equal(liveHeight.geometry, initialHeight.geometry);
    assert.ok(
      Math.abs(liveHeight.waterElapsed - initialHeight.waterElapsed - 4) <
        0.00001,
    );
    const lateHeight = withLiveHeight.replace(
      "() => waveAmount() / 4",
      `(_i, t) => t > ${liveHeight.waterElapsed + 0.5} ? NaN : waveAmount() / 8`,
    );
    await run(lateHeight, "deformHeight");
    await speedSlider.press("ArrowLeft");
    const restoredHeight = await sample("live-wave-restored", 12);
    assert.ok(
      restoredHeight.heights.every((height) => height === Math.fround(1.9 / 4)),
    );
    await speedSlider.press("ArrowLeft");
    const updatedFallback = await sample("live-wave-restored-slider");
    assert.ok(
      updatedFallback.heights.every(
        (height) => height === Math.fround(1.8 / 4),
      ),
    );
    const staticHeight = revised.replace(revisedFormula, "params.speed / 4");
    await run(staticHeight, "deformHeight");
    await speedSlider.press("End");
    const pendingHeight = await sample("wave-snapshot-pending");
    assert.ok(
      pendingHeight.heights.every((height) => height === Math.fround(1.8 / 4)),
    );
    assert.equal(
      await page
        .locator('[data-parameter="speed"]')
        .getAttribute("data-parameter-state"),
      "pending",
    );
    await speedSlider.press("Home");
    for (let i = 0; i < 10; i++) await speedSlider.press("ArrowRight");
    await run(revised, "deformHeight");

    const secondScene = stock
      .replaceAll("o0", "o1")
      .replace(
        "speed={movement}",
        "speed={() => { if (window.tripWalkSpeed) throw Error('late movement error'); return movement(); }}",
      );
    const displayOther = revised.replace("render(o0);", "render(o1);");
    await run(secondScene, "const speed");
    await run(displayOther, "render(o1);");
    const otherWalk = await sample("walk-display-o1");
    assert.equal(otherWalk.tabIndex, "0");
    await run(revised, "render(o0);");
    const returnedWalk = await sample("walk-display-o0");
    assert.equal(returnedWalk.tabIndex, "0");
    for (const [type, listeners] of Object.entries(hidden.listeners)) {
      assert.equal(
        otherWalk.listeners[type].length - listeners.length,
        1,
        type,
      );
      assert.equal(
        returnedWalk.listeners[type].length - listeners.length,
        1,
        type,
      );
    }
    await walkAndTurn("returned-walk", initial.liveParams.movement * 2);
    await run(displayOther, "render(o1);");
    await page.evaluate(() => {
      window.tripWalkSpeed = true;
    });
    await wait(null, "Animation: late movement error");
    const failedMovement = await sample("late-movement-error");
    assert.deepEqual(failedMovement.listeners, hidden.listeners);
    assert.equal(failedMovement.tabIndex, hidden.tabIndex);
    await run(revised, "render(o0);");

    const speedState = page.locator('[data-parameter="speed"]');
    const fullLate =
      "// @cue writes=o0,display\nconst waterOutput = o0;\n" +
      stock.replace(
        `deformHeight((i, t) => ${formula}).out(o0)`,
        "deformHeight((i, t) => t > 1 ? NaN : params.speed / 4).out(waterOutput)",
      );
    await wait(
      await submit(fullLate, "deformHeight", "Control+Shift+Enter"),
      "Scene committed",
    );
    await speedSlider.press("End");
    const fullPending = await sample("full-wave-pending");
    assert.equal(fullPending.heights[0], 0.25);
    assert.equal(
      await speedState.getAttribute("data-parameter-state"),
      "pending",
    );
    const fullRecovered = await sample("full-wave-recovered", 12);
    expectWave(fullRecovered, 5);
    assert.equal(await speedState.getAttribute("data-parameter-state"), "live");

    const fullStatic = stock.replace(formula, "params.speed / 4");
    await wait(
      await submit(fullStatic, "deformHeight", "Control+Shift+Enter"),
      "Scene committed",
    );
    await speedSlider.press("ArrowLeft");
    assert.equal(
      await speedState.getAttribute("data-parameter-state"),
      "pending",
    );
    await run(revised, "deformHeight");
    await run(stock, "deformHeight");
    assert.equal(await speedState.getAttribute("data-parameter-state"), "live");

    await page.getByLabel("Scene output").selectOption("o0");
    const beforeClear = await status.textContent();
    await page.getByRole("button", { name: "Clear Scene" }).click();
    await wait(beforeClear, "Scene cleared");
    await run(
      revised,
      "deformHeight",
      "Draw: No compatible height surface on o0",
    );
    const cleared = await sample("retired");
    assert.deepEqual(cleared.listeners, hidden.listeners);
    assert.equal(cleared.tabIndex, hidden.tabIndex);
    assert.equal(cleared.geometry, undefined);
    await writeFile(
      path.join(directory, `${backend}.json`),
      JSON.stringify(records, null, 2) + "\n",
    );
    console.log(
      JSON.stringify({
        renderer: before.renderer,
        crossings: [originalCrossings, editedCrossings],
        states: Object.keys(records),
      }),
    );
  } finally {
    await page.close();
  }
}

try {
  for (const backend of backends) await rehearse(backend);
} finally {
  await browser.close();
}

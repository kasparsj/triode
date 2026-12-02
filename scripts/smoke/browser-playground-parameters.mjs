import assert from "node:assert/strict";
import { chromium, firefox } from "playwright";

function observeParameters() {
  window.observeTriodePlayground = (
    runtime,
    host,
    scheduled,
    { DataUtils },
  ) => {
    const attempts = [];
    let next;
    let frames = 0;
    const tick = runtime.tick.bind(runtime);
    runtime.tick = (delta) => {
      tick(delta);
      frames++;
    };
    const run = host.run.bind(host);
    host.run = (lease, evaluate, options) => {
      const fixture = next;
      next = undefined;
      const attempt = { at: window.performance.now(), prepared: false };
      attempts.push(attempt);
      lease.signal.addEventListener(
        "abort",
        () => {
          if (attempt.published === undefined) attempt.aborted = true;
        },
        { once: true },
      );
      return run(
        lease,
        async (scope) => {
          await evaluate(scope);
          attempt.params = scope.params;
          attempt.prepared = true;
          await fixture?.gate;
          if (fixture?.fail) throw new Error("parameter fixture failure");
        },
        options,
      ).then((id) => {
        attempt.published = id;
        return id;
      });
    };
    const pass = (index) => runtime.o[index].passes[0];
    const mesh = (index) =>
      pass(index)?.scene?.children.find(({ isMesh }) => isMesh);
    const sample = async (index, x) => {
      const target = runtime.o[index].history.read;
      const pixels = await runtime.renderer.readRenderTargetPixelsAsync(
        target,
        Math.floor(target.width * x),
        Math.floor(target.height / 2),
        1,
        1,
      );
      return Array.from(pixels.subarray(0, 4), DataUtils.fromHalfFloat);
    };
    window.parameterProbe = {
      inspect: () => ({
        attempts,
        frames,
        time: runtime.synth.time,
        managed: host.inspect(runtime.o[2]),
        passes: runtime.o.map(({ passes }) => passes.length),
        targets: runtime.o.map(({ history }) =>
          [history.read.texture.uuid, history.write.texture.uuid].sort(),
        ),
        sphere: mesh(2)?.uuid,
        geometry: mesh(2)?.geometry.parameters,
        torus: {
          id: mesh(0)?.uuid,
          geometry: mesh(0)?.geometry.parameters,
          rotation: mesh(0)?.rotation.toArray().slice(0, 3),
        },
        groupRotation:
          pass(0)?.scene?.getObjectByName("preset-motion")?.rotation.y,
        loop: scheduled() != null,
        view: runtime.output.label,
      }),
      sample,
      failNext: () => {
        next = { fail: true };
      },
      holdNext: () => {
        next = {
          gate: new Promise((resolve) => {
            window.releaseParameter = resolve;
          }),
        };
      },
      loseDevice: () => {
        const { device, gl } = runtime.renderer.backend;
        if (device) device.destroy();
        else {
          const extension = gl.getExtension("WEBGL_lose_context");
          if (!extension) throw new Error("WEBGL_lose_context unavailable");
          extension.loseContext();
        }
      },
    };
  };
}

const url =
  process.env.TRIODE_PLAYGROUND_URL ?? "http://127.0.0.1:8772/playground/";
const useFirefox = process.argv.includes("--firefox");
const browser = await (useFirefox ? firefox : chromium).launch(
  useFirefox
    ? {
        firefoxUserPrefs: {
          "dom.webgpu.enabled": false,
          "webgl.force-enabled": true,
        },
      }
    : { channel: "chrome" },
);
const page = await browser.newPage({ viewport: { width: 900, height: 780 } });
await page.addInitScript(observeParameters);
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const status = (pattern) =>
  page.locator("#status").filter({ hasText: pattern }).waitFor();
const read = () => page.evaluate(() => window.parameterProbe.inspect());
const sample = (index, x = 0.5) =>
  page.evaluate(
    ([slot, at]) => window.parameterProbe.sample(slot, at),
    [index, x],
  );
const waitForFrames = async (count = 6) => {
  const { frames } = await read();
  await page.waitForFunction(
    (wanted) => window.parameterProbe.inspect().frames >= wanted,
    frames + count,
  );
};
const editor = page.getByLabel("Scene cue");
const picker = page.locator("#example-select");
const spin = page.getByRole("spinbutton", { name: "Spin value" });
const replayPreset = "scene-texture-bridge-jsx";
const radius = page.getByRole("spinbutton", { name: "Sphere Radius value" });
const pending = (control) => page.locator("#parameter-status").filter({ hasText: new RegExp(`Parameters pending.*${control}`) }).waitFor();
const runBuffer = () => editor.press("Control+Shift+Enter");
const open = async (id, params, backend) => {
  const target = new URL(url);
  if (id) target.searchParams.set("example", id);
  if (params) target.searchParams.set("params", JSON.stringify(params));
  if (backend) target.searchParams.set("backend", backend);
  await page.goto(target.href);
  await status("Scene committed (1)");
};
const gateReplay = async () => {
  const index = (await read()).attempts.length;
  await page.evaluate(() => window.parameterProbe.holdNext());
  await radius.fill("0.2");
  await page.waitForFunction(
    (index) => window.parameterProbe.inspect().attempts[index]?.prepared,
    index,
  );
  return index;
};
const assertCanceled = async (index) => {
  await page.evaluate(() => window.releaseParameter());
  const { attempts } = await read();
  assert.equal(attempts[index].aborted, true);
  assert.equal(attempts[index].published, undefined);
};

try {
  await open();
  const initial = await read();
  await waitForFrames();
  assert.ok((await read()).managed.rotation > initial.managed.rotation);
  await editor.fill(
    "window.parameterDraftExecuted = true; solid(0, 1, 0).out(o1);",
  );
  await spin.fill("0");
  await waitForFrames();
  const paused = await read();
  await waitForFrames();
  assert.equal((await read()).managed.rotation, paused.managed.rotation);
  assert.equal(paused.managed.mesh, initial.managed.mesh);
  assert.equal(paused.managed.commit, initial.managed.commit);
  assert.equal(
    await page.evaluate(() => window.parameterDraftExecuted),
    undefined,
  );
  assert.equal(
    await editor.inputValue(),
    "window.parameterDraftExecuted = true; solid(0, 1, 0).out(o1);",
  );

  // Rapid live changes use the final value without publishing another graph.
  await spin.evaluate((number) => {
    for (const value of ["1", "1.5", "2", "2", "", "9", "2.5", "0"]) {
      number.value = value;
      number.dispatchEvent(new window.Event("input", { bubbles: true }));
    }
  });
  await waitForFrames();
  assert.equal((await read()).managed.rotation, paused.managed.rotation);
  await spin.evaluate((number) => {
    for (const value of ["1", "2", "", "9", "4", "4"]) {
      number.value = value;
      number.dispatchEvent(new window.Event("input", { bubbles: true }));
    }
  });
  await waitForFrames();
  const burst = await read();
  assert.equal(burst.attempts.length, 1);
  assert.ok(burst.managed.rotation > paused.managed.rotation);
  await waitForFrames();
  const afterBurst = await read();
  const spinRate =
    (afterBurst.managed.rotation - burst.managed.rotation) /
    (afterBurst.time - burst.time);
  assert.ok(Math.abs(spinRate - 4) < 0.001, String(spinRate));
  await page.waitForURL(
    (href) => href.searchParams.get("params") === '{"spin":4}',
  );
  await spin.fill("");
  assert.equal(await spin.inputValue(), "");
  await spin.press("Tab");
  assert.equal(await spin.inputValue(), "4");
  await waitForFrames();
  assert.equal((await read()).attempts.length, 1);
  console.log(
    "live spin changed the published scene without evaluating the draft or replacing its graph",
  );

  // Opening the exact saved draft uses the existing review-before-Run path.
  const share = page.url();
  await page.goto(share);
  await status("Shared sketch loaded");
  await spin.fill("3");
  assert.match(
    await page.locator("#parameter-status").textContent(),
    /Parameters pending/,
  );
  assert.equal((await read()).attempts.length, 0);
  assert.equal(
    await page.evaluate(() => window.parameterDraftExecuted),
    undefined,
  );
  await editor.press("Control+Shift+Enter");
  await status("Scene committed (1)");
  assert.equal(await page.evaluate(() => window.parameterDraftExecuted), true);

  await open(replayPreset);
  const replaySource = await editor.inputValue();
  for (const failing of [false, true]) {
    await open(replayPreset);
    const index = await gateReplay();
    await editor.fill(
      failing
        ? "solid(1).out(o3); throw new Error('manual cue failure');"
        : "solid(0, 1, 0).out(o3);",
    );
    await editor.press("Alt+Enter");
    await status(failing ? "manual cue failure" : "Scene committed (2)");
    await assertCanceled(index);
    await radius.fill("1.2");
    await pending("Sphere Radius");
    await page.waitForTimeout(120);
    const disarmed = await read();
    assert.equal(disarmed.attempts.length, 3);
    assert.equal(disarmed.managed.commit, 1);
    assert.equal((await sample(3))[1], failing ? 0 : 1);
    await editor.fill(replaySource);
    await editor.press("Control+Shift+Enter");
    await status(failing ? "Scene committed (2)" : "Scene committed (3)");
    await radius.fill("0.2");
    await status(failing ? "Parameters applied (3)" : "Parameters applied (4)");
  }
  console.log(
    "disjoint and failing manual cues aborted their admitted replay lease and required full-buffer rearm",
  );

  await open(replayPreset);
  await editor.fill(`setFunction({ name: 'replayFixtureColor', type: 'src', inputs: [],
  node: () => TSL.vec4(0, 0, 1, 1) });`);
  await editor.press("Control+Shift+Enter");
  await status("Scene committed (2)");
  await editor.fill(replaySource);
  await editor.press("Control+Shift+Enter");
  await status("Scene committed (3)");
  await radius.fill("0.2");
  await status("Parameters applied (4)");

  await editor.fill(`setFunction({ name: 'gradient', type: 'src', inputs: [],
  node: () => {
    window.replayFixtureOverride = (window.replayFixtureOverride || 0) + 1;
    return TSL.vec4(0, 0, 1, 1);
  } });`);
  await editor.press("Control+Shift+Enter");
  await status("Scene committed (5)");
  await editor.fill(replaySource);
  await editor.press("Control+Shift+Enter");
  await status("Scene committed (6)");
  await radius.fill("1.2");
  await pending("Sphere Radius");
  const overrideCalls = await page.evaluate(() => window.replayFixtureOverride);
  assert.ok(overrideCalls > 0);
  await page.waitForTimeout(120);
  assert.equal((await read()).attempts.length, 6);
  assert.equal(
    await page.evaluate(() => window.replayFixtureOverride),
    overrideCalls,
  );
  console.log(
    "new transforms kept automatic replay eligible; overriding a stock transform kept later inputs manual",
  );

  await open(replayPreset);
  const retained = await read();
  const [retainedScene, retainedPattern] = await Promise.all([
    sample(2),
    sample(1),
  ]);
  await page.evaluate(() => window.parameterProbe.failNext());
  await radius.fill("0.2");
  await status("parameter fixture failure");
  const failed = await read();
  assert.equal(failed.managed.commit, retained.managed.commit);
  assert.equal(failed.sphere, retained.sphere);
  assert.deepEqual(failed.passes, retained.passes);
  assert.deepEqual(failed.targets, retained.targets);
  assert.equal((await sample(2))[3], retainedScene[3]);
  assert.deepEqual(await sample(1), retainedPattern);
  assert.match(
    await page.locator("#cue-feedback-hint").textContent(),
    /Change a parameter to retry/,
  );
  await page.waitForTimeout(120);
  assert.equal((await read()).attempts.length, 2);
  await radius.fill("0.8");
  await status("Parameters match current output");
  assert.equal(await page.locator("#error:not([hidden])").count(), 0);
  assert.equal((await read()).attempts.length, 2);
  await radius.fill("1.3");
  await status("Parameters applied (2)");
  assert.equal((await read()).geometry.radius, 1.3);
  console.log(
    "failed replay retained committed scene, passes, targets and live pixel output; next value recovered",
  );

  await open(replayPreset);
  const admittedReplay = await gateReplay();
  await Promise.all([
    page.waitForEvent("dialog").then((dialog) => dialog.dismiss()),
    picker.selectOption("textured-box-jsx"),
  ]);
  assert.equal(await picker.inputValue(), replayPreset);
  await radius.fill("1.3");
  await radius.fill("1.4");
  await page.waitForTimeout(120);
  assert.equal((await read()).attempts.length, 2);
  await page.evaluate(() => window.releaseParameter());
  await status("Parameters applied (3)");
  const coalesced = await read();
  assert.equal(coalesced.attempts[admittedReplay].published, 2);
  assert.equal(coalesced.attempts[admittedReplay].aborted, undefined);
  assert.equal(coalesced.attempts.length, 3);
  assert.equal(coalesced.managed.commit, 3);
  assert.equal(coalesced.geometry.radius, 1.4);
  console.log(
    "declined switch preserved the in-flight replay; later edits produced one follow-up commit",
  );

  for (const barrier of [
    "clear",
    "reset",
    "switch",
    "history",
    "loss",
    "shutdown",
  ]) {
    for (const admitted of [false, true]) {
      await open(
        replayPreset,
        undefined,
        barrier === "loss" ? "webgl2" : undefined,
      );
      if (barrier === "history") {
        await picker.selectOption("noise-lines-jsx");
        await status("Scene committed (2)");
      }
      const parameter = barrier === "history" ? "param-scaleX" : "param-radius";
      const index = (await read()).attempts.length;
      await page.evaluate(() => window.parameterProbe.holdNext());
      if (admitted) {
        await page.locator("#" + parameter).press("Home");
        await page.waitForFunction(
          (index) => window.parameterProbe.inspect().attempts[index]?.prepared,
          index,
        );
      }
      if (!admitted) {
        // Leave the gate unarmed so a replacement preset's own cue can publish.
        await page.evaluate(() => window.releaseParameter());
      }
      await page.evaluate(
        ({ parameter, barrier, admitted }) => {
          if (!admitted) {
            const slider = document.getElementById(parameter);
            slider.value = slider.min;
            slider.dispatchEvent(new window.Event("input", { bubbles: true }));
          }
          if (barrier === "history") {
            window.history.back();
          } else if (barrier === "switch") {
            window.confirm = () => true;
            const picker = document.getElementById("example-select");
            picker.value = "textured-box-jsx";
            picker.dispatchEvent(new window.Event("change", { bubbles: true }));
          } else if (barrier === "loss") {
            window.parameterProbe.loseDevice();
          } else {
            window.confirm = () => true;
            if (barrier === "clear") document.querySelector("#scene-output").value = "o2";
            const button = {
              clear: "clear-scene-btn",
              reset: "reset-btn",
              shutdown: "shutdown-btn",
            }[barrier];
            document.getElementById(button).click();
          }
        },
        { parameter, barrier, admitted },
      );
      await status(
        {
          clear: "Scene cleared (2)",
          reset: "Scene committed (2)",
          switch: "Scene committed (2)",
          history: "Scene committed (3)",
          loss: /Device:/,
          shutdown: "Shut down",
        }[barrier],
      );
      if (admitted) await assertCanceled(index);
      await page.waitForTimeout(120);
      const after = await read();
      if (admitted) assert.equal(after.attempts[index].published, undefined);
      const replacement = Number(
        ["reset", "switch", "history"].includes(barrier),
      );
      // Clear uses host.clear's internal transaction, outside the host.run probe.
      assert.equal(
        after.attempts.length,
        index + Number(admitted) + replacement,
        JSON.stringify({ barrier, admitted, after }),
      );
      if (barrier === "shutdown" || barrier === "loss")
        assert.equal(after.loop, false);
      if (barrier === "clear" || barrier === "shutdown")
        assert.equal(after.sphere, undefined);
      if (barrier === "reset" || barrier === "history") {
        assert.equal(await radius.inputValue(), "0.8");
        assert.equal(after.managed.commit, barrier === "reset" ? 2 : 3);
      }
    }
  }
  console.log(
    "queued and admitted replays stopped for Clear, Reset, accepted switch, history, device loss and Shutdown",
  );

  await open("scene-texture-bridge-jsx");
  const bridge = await read();
  assert.equal(bridge.geometry.radius, 0.8);
  const oldPixel = await sample(2, 0.575);
  assert.ok(oldPixel[3] > 0.95);
  await page.getByRole("slider", { name: "Sphere Radius" }).press("Home");
  await status("Parameters applied (2)");
  const small = await read();
  assert.equal(small.geometry.radius, 0.2);
  assert.equal(small.view, "o2");
  assert.deepEqual(small.targets, bridge.targets);
  assert.equal(small.passes[1], 1);
  assert.equal(small.passes[2], 1);
  assert.equal((await sample(2, 0.575))[3], 0);
  console.log(
    "keyboard control rebuilt setup-time sphere geometry and changed a real pixel with both outputs retained",
  );

  await open("torus-pulse-jsx");
  await page.waitForFunction(
    () => window.parameterProbe.inspect().torus.rotation?.[1] > 0.24,
  );
  let beforeTorus = await read();
  for (const [label, nextRadius, property, publication] of [
    ["Ring Radius value", 1.1, "radius", 2],
    ["Tube Radius value", 0.4, "tube", 3],
  ]) {
    await page
      .getByRole("spinbutton", { name: label })
      .fill(String(nextRadius));
    await pending(label.replace(" value", ""));
    await waitForFrames();
    const waiting = await read();
    assert.equal(waiting.torus.id, beforeTorus.torus.id);
    assert.equal(waiting.torus.geometry[property], beforeTorus.torus.geometry[property]);
    assert.ok(waiting.torus.rotation[1] > beforeTorus.torus.rotation[1]);
    assert.equal(waiting.attempts.length, beforeTorus.attempts.length);
    await runBuffer();
    await status(`Scene committed (${publication})`);
    const after = await read();
    assert.equal(after.torus.geometry[property], nextRadius);
    assert.notEqual(after.torus.id, beforeTorus.torus.id);
    beforeTorus = after;
  }
  const manualTorus = (await editor.inputValue())
    .replace("params.ringRadius", "0.95")
    .replace('liveParam("spin", o0)', "() => 0");
  await editor.fill(manualTorus);
  await editor.press("Control+Shift+Enter");
  await status("Scene committed (4)");
  const manuallyReplaced = await read();
  assert.equal(manuallyReplaced.torus.geometry.radius, 0.95);
  assert.notEqual(manuallyReplaced.torus.id, beforeTorus.torus.id);
  assert.deepEqual(manuallyReplaced.torus.rotation, [0, 0, 0]);
  console.log(
    "Torus Pulse kept rotating with radius edits pending and applied each new geometry on Run",
  );

  await open("textured-box-jsx", { frequency: 11.04 });
  const frequency = page.getByRole("spinbutton", { name: "Frequency value" });
  const frequencySlider = page.getByRole("slider", {
    name: "Frequency",
    exact: true,
  });
  assert.equal(await frequency.inputValue(), "11.04");
  assert.equal(await frequencySlider.inputValue(), "11");
  assert.equal((await read()).attempts[0].params.frequency, 11.04);
  await frequency.fill("11.13");
  assert.equal(await frequency.inputValue(), "11.13");
  assert.equal(await frequencySlider.inputValue(), "11");
  await frequency.press("Tab");
  assert.equal(await frequency.inputValue(), "11.04");
  await page.waitForTimeout(120);
  assert.equal((await read()).attempts.length, 1);
  assert.equal(
    new URL(page.url()).searchParams.get("params"),
    '{"frequency":11.04}',
  );
  await frequency.fill("11.1");
  await pending("Frequency");
  await waitForFrames();
  assert.equal((await read()).attempts.length, 1);
  await runBuffer();
  await status("Scene committed (2)");
  assert.equal(await frequencySlider.inputValue(), "11.1");
  assert.equal((await read()).attempts[1].params.frequency, 11.1);
  for (const [id, label, param, value] of [
    ["line-loop-thread-jsx", "Segments value", "segments", 180],
    ["noise-lines-jsx", "Color Scale value", "colorScale", 400],
    ["dots-storm-jsx", "Color Scale value", "colorScale", 800],
  ]) {
    await open(id);
    assert.equal(
      await page.getByRole("spinbutton", { name: label }).inputValue(),
      String(value),
    );
    assert.equal((await read()).attempts[0].params[param], value);
  }
  console.log(
    "new numeric edits followed the slider step; saved precision and existing off-step defaults reached evaluated cues unchanged",
  );

  for (const id of ["orbit-cluster-jsx", "world-fog-lattice-jsx"]) {
    await open(id);
    await waitForFrames();
    const before = await read();
    assert.ok(before.groupRotation > 0);
    await spin.fill("0");
    await status("Parameters applied (live)");
    const frozen = await read();
    assert.equal(frozen.attempts.length, before.attempts.length);
    assert.ok(frozen.groupRotation >= before.groupRotation, id);
    await waitForFrames();
    assert.equal((await read()).groupRotation, frozen.groupRotation, id);
  }

  await open("repeat-plane-jsx", { mixAmt: 0 });
  const points = [0.41, 0.45, 0.5, 0.56, 0.62];
  const textureBefore = await Promise.all(points.map((x) => sample(0, x)));
  assert.ok(new Set(textureBefore.map((pixel) => pixel[0])).size > 2);
  await page.getByRole("spinbutton", { name: "Overlay Freq value" }).fill("8");
  await status("Parameters applied (2)");
  assert.deepEqual(
    await Promise.all(points.map((x) => sample(0, x))),
    textureBefore,
  );
  assert.deepEqual(errors, []);
  console.log(
    "animated group spin paused without replacing its graph, and Repeat Plane samples survived replay",
  );
  console.log(
    `Playground parameter smoke passed (${browser.browserType().name()} ${browser.version()})`,
  );
} finally {
  await browser.close();
}

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const pointsWavesId = "points-waves-jsx";
const frameMs = 1000 / 60;

function installRehearsalProbe() {
  window.observeTriodePlayground = (
    runtime,
    host,
    _animationLoop,
    { DataUtils },
  ) => {
    const { o, renderer } = runtime;
    const ids = new WeakMap();
    let nextId = 0;
    const id = (object) => {
      if (!ids.has(object)) ids.set(object, ++nextId);
      return ids.get(object);
    };
    const cameraState = (camera) => ({
      id: camera.uuid,
      position: camera.position.toArray(),
      orientation: camera.quaternion.toArray(),
    });
    const spriteIn = (scene) => scene.getObjectByProperty("isSprite", true);
    const waveUniform = (sprite) => {
      const uniforms = new Set();
      sprite.material.positionNode.traverse((node) => {
        if (node.isUniformNode && typeof node.value === "number")
          uniforms.add(node);
      });
      if (uniforms.size !== 1)
        throw new Error("Expected one numeric wave uniform");
      return uniforms.values().next().value;
    };
    const waveState = (pass, sprite) => {
      const uniform = waveUniform(sprite);
      return {
        pass: id(pass),
        material: id(sprite.material),
        uniform: id(uniform),
        phase: uniform.value,
        camera: cameraState(pass.camera),
        count: sprite.count,
        gpuSizing:
          Boolean(sprite.material.sizeNode) &&
          !sprite.material.sizeAttenuation,
        time: runtime.synth.time,
      };
    };

    let watched;
    let pending;
    const device = renderer.backend.device;
    if (device) {
      // Gate only the outer scope after a real candidate draw. Three can open
      // and pop nested scopes while constructing the pipeline.
      const render = renderer.render.bind(renderer);
      const popErrorScope = device.popErrorScope.bind(device);
      let drawn;
      renderer.render = (scene, camera) => {
        const result = render(scene, camera);
        if (!watched) return result;
        const sprite = spriteIn(scene);
        if (sprite && sprite.material !== watched.material) {
          drawn = {
            phase: waveUniform(sprite).value,
            camera: cameraState(camera),
          };
        }
        return result;
      };
      device.popErrorScope = () => {
        const validation = popErrorScope();
        if (!drawn) return validation;
        const sample = drawn;
        drawn = null;
        const attempt = ++watched.attempt;
        if (attempt === 1) return validation; // Initial shader/frame validation.
        return new Promise((resolve) => {
          pending = {
            sample: { ...sample, attempt },
            release: async (message) => {
              const error = await validation;
              resolve(
                error ??
                  (message ? new window.GPUValidationError(message) : null),
              );
            },
          };
        });
      };
    }

    const tick = runtime.tick.bind(runtime);
    let preparingDelta = 0;
    let sharedSwitch;
    runtime.tick = () => {
      if (sharedSwitch?.paused || (pending && watched)) return;
      if (
        document.getElementById("status").textContent.startsWith("Preparing")
      ) {
        tick(preparingDelta);
      }
    };
    const pixels = (output) => {
      const target = o[output].history.read;
      return renderer.readRenderTargetPixelsAsync(
        target,
        0,
        0,
        target.width,
        target.height,
      );
    };
    const mask = (source, threshold) => {
      const limit = DataUtils.toHalfFloat(threshold);
      const result = new Uint8Array(source.length / 4);
      for (let i = 0; i < result.length; i++) {
        const n = i * 4;
        result[i] = Math.max(source[n], source[n + 1], source[n + 2]) >= limit;
      }
      return result;
    };
    let captured;
    let earlierTrail;
    let trailClears = 0;
    const clearTrail = o[2].clearNow.bind(o[2]);
    o[2].clearNow = () => {
      trailClears++;
      clearTrail();
    };
    window.liveCueProbe = {
      renderer: () => ({
        actual: runtime.rendering,
        requested: new URL(window.location.href).searchParams.get("backend"),
      }),
      tick(frames, duration) {
        for (let i = 0; i < frames; i++) tick(duration);
      },
      setPreparingDelta(duration) {
        preparingDelta = duration;
      },
      watchSharedSwitch() {
        const race = { paused: true, mounted: [], published: [] };
        sharedSwitch = race;
        const run = host.run.bind(host);
        host.run = (lease, evaluate, settings) => {
          const preset = settings.preset.id;
          return run(
            lease,
            (scope) => {
              const render = scope.renderScene;
              scope.renderScene = (tree, output, options) => {
                const { createElement, Fragment, useLayoutEffect } =
                  scope.React;
                function Mounted() {
                  useLayoutEffect(() => {
                    race.mounted.push(`${preset}:${output.label}`);
                  }, []);
                  return null;
                }
                const measured = createElement(
                  Fragment,
                  null,
                  tree,
                  createElement(Mounted),
                );
                return render(measured, output, options);
              };
              return evaluate(scope);
            },
            settings,
          ).then((commit) => {
            race.published.push({
              preset,
              commit,
              display: runtime.output.label,
              wavePasses: o[0].passes.length,
            });
            return commit;
          });
        };
      },
      sharedSwitch: () => sharedSwitch,
      resumeSharedSwitch() {
        sharedSwitch.paused = false;
      },
      wave() {
        const [pass] = o[0].passes;
        return waveState(pass, spriteIn(pass.scene));
      },
      waves() {
        const [pass] = o[0].passes;
        const instances = {};
        pass.scene.traverse(object => {
          if (object.isSprite) instances[object.name] = waveState(pass, object);
        });
        return instances;
      },
      outputPasses: slot => o[slot].passes.map(id),
      outputProducer: (label, source) => host.outputProducer(label, source),
      availableOutputs: () => host.availableOutputs(),
      resizeStage() {
        const { width, height } = runtime;
        host.resize(width + 8, height + 6);
        return [runtime.width, runtime.height];
      },
      resizeStageRoundTrip() {
        const { width, height } = runtime;
        host.resize(width + 8, height + 6);
        const larger = [runtime.width, runtime.height];
        host.resize(width, height);
        return { before: [width, height], larger, after: [runtime.width, runtime.height] };
      },
      startWaitingForWave() {
        watched = {
          material: spriteIn(o[0].passes[0].scene).material,
          attempt: 0,
        };
      },
      stopWaitingForWave() {
        watched = null;
      },
      pendingWave: () => pending?.sample,
      async releaseWave(message) {
        const { release } = pending;
        pending = null;
        await release(message);
      },
      graph: () => ({
        display: runtime.output.label,
        passes: o.slice(0, 3).map((output) => output.passes.map(id)),
        history: o
          .slice(0, 3)
          .map(({ history }) =>
            [id(history.read), id(history.write)].sort((a, b) => a - b),
          ),
        trailClears,
      }),
      box: () => {
        const [pass] = o[0].passes;
        const box = pass.scene.getObjectByName("box");
        return {
          pass: id(pass),
          mesh: box.uuid,
          rotation: box.rotation.y,
          frequency: host.inspect(o[0]).liveParams.frequency,
        };
      },
      async capture() {
        captured = await pixels(0);
      },
      async pixelsChanged() {
        const current = await pixels(0);
        if (current.length !== captured.length)
          throw new Error("The pixel probe changed size");
        let changed = 0;
        for (let i = 0; i < current.length; i += 4) {
          for (let channel = 0; channel < 3; channel++) {
            const index = i + channel;
            const before = DataUtils.fromHalfFloat(captured[index]);
            const after = DataUtils.fromHalfFloat(current[index]);
            if (Math.abs(before - after) > 0.05) {
              changed++;
              break;
            }
          }
        }
        return changed;
      },
      async captureEarlierTrail() {
        earlierTrail = mask(await pixels(2), 0.05);
      },
      async excludeCurrentPath() {
        const path = mask(await pixels(0), 0.005);
        for (let i = 0; i < path.length; i++) if (path[i]) earlierTrail[i] = 0;
      },
      async inspectEarlierTrail() {
        const trail = mask(await pixels(2), 0.02);
        let earlier = 0;
        let retained = 0;
        for (let i = 0; i < trail.length; i++) {
          if (!earlierTrail[i]) continue;
          earlier++;
          retained += trail[i];
        }
        return { earlier, retained };
      },
    };
  };
}

function checkPhase(actual, expected, message) {
  assert.ok(
    Math.abs(actual - expected) < 1e-6,
    `${message}: expected ${expected}, got ${actual}`,
  );
}

function editWave(source, from, to) {
  assert.ok(source.includes(from), `Missing Waves source: ${from}`);
  return source.replace(from, to);
}

const waveCue = "renderScene(";
const stockWave = '<Waves name="Waves" />';
const waveAt = x => `<Waves name="Waves" position={[${x}, 0, 0]} />`;
const badWaveShader = (source, message) => editWave(source, "</>, o0,", `
  <mesh>
    <planeGeometry />
    <meshBasicNodeMaterial colorNode={TSL.Fn(() => { throw new Error("${message}"); })()} />
  </mesh>
</>, o0,`);

function logRehearsal(rehearsal, renderer, results) {
  console.log(JSON.stringify({ rehearsal, ...renderer, ...results }));
}

function waveValidation({ page, probe }) {
  return {
    arm: () => probe("startWaitingForWave"),
    disarm: () => probe("stopWaitingForWave"),
    release: (message) => probe("releaseWave", message),
    async pending(attempt) {
      await page.waitForFunction(
        (count) => window.liveCueProbe.pendingWave()?.attempt === count,
        attempt,
      );
      return probe("pendingWave");
    },
  };
}

async function checkReservedWaveFrame(
  context,
  validation,
  start,
  retainsPhase,
) {
  const { probe, tick, waitForCommit } = context;
  const { arm, disarm, release, pending } = validation;
  const before = await probe("wave");
  await arm();
  await start();
  const first = await pending(2);
  checkPhase(
    first.phase,
    retainsPhase ? before.phase : 0,
    "First staged phase",
  );
  await tick(3);
  const advanced = await probe("wave");
  assert.equal(advanced.pass, before.pass);
  assert.notDeepEqual(
    advanced.camera,
    before.camera,
    "The retained viewpoint keeps moving",
  );
  checkPhase(
    advanced.phase,
    before.phase + 0.3,
    "Playback during unreserved validation",
  );

  await release();
  const reserved = await pending(3);
  checkPhase(
    reserved.phase,
    retainsPhase ? advanced.phase : 0,
    "Reserved scratch phase",
  );
  assert.deepEqual(reserved.camera, advanced.camera);
  await tick(3);
  const held = await probe("wave");
  assert.equal(held.pass, advanced.pass);
  assert.deepEqual(
    held.camera,
    advanced.camera,
    "Reserve holds the scratch viewpoint",
  );
  checkPhase(held.phase, advanced.phase, "Reserve holds the published wave");

  await release();
  await waitForCommit("Preparing cue");
  await disarm();
  const published = await probe("wave");
  assert.notEqual(published.pass, before.pass);
  assert.deepEqual(
    published.camera,
    reserved.camera,
    "Published viewpoint matches scratch",
  );
  checkPhase(
    published.phase,
    reserved.phase,
    "Published phase matches scratch",
  );
  await tick(3);
  const continued = await probe("wave");
  assert.notDeepEqual(
    continued.camera,
    published.camera,
    "View resumes after release",
  );
  checkPhase(
    continued.phase,
    published.phase + 0.6,
    "Playback catches up after release",
  );

  return { first, advanced, reserved, published, continued };
}

async function checkDelayedWaveValidation(context, validation, source) {
  const { page, probe, tick, playCue, waitForError, slider } = context;
  const { arm, disarm, release, pending } = validation;
  const draft = editWave(source, waveAt(0.7), waveAt(1.05));
  const latest = editWave(source, waveAt(0.7), waveAt(1.4));
  const { first, advanced, reserved, published, continued } =
    await checkReservedWaveFrame(
      context,
      validation,
      () => playCue(source, waveCue, { pending: true }),
      true,
    );

  await arm();
  await playCue(draft, waveCue, { pending: true });
  await pending(2);
  await tick(3);
  const beforeFailure = await probe("wave");
  const error = "Reject staged Points Waves shader";
  await release(error);
  await waitForError(error);
  await disarm();
  assert.deepEqual(
    await probe("wave"),
    beforeFailure,
    "Staged rejection retains the published wave and camera",
  );
  await tick(3);
  checkPhase(
    (await probe("wave")).phase,
    beforeFailure.phase + 0.3,
    "Playback after staged rejection",
  );

  await arm();
  await playCue(draft, waveCue, { pending: true });
  await pending(2);
  // Admit the later editor cue while the earlier GPU validation is unresolved.
  await disarm();
  await playCue(latest, waveCue);
  const newest = await probe("wave");
  assert.notEqual(newest.pass, published.pass, "The later cue publishes");
  await release();
  await tick(1, 0);
  assert.deepEqual(
    await probe("wave"),
    newest,
    "The superseded cue cannot publish after GPU validation resolves",
  );

  const sideRow = page.locator('[data-component="Waves"] [data-control="side"]');
  await slider("Grid side").fill("45");
  await arm();
  await playCue(draft, waveCue, { pending: true });
  await pending(2);
  const resizedStage = await probe("resizeStage");
  await tick(1, 0);
  await waitForError("Stage resized during cue publication");
  await disarm();
  await release();
  assert.deepEqual(await probe("wave"), newest, "Viewport resize cannot publish the discarded geometry or phase");
  assert.equal(await sideRow.getAttribute("data-parameter-state"), "pending");
  await tick(3);
  const retainedAfterResize = await probe("wave");
  checkPhase(retainedAfterResize.phase, newest.phase + 0.3, "Playback resumes after resize invalidation");
  await playCue(latest, waveCue);
  const resizedRetry = await probe("wave");
  assert.equal(resizedRetry.count, 2025);
  checkPhase(resizedRetry.phase, 0, "A new same-size validation can publish the pending side");
  assert.equal(await sideRow.getAttribute("data-parameter-state"), "applied");

  await slider("Grid side").fill("43");
  await arm();
  await playCue(draft, waveCue, { pending: true });
  await pending(2);
  const roundTrip = await probe("resizeStageRoundTrip");
  assert.notDeepEqual(roundTrip.larger, roundTrip.before);
  assert.deepEqual(roundTrip.after, roundTrip.before);
  await tick(1, 0);
  await waitForError("Stage resized during cue publication");
  await disarm();
  await release();
  assert.deepEqual(await probe("wave"), resizedRetry, "A viewport round trip keeps the installed pass, phase and camera");
  assert.equal(await sideRow.getAttribute("data-parameter-state"), "pending");
  await tick(3);
  const retainedAfterRoundTrip = await probe("wave");
  checkPhase(retainedAfterRoundTrip.phase, resizedRetry.phase + 0.3, "Playback resumes after a round-trip resize");
  await playCue(latest, waveCue);
  const roundTripRetry = await probe("wave");
  assert.equal(roundTripRetry.count, 1849);
  checkPhase(roundTripRetry.phase, 0, "Only a fresh frame publishes after a round-trip resize");
  assert.equal(await sideRow.getAttribute("data-parameter-state"), "applied");

  return {
    first: first.phase,
    retained: advanced.phase,
    reserved: reserved.phase,
    published: published.phase,
    resumed: continued.phase,
    rejected: beforeFailure.phase,
    superseded: newest.phase,
    viewportResize: { size: resizedStage, retainedPhase: retainedAfterResize.phase, retryCount: resizedRetry.count },
    viewportRoundTrip: { ...roundTrip, retainedPhase: retainedAfterRoundTrip.phase, retryCount: roundTripRetry.count },
  };
}

async function loadWaveShare({ page, url }, source) {
  const share = url(pointsWavesId);
  share.searchParams.set("code", source);
  await page.goto(share.href);
  await page
    .getByText("Shared sketch loaded. Run to apply it.", { exact: true })
    .waitFor();
}

async function checkFirstSharedWaveSwitch(context, source) {
  const { page, probe, tick, playCue, waitForCommit } = context;
  const bridge = "scene-texture-bridge-jsx";
  const mounted = (key) =>
    page.waitForFunction(
      (scene) => window.liveCueProbe.sharedSwitch().mounted.includes(scene),
      key,
    );
  await loadWaveShare(context, source);
  await probe("watchSharedSwitch");
  await playCue(source, waveCue, { pending: true });
  await mounted(`${pointsWavesId}:o0`);
  // Give the wave the first validation step while leaving publication paused.
  await tick(1, 0);
  await page.locator("#example-select").selectOption(bridge);
  await mounted(`${bridge}:o2`);
  const before = await probe("sharedSwitch");
  assert.deepEqual(
    before.published,
    [],
    "Both candidates mount before publication",
  );
  assert.deepEqual(
    (await probe("graph")).passes[0],
    [],
    "The fresh shared output is empty",
  );
  await probe("resumeSharedSwitch");
  await waitForCommit("Preparing cue");
  const { published } = await probe("sharedSwitch");
  assert.deepEqual(
    published,
    [
      {
        preset: pointsWavesId,
        commit: { id: 1, outputs: ["o0"] },
        display: "o0",
        wavePasses: 1,
      },
      {
        preset: bridge,
        commit: { id: 2, outputs: ["o1", "o2", "o0"] },
        display: "o2",
        wavePasses: 0,
      },
    ],
    "The disjoint preset must retire the first published shared wave",
  );
  return published;
}

async function checkSavedWaveControls({ page, url, probe, tick, playCue, slider,
  editor, waitForCommit, checkRenderer }) {
  const saved = url(pointsWavesId);
  const stockKey = name => "component:o0:waves:Waves:" + name;
  saved.searchParams.set("params", JSON.stringify({ speed: 0.35, side: 64, cameraHeight: 3.2 }));
  await page.goto(saved.href);
  await waitForCommit("");
  assert.equal(await slider("Wave speed").inputValue(), "0.35");
  assert.equal(await slider("Grid side").inputValue(), "64");
  assert.equal(await slider("View height").inputValue(), "3.2");
  assert.equal(await page.locator("#param-speed").count(), 0, "Stock controls use named component keys");
  assert.equal((await probe("wave")).count, 4096);
  await page.getByRole("button", { name: "Copy Link" }).click();
  assert.deepEqual(JSON.parse(new URL(page.url()).searchParams.get("params")), {
    cameraHeight: 3.2, [stockKey("speed")]: 0.35, [stockKey("side")]: 64,
  });

  saved.searchParams.set("params", JSON.stringify({
    speed: 0.35, side: 64, cameraHeight: 3.2,
    [stockKey("speed")]: 0.5, [stockKey("side")]: 42,
  }));
  await page.goto(saved.href);
  await waitForCommit("");
  assert.equal(await slider("Wave speed").inputValue(), "0.5");
  assert.equal(await slider("Grid side").inputValue(), "42");
  assert.equal((await probe("wave")).count, 1764);
  await tick(3);
  checkPhase((await probe("wave")).phase, 0.15, "Explicit component speed beats the old saved value");

  const { baseRevision, draft } = JSON.parse(await readFile(new URL(
    "./fixtures/points-waves-pre-component-draft.json", import.meta.url), "utf8"));
  const commented = `/*\n${draft.code}\n*/\n${await editor.inputValue()}`;
  saved.searchParams.set("code", commented);
  await page.goto(saved.href);
  await page.getByText("Shared sketch loaded. Run to apply it.", { exact: true }).waitFor();
  assert.equal(await page.locator("#param-speed").count(), 0, "A comment cannot select legacy controls");
  await playCue(commented);
  checkRenderer((await probe("renderer")).actual);
  assert.equal(await slider("Wave speed").inputValue(), "0.5");
  assert.equal(await slider("Grid side").inputValue(), "42");
  assert.equal((await probe("wave")).count, 1764, "A comment cannot discard the saved component side");
  await tick(3);
  checkPhase((await probe("wave")).phase, 0.15, "A comment cannot discard the saved component speed");
  const original = url(pointsWavesId);
  await page.goto(original.href);
  await waitForCommit("");
  await page.evaluate(({ draft, backend }) => {
    const saved = new URL(draft.savedPath, window.location.origin);
    const entry = new URL(draft.entry, window.location.origin);
    for (const address of [saved, entry]) {
      if (backend) address.searchParams.set("backend", backend);
      else address.searchParams.delete("backend");
    }
    window.history.replaceState(draft.historyState, "", entry);
    window.sessionStorage.setItem(draft.storageKey, saved.href);
  }, { draft, backend: original.searchParams.get("backend") });
  await page.reload();
  await page.getByText("Shared sketch loaded. Run to apply it.", { exact: true }).waitFor();
  assert.equal(await editor.inputValue(), draft.code);
  assert.equal(await slider("Wave speed").inputValue(), "0.35");
  assert.equal(await slider("Grid side").inputValue(), "64");
  assert.equal(await page.getByRole("slider", { name: "View height" }).inputValue(), "3.2");
  await slider("Wave speed").fill("0.4");
  await slider("Grid side").fill("60");
  await editor.evaluate((input, displayCue) => {
    const start = input.value.lastIndexOf(displayCue);
    input.setSelectionRange(start, start + displayCue.length);
  }, "render(o0);");
  await editor.press("Control+Enter");
  await waitForCommit("Shared sketch loaded. Run to apply it.");
  assert.equal(await slider("Wave speed").inputValue(), "0.4");
  assert.equal(await slider("Grid side").inputValue(), "60");
  await page.getByRole("button", { name: "Copy Link" }).click();
  const legacySaved = JSON.parse(new URL(page.url()).searchParams.get("params"));
  assert.equal(legacySaved.speed, 0.4);
  assert.equal(legacySaved.side, 60);
  assert.equal(legacySaved[stockKey("speed")], undefined);
  assert.equal(legacySaved[stockKey("side")], undefined);
  await page.reload();
  await page.getByText("Shared sketch loaded. Run to apply it.", { exact: true }).waitFor();
  assert.equal(await editor.inputValue(), draft.code);
  assert.equal(await slider("Wave speed").inputValue(), "0.4");
  assert.equal(await slider("Grid side").inputValue(), "60");
  assert.equal(await slider("View height").inputValue(), "3.2");
  await playCue(draft.code);
  checkRenderer((await probe("renderer")).actual);
  assert.equal(await slider("Wave speed").inputValue(), "0.4");
  assert.equal(await slider("Grid side").inputValue(), "60");
  const restored = await probe("wave");
  assert.equal(restored.count, 3600);
  assert.ok(restored.gpuSizing);
  await tick(3);
  const advanced = await probe("wave");
  checkPhase(advanced.phase, restored.phase + 0.12, "Reloaded pre-Run legacy edits still drive liveParam");
  assert.notDeepEqual(advanced.camera, restored.camera);
  const mixed = url(pointsWavesId);
  const otherKey = "component:o1:waves:Other:speed";
  const siblingKey = "component:o0:waves:Other:speed";
  mixed.searchParams.set("code", draft.code);
  mixed.searchParams.set("params", JSON.stringify({
    speed: 0.35, side: 64, cameraHeight: 3.2,
    [stockKey("speed")]: 0.5, [stockKey("side")]: 42, [otherKey]: 0.75, [siblingKey]: 0.8,
  }));
  await page.goto(mixed.href);
  await page.getByText("Shared sketch loaded. Run to apply it.", { exact: true }).waitFor();
  assert.equal(await slider("Wave speed").inputValue(), "0.5");
  assert.equal(await slider("Grid side").inputValue(), "42");
  await slider("Wave speed").fill("0.4");
  await slider("Grid side").fill("60");
  await page.getByRole("button", { name: "Copy Link" }).click();
  const mixedSaved = JSON.parse(new URL(page.url()).searchParams.get("params"));
  assert.equal(mixedSaved[stockKey("speed")], 0.4);
  assert.equal(mixedSaved[stockKey("side")], 60);
  assert.equal(mixedSaved[otherKey], 0.75);
  await page.reload();
  await page.getByText("Shared sketch loaded. Run to apply it.", { exact: true }).waitFor();
  assert.equal(await slider("Wave speed").inputValue(), "0.4");
  assert.equal(await slider("Grid side").inputValue(), "60");
  await playCue(draft.code);
  checkRenderer((await probe("renderer")).actual);
  const mixedRestored = await probe("wave");
  assert.equal(mixedRestored.count, 3600);
  await tick(3);
  checkPhase((await probe("wave")).phase, mixedRestored.phase + 0.12, "Edits to legacy aliases supersede existing component values");
  await page.getByRole("button", { name: "Copy Link" }).click();
  const afterLegacyRun = JSON.parse(new URL(page.url()).searchParams.get("params"));
  for (const key of [stockKey("speed"), stockKey("side"), siblingKey, otherKey]) {
    assert.equal(afterLegacyRun[key], mixedSaved[key], "A legacy cue must not consume unbound component values");
  }
  return { stockLegacyCount: 4096, explicitComponentCount: 1764, commentedComponentCount: 1764, restored: baseRevision,
    restoredBeforeRun: { speed: 0.35, side: 64, cameraHeight: 3.2 },
    preRunEditAfterReload: { speed: 0.4, side: 60 },
    restoredCount: restored.count, restoredPhase: advanced.phase, restoredCamera: advanced.camera.position,
    mixedDraftAfterReload: { speed: mixedSaved[stockKey("speed")], side: mixedSaved[stockKey("side")],
      count: mixedRestored.count, unrelatedSpeed: mixedSaved[otherKey], siblingSpeedAfterRun: afterLegacyRun[siblingKey] } };
}

async function checkTwoWaves({ page, url, probe, playCue, tick, pick, waitForCommit, checkRenderer }) {
  const start = url(pointsWavesId);
  await page.goto(start.href);
  await waitForCommit("");
  await playCue("solid(0.25, 0.5, 0.75).out(o3);");
  const unrelated = await probe("outputPasses", 3);
  assert.equal(unrelated.length, 1);
  const source = `renderScene(<>
  <Waves name="Alpha" position={[-8, 0, 0]} />
  <Waves name="Beta" position={[8, 0, 0]} />
  <PointerFollow height={liveParam("cameraHeight", o0)} />
</>, o0, { cameraPosition: [0, 0, 10], fov: 75, near: 0.01, far: 100, clearAlpha: 1 });

render(o0);`;
  const field = (name, control) => page.locator(`[data-component="${name}"] [data-control="${control}"]`);
  const control = (name, key) => field(name, key).getByRole("spinbutton");
  await playCue(source);
  checkRenderer((await probe("renderer")).actual);
  const initial = await probe("waves");
  assert.deepEqual(Object.keys(initial).sort(), ["Alpha", "Beta"]);
  assert.equal(initial.Alpha.count, 2500);
  assert.equal(initial.Beta.count, 2500);
  assert.notEqual(initial.Alpha.uniform, initial.Beta.uniform);
  assert.equal(await field("Alpha", "speed").getAttribute("data-parameter-state"), "live");
  await tick(3);
  const normal = await probe("waves");
  checkPhase(normal.Alpha.phase, 0.3, "Alpha default rate");
  checkPhase(normal.Beta.phase, 0.3, "Beta default rate");
  await control("Alpha", "speed").fill("2");
  await tick(3);
  const faster = await probe("waves");
  checkPhase(faster.Alpha.phase, 0.9, "Alpha faster without restarting");
  checkPhase(faster.Beta.phase, 0.6, "Beta rate unaffected");
  assert.equal(faster.Alpha.pass, normal.Alpha.pass);
  assert.equal(faster.Beta.uniform, normal.Beta.uniform);
  await control("Alpha", "speed").fill("0");
  await control("Beta", "speed").fill("0");
  const edited = editWave(source, "[-8, 0, 0]", "[-6, 0, 0]");
  await playCue(edited, waveCue);
  const replaced = await probe("waves");
  for (const name of ["Alpha", "Beta"]) {
    checkPhase(replaced[name].phase, faster[name].phase, name + " retains a frozen phase on a source edit");
    assert.notEqual(replaced[name].uniform, faster[name].uniform);
    assert.equal(replaced[name].count, faster[name].count);
    assert.deepEqual(replaced[name].camera, faster[name].camera);
  }
  await control("Alpha", "side").fill("40");
  assert.equal(await field("Alpha", "side").getAttribute("data-parameter-state"), "pending");
  assert.equal((await probe("waves")).Alpha.count, 2500);
  await playCue(edited, waveCue);
  const resized = await probe("waves");
  assert.equal(resized.Alpha.count, 1600);
  checkPhase(resized.Alpha.phase, 0, "Only Alpha resets on its side change");
  assert.equal(resized.Beta.count, 2500);
  checkPhase(resized.Beta.phase, faster.Beta.phase, "Beta keeps its phase on Alpha's side change");
  assert.equal(await field("Alpha", "side").getAttribute("data-parameter-state"), "applied");

  await control("Beta", "side").fill("30");
  const duplicate = editWave(edited, 'name="Beta"', 'name="Alpha"');
  await playCue(duplicate, waveCue, { error: 'Duplicate component instance "Alpha" on o0' });
  assert.deepEqual(await probe("waves"), resized);
  assert.equal(await field("Beta", "side").getAttribute("data-parameter-state"), "pending");
  assert.equal(await control("Alpha", "side").inputValue(), "40");
  assert.equal((await probe("graph")).display, "o0");
  assert.deepEqual(await probe("outputPasses", 3), unrelated);

  const delayed = editWave(edited, waveCue, `await new Promise(resolve => { window.releaseOldWaves = resolve; });
window.oldWavesResumed = true;
${waveCue}`);
  await playCue(delayed, undefined, { pending: true });
  await page.waitForFunction(() => typeof window.releaseOldWaves === "function");
  const latest = editWave(edited, "[8, 0, 0]", "[7, 0, 0]");
  await playCue(latest);
  const published = await probe("waves");
  assert.equal(published.Alpha.count, 1600);
  assert.equal(published.Beta.count, 900);
  checkPhase(published.Alpha.phase, resized.Alpha.phase, "Alpha unchanged on Beta's side change");
  checkPhase(published.Beta.phase, 0, "Beta side change resets only Beta");
  await page.evaluate(() => window.releaseOldWaves());
  await page.waitForFunction(() => window.oldWavesResumed === true);
  await tick(2, 0);
  assert.deepEqual(await probe("waves"), published);
  assert.equal(await field("Beta", "side").getAttribute("data-parameter-state"), "applied");

  await pick("render-to-texture-jsx");
  assert.equal((await probe("graph")).display, "o2");
  assert.deepEqual(await probe("outputPasses", 0), []);
  assert.deepEqual(await probe("outputPasses", 3), unrelated);
  assert.equal(await page.locator("[data-component=Alpha], [data-component=Beta]").count(), 0);
  return { normal, faster, replaced, resized, published, unrelated, displayAfterSwitch: "o2" };
}

async function checkPointsWaves(context) {
  const {
    page,
    probe,
    tick,
    playCue,
    pick,
    renderer,
    editor,
    url,
    waitForCommit,
    slider,
  } = context;
  const speed = slider("Wave speed");
  const height = slider("View height");
  const side = slider("Grid side");
  const stockCode = await editor.inputValue();
  const pauseEdit = editWave(stockCode, stockWave, waveAt(0.35));
  const firstSharedSwitch = await checkFirstSharedWaveSwitch(
    context,
    pauseEdit,
  );
  await page.goto(url(pointsWavesId).href);
  await waitForCommit("");
  const stock = await probe("wave");
  assert.equal(stock.count, 2500);
  assert.ok(stock.gpuSizing, "Points keep GPU sizing");

  await tick(36);
  const phaseAtPause = (await probe("wave")).phase;
  checkPhase(
    phaseAtPause,
    3.6,
    "Default Wave speed integrates at 6 units/second",
  );
  await speed.fill("0");
  await height.fill("4");
  await tick(12);
  const paused = await probe("wave");
  checkPhase(paused.phase, phaseAtPause, "Zero Wave speed holds phase");
  assert.notDeepEqual(paused.camera.position, stock.camera.position);
  await probe("capture");

  await playCue(pauseEdit, waveCue);
  const pausedEdit = await probe("wave");
  checkPhase(
    pausedEdit.phase,
    paused.phase,
    "A paused source edit retains its accumulated phase",
  );
  assert.notEqual(
    pausedEdit.uniform,
    paused.uniform,
    "The replacement owns its own phase uniform",
  );
  assert.deepEqual(
    pausedEdit.camera,
    paused.camera,
    "Paused edit retains the live viewpoint",
  );
  const changedPixels = await probe("pixelsChanged");
  assert.ok(
    changedPixels > 100,
    `Edited paused wave changed only ${changedPixels} pixels`,
  );

  await speed.fill("1");
  await tick(3);
  const resumed = await probe("wave");
  checkPhase(
    resumed.phase,
    paused.phase + 0.3,
    "Resume from retained phase at the same rate",
  );
  const playEdit = editWave(pauseEdit, waveAt(0.35), waveAt(0.7));
  const validation =
    renderer.actual.backend === "webgpu" ? waveValidation(context) : undefined;
  let asyncStage;
  let playing;
  if (validation) {
    asyncStage = await checkDelayedWaveValidation(
      context,
      validation,
      playEdit,
    );
    playing = await probe("wave");
  } else {
    await probe("setPreparingDelta", frameMs);
    await playCue(playEdit, waveCue);
    await probe("setPreparingDelta", 0);
    playing = await probe("wave");
    assert.ok(
      playing.time > resumed.time,
      "Wave advances while the edit prepares",
    );
    assert.equal(playing.camera.id, resumed.camera.id);
    checkPhase(
      playing.phase,
      resumed.phase + (playing.time - resumed.time) * 6,
      "Playing edit retains phase",
    );

    const message = "Rejected Points Waves position shader";
    await playCue(badWaveShader(playEdit, message), waveCue, { error: message });
    assert.deepEqual(
      await probe("wave"),
      playing,
      "Rejected draw retains the published wave and camera",
    );
    await tick(2);
    checkPhase(
      (await probe("wave")).phase,
      playing.phase + 0.2,
      "Playback after rejection",
    );
  }
  assert.notEqual(
    playing.material,
    resumed.material,
    "A playing edit publishes a new wave material",
  );

  await speed.fill("0");
  await height.fill("8");
  await tick(8);
  const view = await probe("wave");
  assert.notDeepEqual(
    view.camera.position,
    playing.camera.position,
    "View height still controls the camera",
  );
  await side.fill("40");
  let gridStage;
  let resized;
  if (validation) {
    await speed.fill("1");
    gridStage = await checkReservedWaveFrame(
      context,
      validation,
      () => playCue(playEdit, waveCue, { pending: true }),
      false,
    );
    resized = gridStage.published;
    await speed.fill("0");
  } else {
    await playCue(playEdit, waveCue);
    resized = await probe("wave");
    assert.deepEqual(
      resized.camera,
      view.camera,
      "Grid change retains the current view",
    );
  }
  assert.equal(resized.count, 1600);
  checkPhase(resized.phase, 0, "A different grid side starts at zero phase");
  const gridView = (await probe("wave")).camera;
  await playCue(pauseEdit);
  assert.deepEqual(
    (await probe("wave")).camera,
    gridView,
    "Full edit after a partial grid change retains the view",
  );

  await pick("render-to-texture-jsx");
  const disjoint = await probe("graph");
  assert.equal(disjoint.display, "o2");
  assert.deepEqual(
    disjoint.passes[0],
    [],
    "Disjoint preset retires the old wave",
  );
  await pick(pointsWavesId);
  const reactivated = await probe("wave");
  assert.equal(reactivated.count, 2500);
  checkPhase(
    reactivated.phase,
    0,
    "New preset activation starts at zero phase",
  );
  await height.fill("4");
  await tick(8);
  const resetSketch = () =>
    page.getByRole("button", { name: "Reset sketch" }).click();
  let resetStage;
  let reset;
  if (validation) {
    resetStage = await checkReservedWaveFrame(
      context,
      validation,
      resetSketch,
      false,
    );
    reset = resetStage.published;
  } else {
    const beforeReset = await probe("wave");
    await resetSketch();
    await waitForCommit("Parameters applied (live)");
    reset = await probe("wave");
    assert.deepEqual(
      reset.camera,
      beforeReset.camera,
      "Reset preserves the existing view policy",
    );
  }
  checkPhase(reset.phase, 0, "Resetting the same preset starts a new wave");

  await loadWaveShare(context, pauseEdit);
  await playCue(pauseEdit, waveCue);
  await height.fill("4");
  await tick(12);
  const shared = await probe("wave");
  assert.notDeepEqual(shared.camera.position, stock.camera.position);
  await playCue(playEdit);
  const sharedEdit = await probe("wave");
  checkPhase(
    sharedEdit.phase,
    shared.phase,
    "Edited share preserves phase after first partial publish",
  );
  assert.deepEqual(
    sharedEdit.camera,
    shared.camera,
    "First partial publish establishes camera ownership",
  );
  const saved = await checkSavedWaveControls(context);
  const twoInstances = await checkTwoWaves(context);

  logRehearsal("Points Waves", renderer, {
    paused: paused.phase,
    pausedEdit: pausedEdit.phase,
    resumed: resumed.phase,
    playingEdit: playing.phase,
    changedPixels,
    asyncStage,
    firstSharedSwitch,
    asyncResets: validation && {
      gridResumes: gridStage.continued.phase,
      resetResumes: resetStage.continued.phase,
    },
    resized: resized.phase,
    reactivated: reactivated.phase,
    reset: reset.phase,
    shared: shared.phase,
    sharedEdit: sharedEdit.phase,
    saved,
    twoInstances,
  });
}

async function checkTexturedBox({ page, probe, tick, renderer, slider, editor, playCue, pick }) {
  const frequency = slider("Frequency");
  assert.equal(await frequency.inputValue(), "8");
  for (const [attribute, value] of Object.entries({
    min: "1",
    max: "24",
    step: "0.1",
  })) {
    assert.equal(await frequency.getAttribute(attribute), value);
  }
  await probe("capture");
  const before = await probe("box");
  await tick(1, 0);
  assert.equal(
    await probe("pixelsChanged"),
    0,
    "The frozen reference frame stays stable",
  );
  await frequency.fill("15");
  assert.equal(
    await page.locator("#status").textContent(),
    "Parameters applied (live)",
  );
  await tick(1, 0);
  const changedPixels = await probe("pixelsChanged");
  const after = await probe("box");
  assert.equal(after.pass, before.pass, "Frequency keeps the scene pass");
  assert.equal(
    after.rotation,
    before.rotation,
    "Pixel comparison holds rotation fixed",
  );
  assert.equal(after.frequency, 15);
  assert.ok(
    changedPixels > 500,
    `Live Frequency changed only ${changedPixels} pixels`,
  );
  await slider("Spin Y").fill("0.02");
  await tick(3);
  const spun = await probe("box");
  assert.equal(spun.pass, before.pass);
  checkPhase(
    spun.rotation - after.rotation,
    0.06,
    "Spin Y still drives live box rotation",
  );
  logRehearsal("Textured Box", renderer, {
    frequency: [before.frequency, after.frequency],
    pass: after.pass,
    changedPixels,
  });

  const named = await editor.inputValue();
  const byRef = 'const box = ref();\n' + named
    .replace('name="box"', 'name="box" ref={box}')
    .replace('target="box"', 'target={box}');
  await playCue(byRef);
  const ref = await probe("box");
  assert.equal(ref.mesh, spun.mesh);
  checkPhase(ref.rotation, spun.rotation, "A ref target keeps the accumulated phase");
  await playCue(named);
  const byName = await probe("box");
  assert.equal(byName.mesh, ref.mesh);
  checkPhase(byName.rotation, ref.rotation, "A named target keeps the accumulated phase");
  for (const [invalid, error] of [
    [
      'renderScene(<mesh name="elsewhere" />, o3);\n' + named.replace('target="box"', 'target="elsewhere"'),
      'Spin target not found: "elsewhere"',
    ],
    [named.replace("<boxGeometry />", '<boxGeometry /><mesh name="box" />'),
      'Spin target name is ambiguous: "box"'],
    [named.replace('target="box"', 'target=""'), "Spin target name must be non-empty"],
  ]) {
    const prior = await probe("box");
    await playCue(invalid, undefined, { error });
    await tick(1);
    const retained = await probe("box");
    assert.equal(retained.pass, byName.pass);
    assert.ok(retained.rotation > prior.rotation, "A rejected edit keeps the old box spinning");
  }

  await playCue(`function ReplaceableBox() {
  const [version, setVersion] = React.useState(0);
  React.useLayoutEffect(() => { window.replaceSpinBox = () => setVersion(1); }, []);
  return <mesh key={version} name="box"><boxGeometry /><meshBasicMaterial /></mesh>;
}
renderScene(<><ReplaceableBox /><Spin target="box" y={1} /></>);`);
  await tick(1);
  const original = await probe("box");
  await page.evaluate(() => window.replaceSpinBox());
  await page.waitForFunction(mesh => window.liveCueProbe.box().mesh !== mesh, original.mesh);
  await tick(1);
  checkPhase((await probe("box")).rotation, 1 / 60, "Spin follows a remounted named mesh");

  const delayed = `await new Promise(resolve => { window.releaseDisjointCue = resolve; });
solid(0.27).out(o3);`;
  await playCue(delayed, undefined, { pending: true });
  await page.waitForFunction(() => typeof window.releaseDisjointCue === "function");
  await pick("single-dot-jsx");
  const status = page.locator("#status");
  const currentStatus = await status.textContent();
  const currentSource = await editor.inputValue();
  const outputPicker = page.locator("#inspect-output");
  const disjointOption = outputPicker.locator('option[value="o3"]');
  assert.equal(await disjointOption.count(), 0);
  assert.deepEqual(await probe("outputPasses", 3), []);

  await page.evaluate(() => window.releaseDisjointCue());
  await page.waitForFunction(() => {
    window.liveCueProbe.tick(1, 0);
    return window.liveCueProbe.outputPasses(3).length === 1;
  });
  await disjointOption.waitFor({ state: "attached" });
  assert.equal(await status.textContent(), currentStatus);
  assert.equal(await editor.inputValue(), currentSource);
  assert.equal((await probe("graph")).display, "o0");
  assert.equal(await probe("outputProducer", "o3", delayed), null);
  await outputPicker.selectOption("o3");
  assert.equal(await page.locator("#jump-to-cue").isDisabled(), true);
  assert.match(await page.locator("#inspection-status").textContent(), /producing cue unavailable/i);
  logRehearsal("Disjoint output on preset switch", renderer, {
    output: "o3",
    currentPreset: "single-dot-jsx",
    currentStatus,
    staleProducer: false,
  });

  // The probe only advances frames on demand outside cue preparation.
  await page.locator("#scene-output").selectOption("o3");
  await page.getByRole("button", { name: "Clear Scene" }).click();
  await page.locator("#example-select").selectOption("textured-box");
  await status.filter({ hasText: "Original sketch loaded" }).waitFor();
  const afterSwitch = await status.textContent();
  const newSource = await editor.inputValue();
  await disjointOption.waitFor({ state: "attached" });
  await outputPicker.selectOption("o3");

  await page.waitForFunction(() => {
    window.liveCueProbe.tick(1, 0);
    return !window.liveCueProbe.availableOutputs().includes("o3");
  });
  await disjointOption.waitFor({ state: "detached" });
  assert.equal(await outputPicker.inputValue(), "");
  assert.equal(await page.locator("#output-inspection").isHidden(), true);
  assert.equal(await status.textContent(), afterSwitch);
  assert.equal(await editor.inputValue(), newSource);
  assert.equal((await probe("graph")).display, "o0");
  logRehearsal("Disjoint clear on preset switch", renderer, {
    cleared: "o3",
    currentPreset: "textured-box",
    currentStatus: afterSwitch,
  });
}

async function checkLineLoopThread({ probe, tick, playCue, renderer, editor }) {
  await tick(30);
  const before = await probe("graph");
  assert.equal(before.display, "o2");
  await probe("captureEarlierTrail");
  await probe("excludeCurrentPath");
  const source = await editor.inputValue();
  const audition = source.replace("render(o2);", "render(o1);");
  assert.notEqual(source, audition);
  await playCue(audition, "render(o1);");
  assert.deepEqual(
    await probe("graph"),
    { ...before, display: "o1" },
    "Audition changes only the display",
  );
  await probe("excludeCurrentPath");
  for (let i = 0; i < 3; i++) {
    await tick(1);
    await probe("excludeCurrentPath");
  }
  await playCue(source, "render(o2);");
  assert.deepEqual(
    await probe("graph"),
    before,
    "Returning retains passes, history and clear count",
  );
  assert.equal(before.trailClears, 0);
  await probe("excludeCurrentPath");
  const trail = await probe("inspectEarlierTrail");
  assert.ok(
    trail.retained > 10,
    `Earlier strokes should survive outside the intervening draws: ${JSON.stringify(trail)}`,
  );
  logRehearsal("Line Loop Thread", renderer, {
    ...before,
    display: ["o2", "o1", "o2"],
    ...trail,
  });
}

export async function checkLiveCueRehearsals(
  browser,
  baseUrl,
  { selectedBackend, checkRenderer, waitForCueStatus, runCueBlock },
) {
  for (const [preset, check] of [
    [pointsWavesId, checkPointsWaves],
    ["textured-box-jsx", checkTexturedBox],
    ["line-loop-thread-jsx", checkLineLoopThread],
  ]) {
    const page = await browser.newPage({
      viewport: { width: 1000, height: 750 },
    });
    try {
      page.on("dialog", (dialog) => dialog.accept());
      await page.addInitScript(installRehearsalProbe);
      const editor = page.getByRole("textbox", { name: "Scene cue" });
      const status = page.locator("#status");
      const slider = (name) => page.getByRole("slider", { name });
      const waitForCommit = (previous) => waitForCueStatus(page, previous);
      const waitForError = (message) =>
        page.locator("#error").filter({ hasText: message }).waitFor();
      const url = (id) =>
        selectedBackend(
          new URL(`${baseUrl}/playground/index.html?example=${id}`),
        );
      const probe = (method, ...args) =>
        page.evaluate(
          ([key, values]) => window.liveCueProbe[key](...values),
          [method, args],
        );
      const tick = (frames, duration = frameMs) =>
        probe("tick", frames, duration);
      const pick = async (id) => {
        const previous = await status.textContent();
        await page.locator("#example-select").selectOption(id);
        await waitForCommit(previous);
      };
      const playCue = async (
        source,
        marker,
        { pending = false, error } = {},
      ) => {
        const previous = await status.textContent();
        if (marker) await runCueBlock(editor, source, marker);
        else {
          await editor.fill(source);
          await editor.press("Control+Shift+Enter");
        }
        if (error) await waitForError(error);
        else if (!pending) await waitForCommit(previous);
      };
      await page.goto(url(preset).href);
      await waitForCommit("");
      const renderer = await probe("renderer");
      checkRenderer(renderer.actual);
      if (renderer.requested === "webgl2")
        assert.equal(renderer.actual.backend, "webgl2");
      await check({
        page,
        probe,
        tick,
        playCue,
        pick,
        renderer,
        editor,
        url,
        waitForCommit,
        waitForError,
        checkRenderer,
        slider,
      });
    } finally {
      await page.close();
    }
  }
}

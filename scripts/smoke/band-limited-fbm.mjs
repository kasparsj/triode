import assert from "node:assert/strict";

const title = "Band-limited fBm";
const cropSize = 32;

function installFbmProbe() {
  const getContext = window.HTMLCanvasElement.prototype.getContext;
  const backends = new WeakMap();
  window.fbmBackend = canvas => backends.get(canvas);
  window.HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
    const context = getContext.call(this, kind, ...args);
    if (context && (kind === "webgpu" || kind === "webgl2")) backends.set(this, kind);
    return context;
  };
  window.observeTriodePlayground = (runtime, _host, _getLoop, { DataUtils }) => {
    const { renderer } = runtime;
    window.sampleFbm = async (time, size) => {
      // The preset draws its regular animation pose at the frozen clock time.
      runtime.freeze(time);
      runtime.tick(0);
      const { history, passes } = runtime.o[0];
      const target = history.read;
      const box = passes[0].scene.getObjectByName("Regular fBm");
      const filtered = passes[0].scene.getObjectByName("Band-limited fBm");
      const crops = await Promise.all([0.25, 0.75].map(async fraction => {
        const x = Math.floor(target.width * fraction) - size / 2;
        const y = Math.floor(target.height / 2) - size / 2;
        const data = await renderer.readRenderTargetPixelsAsync(target, x, y, size, size);
        return Array.from({ length: size * size }, (_, i) => DataUtils.fromHalfFloat(data[i * 4]));
      }));
      return {
        crops, rendering: runtime.rendering,
        pose: [box, filtered].map(mesh => [mesh.rotation.y, mesh.scale.x, mesh.geometry.type]),
      };
    };
  };
}

function stats(values) {
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const rms = Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length);
  return { mean, rms };
}

function normalizedMotion(frames) {
  let energy = 0;
  for (let frame = 1; frame < frames.length; frame++) {
    const before = frames[frame - 1];
    const after = frames[frame];
    // Measure pixel-scale changes, suppressing the motion of broad patterns.
    const delta = after.map((value, i) => value - before[i]);
    let highFrequency = 0;
    for (let y = 1; y < cropSize - 1; y++) {
      for (let x = 1; x < cropSize - 1; x++) {
        const i = y * cropSize + x;
        const neighbors = (delta[i - 1] + delta[i + 1] + delta[i - cropSize] + delta[i + cropSize]) / 4;
        highFrequency += (delta[i] - neighbors) ** 2;
      }
    }
    // Normalize by visible contrast so dimming the entire surface cannot pass.
    energy += highFrequency / stats(after).rms ** 2;
  }
  return Math.sqrt(energy / ((cropSize - 2) ** 2 * (frames.length - 1)));
}

export async function checkBandLimitedFbm(browser, baseUrl, {
  selectedBackend, checkRenderer, waitForCueStatus, attachErrorCollectors,
}) {
  const context = await browser.newContext({ viewport: { width: 1260, height: 900 } });
  try {
    await context.addInitScript(installFbmProbe);
    const gallery = await context.newPage();
    const galleryErrors = attachErrorCollectors(gallery, baseUrl);
    await gallery.goto(selectedBackend(new URL("/examples/index.html", baseUrl)).href);
    await gallery.getByRole("link", { name: title, exact: true }).click();
    const preview = gallery.locator('.sketch-stage[data-preview-state="playing"]')
      .getByLabel(`${title} live preview`);
    await preview.waitFor();
    const backend = await preview.evaluate(canvas => window.fbmBackend(canvas));
    const editor = await context.newPage();
    const editorErrors = attachErrorCollectors(editor, baseUrl);
    const href = await gallery.getByRole("link", { name: "Open in Playground" }).getAttribute("href");
    const url = new URL(href, gallery.url());
    assert.equal(url.searchParams.get("example"), "band-limited-fbm");
    assert.deepEqual(galleryErrors, [], galleryErrors.join("\n"));
    await gallery.close();
    await editor.goto(url.href);
    await waitForCueStatus(editor, "");
    assert.match(await editor.getByLabel("Scene cue").inputValue(), /setFunction\(\{/);
    await editor.locator("#stage-frame").evaluate(frame => {
      Object.assign(frame.style, { width: "720px", height: "400px" });
    });
    await editor.waitForFunction(() => {
      const canvas = document.querySelector("#playground-canvas");
      return canvas.width === 720 && canvas.height === 400;
    });

    const sample = async (time, size) => {
      const snapshot = await editor.evaluate(([t, n]) => window.sampleFbm(t, n), [time, size]);
      const [left, right] = snapshot.pose;
      assert.deepEqual(left, right, "The meshes share geometry, rotation and scale");
      return snapshot;
    };
    const near = await sample(0, 96);
    checkRenderer(near.rendering);
    assert.equal(backend, near.rendering.backend);
    const [regular, filtered] = near.crops.map(stats);
    const difference = stats(near.crops[0].map((value, i) => value - near.crops[1][i]));
    assert.ok(regular.rms > 0.04 && filtered.rms > regular.rms * 0.85, "Close detail retains contrast");
    assert.ok(Math.abs(difference.mean) < 0.02 && difference.rms < regular.rms * 0.25,
      "Close samples share the coarse pattern");

    const frames = [];
    for (let i = 0; i < 8; i++) frames.push(await sample(4.5 + i / 30, cropSize));
    assert.ok(frames[0].pose[0][1] < near.pose[0][1] / 3, "Far pose reduces the mesh footprint on screen");
    assert.notEqual(frames[0].pose[0][0], frames.at(-1).pose[0][0], "Both surfaces rotate");
    const far = frames.map(({ crops }) => crops.map(stats));
    const maxMeanDelta = Math.max(...far.map(([left, right]) => Math.abs(left.mean - right.mean)));
    const minContrastRatio = Math.min(...far.map(([left, right]) => right.rms / left.rms));
    assert.ok(maxMeanDelta < 0.05, "Far samples retain comparable brightness");
    assert.ok(minContrastRatio > 0.55, "Far samples retain substantial contrast");
    const motion = [0, 1].map(side => normalizedMotion(frames.map(({ crops }) => crops[side])));
    assert.ok(motion[0] > 0.02 && motion[1] < motion[0] * 0.85, `Filtered motion should be lower: ${motion}`);
    assert.deepEqual(editorErrors, [], editorErrors.join("\n"));
    console.log(JSON.stringify({ preset: "band-limited-fbm", rendering: near.rendering,
      near: { regular, filtered, difference }, far: { maxMeanDelta, minContrastRatio }, motion }));
  } finally {
    await context.close();
  }
}

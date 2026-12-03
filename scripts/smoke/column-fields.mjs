import assert from "node:assert/strict";

const stockId = "instanced-columns-jsx";
const rehearsalId = "column-field-rehearsal-jsx";
const terrainId = "terrain-component-pilot-jsx";
const componentKey = (slot, name, control) => `component:o${slot}:column-field:${name}:${control}`;

function installColumnProbe() {
  const contexts = new WeakMap();
  window.columnCanvasBackend = (canvas) => contexts.get(canvas);
  const getContext = window.HTMLCanvasElement.prototype.getContext;
  window.HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
    const context = getContext.call(this, kind, ...args);
    if (context && (kind === "webgpu" || kind === "webgl2")) contexts.set(this, kind);
    return context;
  };

  window.observeTriodePlayground = (runtime, host) => {
    const { canvas, o, presentation, synth } = runtime;
    const passIds = new WeakMap();
    let nextPass = 0;
    const passId = (pass) => {
      if (!passIds.has(pass)) passIds.set(pass, ++nextPass);
      return passIds.get(pass);
    };

    window.columnProbe = {
      snapshot: () => {
        const fields = {};
        for (const output of o) for (const { scene, camera } of output.passes) {
          scene?.traverse((mesh) => {
            if (!mesh.isInstancedMesh || !mesh.name) return;
            const { min, max } = mesh.boundingBox;
            const depths = [];
            for (const x of [min.x, max.x]) for (const y of [min.y, max.y]) for (const z of [min.z, max.z]) {
              depths.push(-synth.vec3(x, y, z).applyMatrix4(mesh.matrixWorld).applyMatrix4(camera.matrixWorldInverse).z);
            }
            const colors = mesh.instanceColor?.array.subarray(0, mesh.count * 3);
            fields[mesh.name] = {
              count: mesh.count, capacity: mesh.instanceMatrix.count, box: mesh.geometry.parameters,
              material: mesh.material.type,
              hasDistinctColors: colors?.some((color, i) => color !== colors[i % 3]) ?? false,
              firstColor: colors ? Array.from(colors.subarray(0, 3)) : null,
              first: Array.from(mesh.instanceMatrix.array.subarray(0, 16)),
              camera: { position: camera.position.toArray(), zoom: camera.zoom, near: camera.near, far: camera.far,
                ortho: camera.isOrthographicCamera ?? false, depths: [Math.min(...depths), Math.max(...depths)] },
            };
          });
        }
        return { display: runtime.output.label, rendering: runtime.rendering, fields,
          passes: o.map((output) => output.passes.map(passId)),
          commits: o.map((output) => host.inspect(output).commit) };
      },
      repaintMeshId: () => o[0].passes[0]?.scene?.getObjectByName("Repaint")?.uuid,
      frame: () => new Promise(resolve => {
        const draw = presentation.draw;
        presentation.draw = function (...args) {
          draw.apply(this, args);
          presentation.draw = draw;
          const { width, height } = canvas;
          const copy = document.createElement("canvas");
          Object.assign(copy, { width, height });
          const ctx = copy.getContext("2d", { willReadFrequently: true });
          ctx.drawImage(canvas, 0, 0);
          const pixels = ctx.getImageData(0, 0, width, height).data;
          const contrast = [0, 0];
          const fingerprints = [0, 0];
          for (let i = 0; i < pixels.length; i += 4) {
            const half = Number(i / 4 % width >= width / 2);
            if (Math.max(Math.abs(pixels[i] - pixels[0]), Math.abs(pixels[i + 1] - pixels[1]),
              Math.abs(pixels[i + 2] - pixels[2])) > 32) {
              contrast[half]++;
            }
            const rgb = (pixels[i] << 16) + (pixels[i + 1] << 8) + pixels[i + 2];
            fingerprints[half] = (Math.imul(fingerprints[half], 31) + rgb) | 0;
          }
          resolve({ contrast, fingerprints });
        };
      }),
    };
  };
}

export async function checkColumnFields(browser, baseUrl, {
  selectedBackend, checkRenderer, waitForCueStatus, runCueBlock,
}) {
  const context = await browser.newContext({ viewport: { width: 1260, height: 900 } });
  try {
    await context.addInitScript(installColumnProbe);
    const exampleUrl = (id, path = "playground") =>
      selectedBackend(new URL(`/${path}/index.html?example=${id}`, baseUrl));
    const page = await context.newPage();
    page.on("dialog", dialog => dialog.accept());
    const status = page.locator("#status");
    const editor = page.getByLabel("Scene cue");
    const row = (name, control) => page.locator(`[data-component="${name}"] [data-control="${control}"]`);
    const value = (name, control) => row(name, control).getByRole("spinbutton");
    const snapshot = (tab = page) => tab.evaluate(() => window.columnProbe.snapshot());
    const frame = () => page.evaluate(() => window.columnProbe.frame());
    const visible = (sample) => assert.ok(sample.contrast.every(count => count > 100), JSON.stringify(sample));
    const load = async (target) => {
      assert.equal((await page.goto(target.href)).status(), 200);
      await waitForCueStatus(page, "");
      return snapshot();
    };
    const run = async (source, marker) => {
      const previous = await status.textContent();
      if (marker) await runCueBlock(editor, source, marker);
      else await editor.press("Control+Shift+Enter");
      await waitForCueStatus(page, previous);
      return snapshot();
    };
    const select = async (id) => {
      const previous = await status.textContent();
      await page.locator("#example-select").selectOption(id);
      await waitForCueStatus(page, previous);
      return snapshot();
    };

    const gallery = await context.newPage();
    const galleryBackends = [];
    for (const id of [stockId, rehearsalId]) {
      assert.equal((await gallery.goto(exampleUrl(id, "examples").href)).status(), 200);
      const canvas = gallery.locator('.sketch-stage[data-preview-state="playing"] canvas');
      await canvas.waitFor();
      galleryBackends.push(await canvas.evaluate(element => window.columnCanvasBackend(element)));
      assert.match(await gallery.getByRole("link", { name: "View source", exact: true }).getAttribute("href"),
        /\/site\/playground-r3f\/example-ports\.js$/);
      assert.match(await gallery.getByRole("link", { name: "View component source" }).getAttribute("href"),
        /\/site\/playground-r3f\/components\/column-field\.jsx$/);
      assert.equal(new URL(await gallery.getByRole("link", { name: "Open in Playground" })
        .evaluate(link => link.href)).searchParams.get("example"), id);
    }
    await gallery.close();

    const initial = await load(exampleUrl(stockId));
    checkRenderer(initial.rendering);
    assert.deepEqual(galleryBackends, Array(2).fill(initial.rendering.backend));
    const original = initial.fields.Columns;
    assert.equal(original.count, 50000);
    assert.equal(original.capacity, 65536);
    assert.equal(original.hasDistinctColors, true);
    assert.equal(original.camera.ortho, true);
    visible(await frame());
    for (const control of ["width", "depth"]) {
      await value("Columns", control).fill("0.3");
      assert.equal(await row("Columns", control).getAttribute("data-parameter-state"), "pending");
    }
    assert.deepEqual(await snapshot(), initial, "Pending layout preserves the active scene and camera");
    const wide = (await run()).fields.Columns;
    assert.equal(wide.count, 50000);
    assert.equal(wide.box.width, 0.3);
    assert.equal(wide.box.depth, 0.3);
    assert.ok(wide.camera.position[0] > 28 && wide.camera.zoom < original.camera.zoom);
    visible(await frame());

    const stage = await page.locator("#playground-canvas").boundingBox();
    assert.ok(stage);
    await page.mouse.move(stage.x + stage.width * 0.75, stage.y + stage.height * 0.58);
    await page.mouse.down();
    await page.mouse.move(stage.x + stage.width * 0.18, stage.y + stage.height * 0.51, { steps: 12 });
    await page.mouse.up();
    const orbit = (await snapshot()).fields.Columns.camera;
    assert.ok(Math.abs(orbit.position[1]) < Math.hypot(...orbit.position) * 0.2,
      `Drag should put the camera near the field horizon: ${JSON.stringify(orbit)}`);
    assert.ok(orbit.depths[0] > orbit.near && orbit.depths[1] < orbit.far,
      `Wide orbit should keep instance bounds inside the clip planes: ${JSON.stringify(orbit)}`);
    visible(await frame());

    await value("Columns", "count").fill("100");
    assert.equal((await snapshot()).fields.Columns.count, 50000);
    const minimum = (await run()).fields.Columns;
    assert.equal(minimum.count, 100);
    assert.equal(minimum.capacity, 128);
    assert.ok(minimum.camera.zoom > wide.camera.zoom);
    const look = page.locator("#param-heightRule");
    await value("Columns", "count").fill("700");
    await look.selectOption("1");
    assert.equal((await snapshot()).fields.Columns.camera.ortho, true);
    const previous = await status.textContent();
    const sceneStart = (await editor.inputValue()).indexOf("renderScene(");
    assert.ok(sceneStart >= 0);
    await editor.evaluate((input, start) => input.setSelectionRange(start, start), sceneStart);
    await page.getByRole("button", { name: "Run", exact: true }).click();
    await waitForCueStatus(page, previous);
    const city = (await snapshot()).fields.Columns;
    assert.equal(city.count, 700);
    assert.equal(city.box.height, 0.02);
    assert.ok(Math.abs(city.first[12] + Math.sqrt(700) * 0.01) < 1e-6);
    assert.equal(city.hasDistinctColors, false);
    await look.selectOption("0");
    assert.equal((await snapshot()).fields.Columns.box.height, 0.02);
    const oscillator = (await run()).fields.Columns;
    assert.equal(oscillator.box.height, 1);
    assert.equal(oscillator.camera.ortho, false);

    const legacy = exampleUrl(stockId);
    legacy.searchParams.set("params", JSON.stringify({ count: 100, width: 0.3, heightRule: 1 }));
    const legacyStock = (await load(legacy)).fields.Columns;
    assert.equal(legacyStock.count, 50000);
    assert.equal(await value("Columns", "width").inputValue(), "0.02");
    assert.equal(await look.inputValue(), "1");
    const oldSource = "const count = Math.floor(params.count);\nrender(o0);";
    legacy.searchParams.set("code", oldSource);
    await page.goto(legacy.href);
    await waitForCueStatus(page, "", "Shared sketch loaded");
    assert.equal(await editor.inputValue(), oldSource);

    await editor.fill(`const red = new THREE.Color(1, 0, 0);
function Repaint() {
  const [paint, setPaint] = React.useState(true);
  React.useLayoutEffect(() => { window.clearColumnColor = () => setPaint(false); }, []);
  return <ColumnField name="Repaint" defaults={{ count: 100 }}
    sample={() => paint ? { height: 0.1, color: red } : 0.2}>
    <meshBasicMaterial />
  </ColumnField>;
}
renderScene(<Repaint />, o0);
render(o0);`);
    const painted = await run();
    assert.deepEqual(painted.fields.Repaint.firstColor, [1, 0, 0]);
    const meshId = await page.evaluate(() => window.columnProbe.repaintMeshId());
    await page.evaluate(() => window.clearColumnColor());
    await page.waitForFunction(() => Math.abs(window.columnProbe.snapshot().fields.Repaint.first[5] - 0.2) < 1e-6);
    const repainted = await snapshot();
    assert.deepEqual(repainted.fields.Repaint.firstColor, [1, 1, 1]);
    assert.deepEqual(repainted.passes, painted.passes);
    assert.equal(await page.evaluate(() => window.columnProbe.repaintMeshId()), meshId);

    const rehearsalUrl = exampleUrl(rehearsalId);
    rehearsalUrl.searchParams.set("params", JSON.stringify({ count: 100 }));
    const rehearsal = await load(rehearsalUrl);
    const originalScore = await editor.inputValue();
    const { Ridge: ridge, Towers: towers } = rehearsal.fields;
    assert.equal(rehearsal.display, "o0");
    assert.equal(ridge.count, 400);
    assert.equal(towers.count, 900);
    assert.match(towers.material, /NodeMaterial$/);
    const firstFrame = await frame();
    visible(firstFrame);
    await page.waitForFunction(async (before) =>
      (await window.columnProbe.frame()).fingerprints[1] !== before, firstFrame.fingerprints[1]);

    const score = originalScore.replace("defaults={{ count: 400", "defaults={{ count: 800");
    assert.notEqual(score, originalScore);
    const keptSelection = await run(score, "// Ridge");
    assert.deepEqual(keptSelection.fields, rehearsal.fields);
    await page.getByRole("button", { name: "Copy Link" }).click();
    assert.deepEqual(JSON.parse(new URL(page.url()).searchParams.get("params")), {
      [componentKey(1, "Ridge", "count")]: 400,
    });

    await value("Ridge", "count").fill("700");
    assert.equal(await row("Ridge", "count").getAttribute("data-parameter-state"), "pending");
    assert.deepEqual(await snapshot(), keptSelection);
    const ridgeChanged = await run(score, "// Ridge");
    assert.equal(ridgeChanged.fields.Ridge.count, 700);
    assert.deepEqual(ridgeChanged.fields.Towers, towers);
    assert.deepEqual(ridgeChanged.passes[0], rehearsal.passes[0]);
    assert.deepEqual(ridgeChanged.passes[2], rehearsal.passes[2]);
    assert.equal(await row("Ridge", "count").getAttribute("data-parameter-state"), "applied");

    const ridgeSample = "0.08 * Math.max(0.5, noiseUtil.get2(x, z, heightMin, heightMax, noiseScale))";
    assert.ok(score.includes(ridgeSample));
    const custom = score.replace(ridgeSample, "0.6");
    const customized = await run(custom, "// Ridge");
    assert.ok(Math.abs(customized.fields.Ridge.first[5] - 0.6) < 1e-6);
    assert.notDeepEqual(customized.fields.Ridge.first, ridgeChanged.fields.Ridge.first);
    assert.deepEqual(customized.fields.Towers, towers);
    const broken = score.replace(ridgeSample, '(() => { throw new Error("Rejected column sample"); })()');
    await runCueBlock(editor, broken, "// Ridge");
    await status.filter({ hasText: "Rejected column sample" }).waitFor();
    assert.deepEqual(await snapshot(), customized);
    assert.equal(await value("Ridge", "count").inputValue(), "700");
    assert.equal(await value("Towers", "count").inputValue(), "900");

    await value("Ridge", "count").fill("400");
    const restoredCount = await run(custom, "// Ridge");
    assert.equal(restoredCount.fields.Ridge.count, 400);

    await value("Towers", "count").fill("1200");
    const edited = await run(custom, "// Towers");
    assert.deepEqual(edited.fields.Ridge, restoredCount.fields.Ridge);
    assert.equal(edited.fields.Towers.count, 1200);
    visible(await frame());

    await page.getByRole("button", { name: "Copy Link" }).click();
    const shared = new URL(page.url());
    assert.equal(shared.searchParams.get("code"), custom);
    assert.deepEqual(JSON.parse(shared.searchParams.get("params")), {
      [componentKey(1, "Ridge", "count")]: 400,
      [componentKey(2, "Towers", "count")]: 1200,
    });
    const reopened = await context.newPage();
    assert.equal((await reopened.goto(shared.href)).status(), 200);
    await waitForCueStatus(reopened, "", "Shared sketch loaded");
    assert.equal(await reopened.locator("[data-component]").count(), 0);
    const sharedEditor = reopened.getByLabel("Scene cue");
    assert.equal(await sharedEditor.inputValue(), custom);
    await runCueBlock(sharedEditor, custom, "// Ridge");
    await waitForCueStatus(reopened, "");
    assert.equal((await snapshot(reopened)).fields.Ridge.count, 400);
    assert.equal(await reopened.locator('[data-component="Towers"]').count(), 0);
    await sharedEditor.press("Control+Shift+Enter");
    await waitForCueStatus(reopened, "Scene committed (1)");
    const replay = await snapshot(reopened);
    assert.deepEqual(replay.fields, edited.fields);
    assert.equal(replay.display, "o0");
    await reopened.close();

    const delayed = custom.replace(/^(\/\/ Towers[^\n]*\n)([\s\S]*?)(?=\n\n\/\/ Compose)/m,
      '$1await new Promise(resolve => { window.releaseColumns = resolve; });\ntry {\n$2\n' +
      '} finally { window.columnsCueAttempted = true; }');
    assert.notEqual(delayed, custom);
    await runCueBlock(editor, delayed, "// Towers");
    await page.waitForFunction(() => typeof window.releaseColumns === "function");
    const switched = await select(stockId);
    assert.deepEqual(switched.passes.map(passes => passes.length), [1, 0, 0, 0]);
    await page.evaluate(() => window.releaseColumns());
    await page.waitForFunction(() => window.columnsCueAttempted === true);
    await frame();
    assert.deepEqual(await snapshot(), switched);

    const terrain = await select(terrainId);
    assert.equal(Object.keys(terrain.fields).length, 0);
    assert.equal(await page.locator('[data-component="Columns"]').count(), 0);
    const returned = await select(stockId);
    assert.equal(returned.fields.Columns.count, 50000);
    assert.deepEqual(returned.passes.map(passes => passes.length), [1, 0, 0, 0]);

    console.log(JSON.stringify({ score: "Column Field Rehearsal", browser: browser.version(),
      rendering: initial.rendering, galleryBackends, stock: { wide: wide.camera, orbit, minimum: minimum.count },
      independent: [replay.fields.Ridge.count, replay.fields.Towers.count],
      validHydraPixels: true, failedSampleRetained: true, lateCueRetired: true, legacyLinksChecked: true,
      mountedColorCleared: true, editedDefaultReplayRetained: true }));
  } finally {
    await context.close();
  }
}

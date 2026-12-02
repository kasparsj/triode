import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const playground =
  process.env.TRIODE_PLAYGROUND_URL ?? "http://127.0.0.1:8773/playground/";
const directory =
  process.env.TRIODE_PRIMITIVES_OUTPUT ??
  ".omx/evidence/composable-drawing/capture";
const compare = process.env.TRIODE_PRIMITIVES_COMPARE;
const checkRing = process.argv.includes("--ring");
const viewport = { width: 1100, height: 800 };
const frames = 24;
const delta = 1000 / 60;
const examples = [
  "points-trail-jsx",
  "line-loop-thread-jsx",
  "noise-lines-jsx",
];

function installObservation() {
  window.observeTriodePlayground = (runtime, host) => {
    const tick = runtime.tick.bind(runtime);
    runtime.tick = () => {
      if (
        !document
          .querySelector("#status")
          .textContent.startsWith("Scene committed")
      )
        tick(0);
    };
    window.capturePrimitive = async ({ frames, delta, includePixels }) => {
      for (const output of runtime.o) output.clearNow();
      for (let frame = 0; frame < frames; frame++) tick(delta);
      const { width, height } = runtime.canvas;
      const canvas = Object.assign(document.createElement("canvas"), {
        width,
        height,
      });
      const context = canvas.getContext("2d");
      context.drawImage(runtime.canvas, 0, 0);
      const { data } = context.getImageData(0, 0, width, height);
      let visible = 0;
      for (let offset = 0; offset < data.length; offset += 4) {
        visible += Number(
          Math.max(data[offset], data[offset + 1], data[offset + 2]) > 12,
        );
      }
      const digest = new Uint8Array(
        await window.crypto.subtle.digest("SHA-256", data),
      );
      const sha256 = Array.from(digest, (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join("");
      let pixels;
      if (includePixels) {
        let binary = "";
        for (let i = 0; i < data.length; i += 0x4000) {
          binary += String.fromCharCode(...data.subarray(i, i + 0x4000));
        }
        pixels = window.btoa(binary);
      }
      return {
        width,
        height,
        visible,
        sha256,
        time: runtime.synth.time,
        renderer: runtime.rendering,
        png: canvas.toDataURL("image/png").split(",")[1],
        pixels,
      };
    };
    window.readDrawingScenes = () =>
      runtime.o.map((output) => {
        const sprites = [];
        const paths = [];
        for (const pass of output.passes) {
          pass.scene?.traverse((object) => {
            if (object.isSprite)
              sprites.push({ id: object.uuid, count: object.count });
            if (object.isLine) {
              const { geometry } = object;
              paths.push({
                id: object.uuid,
                vertices:
                  geometry.index?.count ??
                  geometry.getAttribute("position").count,
              });
            }
          });
        }
        return { commit: host.inspect(output).commit, sprites, paths };
      });
  };
}

async function openExample(page, backend, example) {
  const url = new URL(playground);
  url.searchParams.set("example", example);
  if (backend === "webgl2") url.searchParams.set("backend", backend);
  else url.searchParams.delete("backend");
  await page.goto(url.href);
  await page.waitForFunction(() =>
    document.querySelector("#status").textContent.startsWith("Scene committed"),
  );
}

function assertPolygon(pixels, { width, height }, corners, label) {
  const rgba = Buffer.from(pixels, "base64");
  const bright = (x, y) => rgba[(y * width + x) * 4 + 1] > 100;
  const points = Array.from({ length: corners }, (_, index) => {
    const angle = (2 * Math.PI * index) / corners;
    return [
      width * (0.5 + 0.32 * Math.sin(angle)),
      height * (0.5 - 0.32 * Math.cos(angle)),
    ].map(Math.floor);
  });
  const cores = new Set();
  for (let y = 2; y < height - 2; y++) {
    for (let x = 2; x < width - 2; x++) {
      if (
        bright(x, y) &&
        bright(x - 2, y) &&
        bright(x + 2, y) &&
        bright(x, y - 2) &&
        bright(x, y + 2)
      ) {
        cores.add(y * width + x);
      }
    }
  }
  const clusters = [];
  for (const pixel of cores) {
    const cluster = new Set([pixel]);
    cores.delete(pixel);
    for (const member of cluster) {
      for (const neighbor of [
        member - 1,
        member + 1,
        member - width,
        member + width,
      ]) {
        if (cores.delete(neighbor)) cluster.add(neighbor);
      }
    }
    clusters.push(cluster);
  }
  assert.equal(clusters.length, corners, label + " marker clusters");
  const reds = [];
  for (const [index, [x, y]] of points.entries()) {
    assert.ok(
      clusters.some((cluster) => cluster.has(y * width + x)),
      label + " marker at corner " + index,
    );
    reds.push(rgba[(y * width + x) * 4]);
    const [nextX, nextY] = points[(index + 1) % corners];
    const midX = Math.floor((x + nextX) / 2);
    const midY = Math.floor((y + nextY) / 2);
    assert.ok(
      [-1, 0, 1].some((dx) =>
        [-1, 0, 1].some((dy) => bright(midX + dx, midY + dy)),
      ),
      label + " edge " + index + " → " + ((index + 1) % corners),
    );
  }
  for (const [index, red] of reds.entries()) {
    assert.ok(
      Math.abs(red - (255 * index) / corners) <= 1,
      label + " color encodes the original coordinate at corner " + index,
    );
  }
  return {
    points,
    reds,
    markerClusters: clusters.length,
    visibleEdges: corners,
  };
}

async function verifyRing(page, backend) {
  await openExample(page, backend, "shared-ring-jsx");
  const editor = page.getByLabel("Scene cue");
  const status = page.locator("#status");
  const original = await editor.inputValue();
  assert.match(original, /const corners = 3;/);
  const readScenes = () => page.evaluate(() => window.readDrawingScenes());
  const capture = (includePixels = false) =>
    page.evaluate((timing) => window.capturePrimitive(timing), {
      frames: 2,
      delta: 0,
      includePixels,
    });

  async function run(source, { marker, fails = false } = {}) {
    const before = await status.textContent();
    await editor.fill(source);
    if (marker) {
      const offset = source.indexOf(marker);
      assert.ok(offset >= 0);
      await editor.evaluate(
        (field, at) => field.setSelectionRange(at, at),
        offset,
      );
    }
    await editor.press(marker ? "Alt+Enter" : "Control+Shift+Enter");
    try {
      await page.waitForFunction(
        ({ before, fails }) => {
          const next = document.querySelector("#status").textContent;
          return (
            next !== before &&
            (fails
              ? /shared ring material probe/.test(next)
              : next.startsWith("Scene committed"))
          );
        },
        { before, fails },
        { timeout: 8000 },
      );
    } catch (error) {
      throw new Error(await status.textContent(), { cause: error });
    }
  }

  const pentagon = original.replace("const corners = 3;", "const corners = 5;");
  const results = {};
  for (const [corners, name] of [
    [3, "triangle"],
    [5, "pentagon"],
  ]) {
    if (corners === 5) await run(pentagon);
    const { png, pixels, ...image } = await capture(true);
    const label = backend + "-shared-ring-" + name;
    const scene = (await readScenes())[1];
    assert.equal(image.renderer.backend, backend, label);
    assert.deepEqual(
      scene.sprites.map(({ count }) => count),
      [corners],
      label + " sprite count",
    );
    assert.deepEqual(
      scene.paths.map(({ vertices }) => vertices),
      [corners + 1],
      label + " path vertex count",
    );
    const polygon = assertPolygon(pixels, image, corners, label);
    await writeFile(
      path.join(directory, label + ".png"),
      Buffer.from(png, "base64"),
    );
    results[name] = {
      ...image,
      ...polygon,
      spriteCount: scene.sprites[0].count,
      pathVertices: scene.paths[0].vertices,
    };
    console.log(
      label,
      polygon.markerClusters +
        " corner markers, " +
        polygon.visibleEdges +
        " visible edges",
    );
  }

  const [setup] = pentagon.split("renderScene(");
  const pathCue =
    'renderScene(<Path source={ring} closed />, o1, { orthographic: "texture" });';
  const split =
    setup +
    pathCue +
    "\n\n" +
    'renderScene(<PointField source={ring} size={12} />, o2, { orthographic: "texture" });\n\nrender(o2);';
  await run(split);
  const retained = await readScenes();
  const retainedImage = await capture();
  const broken = pathCue.replace(
    "source={ring}",
    'source={samples(corners, { position, color: () => { throw Error("shared ring material probe"); }, endpoint: false })}',
  );
  await run(split.replace(pathCue, broken), {
    marker: "renderScene(<Path",
    fails: true,
  });
  assert.deepEqual(
    await readScenes(),
    retained,
    "failed material preserves both consumers",
  );
  assert.equal(
    (await capture()).sha256,
    retainedImage.sha256,
    "failed material preserves visible markers",
  );
  const open = pathCue.replace(" closed", "");
  await run(split.replace(pathCue, open), { marker: "renderScene(<Path" });
  const recovered = await readScenes();
  assert.notEqual(
    recovered[1].commit,
    retained[1].commit,
    "path cue publishes after recovery",
  );
  assert.equal(recovered[1].paths[0].vertices, 5, "recovered path is open");
  assert.deepEqual(
    recovered[2],
    retained[2],
    "path replacement preserves the independent marker consumer",
  );
  assert.equal(
    (await capture()).sha256,
    retainedImage.sha256,
    "path replacement preserves visible markers",
  );
  console.log(backend, "shared ring material rejection and recovery passed");
  return { ...results, independentConsumerRecovery: true };
}

const baseline = compare
  ? JSON.parse(await readFile(path.join(compare, "manifest.json"), "utf8"))
  : null;
await mkdir(directory, { recursive: true });
if (compare) {
  assert.notEqual(
    await realpath(directory),
    await realpath(compare),
    "Reference captures and new output require separate directories",
  );
}
const browser = await chromium.launch({ channel: "chrome" });
const manifest = {
  browser: browser.version(),
  viewport,
  frames,
  delta,
  captures: {},
};
try {
  for (const backend of ["webgpu", "webgl2"]) {
    for (const example of examples) {
      const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
      try {
        await page.addInitScript(installObservation);
        await openExample(page, backend, example);
        const { png, ...capture } = await page.evaluate(
          (timing) => window.capturePrimitive(timing),
          { frames, delta },
        );
        const source = await page
          .locator("#source-code-link")
          .getAttribute("href");
        const label = backend + "-" + example;
        assert.equal(capture.renderer.backend, backend, label);
        assert.ok(capture.visible > 100, label + " must contain a drawing");
        manifest.captures[label] = {
          ...capture,
          source,
          image: label + ".png",
        };
        await writeFile(
          path.join(directory, label + ".png"),
          Buffer.from(png, "base64"),
        );
        console.log(
          label,
          capture.width + "x" + capture.height,
          capture.visible,
          capture.sha256,
        );
      } finally {
        await page.close();
      }
    }
    if (checkRing) {
      manifest.ring ??= {};
      const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
      try {
        await page.addInitScript(installObservation);
        manifest.ring[backend] = await verifyRing(page, backend);
      } finally {
        await page.close();
      }
    }
  }
} finally {
  await browser.close();
}

await writeFile(
  path.join(directory, "manifest.json"),
  JSON.stringify(manifest, null, 2) + "\n",
);
if (baseline) {
  for (const key of ["browser", "viewport", "frames", "delta"])
    assert.deepEqual(manifest[key], baseline[key], key);
  for (const [label, capture] of Object.entries(manifest.captures)) {
    for (const key of ["renderer", "width", "height", "time", "sha256"]) {
      assert.deepEqual(
        capture[key],
        baseline.captures[label][key],
        label + " " + key,
      );
    }
  }
  console.log("All six raw pixel captures match.");
}

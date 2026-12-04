import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";
import { editorExamples } from "../../site/playground-r3f/example-ports.js";
import { playgroundExamples } from "../../site/playground/examples.js";
import { exampleCatalog, renderExampleCards, sketchSourceAssets } from "../site/examples.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..", "..");

const collectFiles = async (dir, predicate) => {
  const files = [];
  const queue = [dir];

  while (queue.length > 0) {
    const current = queue.shift();
    const entries = await fs.readdir(current, { withFileTypes: true });

    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index];
      const absolutePath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        queue.push(absolutePath);
        continue;
      }
      if (entry.isFile() && predicate(absolutePath, entry.name)) {
        files.push(absolutePath);
      }
    }
  }

  return files.sort((left, right) => left.localeCompare(right));
};

const parseAsScript = (code, filename) => {
  new vm.Script(code, { filename });
};

const validateExampleSources = async () => {
  const exampleDir = path.join(rootDir, "examples");
  const files = await collectFiles(exampleDir, (absolutePath, name) => {
    return name.endsWith(".js") && !absolutePath.endsWith("README.md");
  });

  assert.ok(
    files.length > 0,
    "Expected at least one source example in /examples",
  );

  for (let index = 0; index < files.length; index += 1) {
    const absolutePath = files[index];
    const code = await fs.readFile(absolutePath, "utf8");
    const relativePath = path.relative(rootDir, absolutePath);
    parseAsScript(code, relativePath);
  }

  return files.map((absolutePath) => path.relative(rootDir, absolutePath));
};

const validatePlaygroundExamples = async () => {
  const modulePath = pathToFileURL(
    path.join(rootDir, "site", "playground", "examples.js"),
  ).href;
  const { playgroundExamples } = await import(modulePath);

  assert.ok(
    Array.isArray(playgroundExamples),
    "playgroundExamples must be an array",
  );
  assert.ok(
    playgroundExamples.length >= 12,
    `Expected at least 12 playground presets, got ${playgroundExamples.length}`,
  );

  const ids = new Set();

  for (let index = 0; index < playgroundExamples.length; index += 1) {
    const example = playgroundExamples[index];
    assert.equal(
      typeof example.id,
      "string",
      `Preset at index ${index} has no string id`,
    );
    assert.ok(example.id.length > 0, `Preset at index ${index} has empty id`);
    assert.ok(
      !ids.has(example.id),
      `Duplicate playground preset id: ${example.id}`,
    );
    ids.add(example.id);

    assert.equal(
      typeof example.label,
      "string",
      `Preset ${example.id} has no string label`,
    );
    assert.ok(
      Array.isArray(example.params),
      `Preset ${example.id} params must be an array`,
    );
    assert.equal(
      typeof example.code,
      "string",
      `Preset ${example.id} code must be a string`,
    );

    const paramNames = new Set();
    for (
      let paramIndex = 0;
      paramIndex < example.params.length;
      paramIndex += 1
    ) {
      const param = example.params[paramIndex];
      const prefix = `Preset ${example.id} param[${paramIndex}]`;

      assert.equal(typeof param.name, "string", `${prefix} missing name`);
      assert.ok(param.name.length > 0, `${prefix} has empty name`);
      assert.ok(
        !paramNames.has(param.name),
        `${prefix} duplicate name ${param.name}`,
      );
      paramNames.add(param.name);

      assert.equal(typeof param.label, "string", `${prefix} missing label`);
      assert.equal(typeof param.min, "number", `${prefix} min must be number`);
      assert.equal(typeof param.max, "number", `${prefix} max must be number`);
      assert.equal(
        typeof param.step,
        "number",
        `${prefix} step must be number`,
      );
      assert.equal(
        typeof param.value,
        "number",
        `${prefix} value must be number`,
      );
      assert.ok(param.min <= param.max, `${prefix} min must be <= max`);
      assert.ok(param.step > 0, `${prefix} step must be > 0`);
      assert.ok(
        param.value >= param.min && param.value <= param.max,
        `${prefix} value ${param.value} out of range ${param.min}..${param.max}`,
      );
    }

    parseAsScript(
      `const params = {}\n${example.code}`,
      `playground:${example.id}`,
    );
  }

  return ids;
};

const validateRecipeDeepLinks = async () => {
  const recipesPath = path.join(
    rootDir,
    "docs",
    "recipes",
    "common-recipes.md",
  );
  const content = await fs.readFile(recipesPath, "utf8");
  const links = content.matchAll(
    /\]\(https:\/\/triode\.live\/playground\/index\.html\?example=([a-z0-9-]+)\)/g,
  );
  const linkedIds = new Set(Array.from(links, (match) => match[1]));

  assert.ok(
    linkedIds.size >= 4,
    "Expected at least 4 distinct JSX Playground deep links in recipes docs",
  );

  const editorIds = new Set(editorExamples.map(({ id }) => id));
  for (const linkedId of linkedIds) {
    assert.ok(
      editorIds.has(linkedId),
      `Recipe deep link references unknown JSX Playground preset: ${linkedId}`,
    );
  }
};

const validateMaintainedCatalog = async () => {
  const presets = new Map(editorExamples.map(preset => [preset.id, preset]));
  const assets = new Map(sketchSourceAssets);
  assert.equal(presets.size, editorExamples.length, "Duplicate maintained preset ID");
  assert.equal(assets.size, sketchSourceAssets.length, "Duplicate sketch source path");
  assert.deepEqual(new Set(exampleCatalog.map(({ id }) => id)), new Set(presets.keys()));
  assert.equal(exampleCatalog.length, presets.size);
  assert.equal(assets.size, presets.size);
  assert.deepEqual(exampleCatalog.slice(0, 5).map(({ id }) => id),
    ["textured-box-jsx", "feedback-kaleid", "mandelbrot", "texture-layout", "scene-texture-bridge-jsx"]);
  assert.equal(presets.get("feedback-kaleid"), playgroundExamples.find(({ id }) => id === "feedback-kaleid"));

  const sourceTreeUrl = "https://github.com/kasparsj/triode/tree/test-revision";
  for (const entry of exampleCatalog) {
    const preset = presets.get(entry.id);
    assert.equal(entry.label, preset.label);
    assert.equal(assets.get(`assets/sketch-source/${entry.id}.txt`), preset.code.trimStart());
    await fs.access(path.join(rootDir, entry.source));
    if (entry.archive) await fs.access(path.join(rootDir, "examples", entry.archive));

    const card = renderExampleCards({ entries: [entry], sourceTreeUrl });
    assert.ok(card.includes(`examples/index.html?example=${entry.id}`));
    assert.ok(card.includes(`data-source="https://github.com/kasparsj/triode/blob/test-revision/${entry.source}"`));
  }

  const entries = new Map(exampleCatalog.map(entry => [entry.id, entry]));
  for (const [id, kind] of [
    ["mandelbrot", "Hydra"], ["texture-layout", "JSX"], ["image-palette", "Hydra"], ["fluid-blue", "Hydra"],
  ]) {
    const hosted = entries.get(id);
    assert.equal(hosted.kind, kind);
    assert.equal(hosted.hosted, presets.get(id).gallery.hosted);
    const card = renderExampleCards({ base: "../", entries: [hosted] });
    assert.ok(card.includes(`data-hosted="${hosted.hosted}"`));
    assert.ok(card.includes(`src="${hosted.hosted}preview.webp"`));
    assert.match(card, /Triode Extensions · CC BY-NC-SA 4\.0/);
  }
  assert.equal(entries.get("feedback-kaleid").kind, "Hydra");
  assert.equal(entries.get("feedback-kaleid").source, "site/playground/examples.js");
  assert.equal(entries.get("terrain-component-pilot-jsx").source, "site/playground-r3f/components/terrain-surface.jsx");
  assert.equal(entries.get("instanced-columns-jsx").componentGuide.source, "column-field.jsx");
  assert.equal(entries.get("line-loop-thread-jsx").archive, "lineloop/thread.js");
  assert.equal(entries.get("morph-targets-jsx").referenceCredit, "Discover three.js");
  assert.equal(entries.get("draw-range-jsx").referenceCredit, "fernandojsg");
  const credited = renderExampleCards({ entries: [entries.get("draw-range-jsx")] });
  assert.match(credited, /data-reference="[^"]+\/webgl_buffergeometry_drawrange\.html"/);
  assert.match(credited, /data-reference-credit="fernandojsg"/);
};

const main = async () => {
  const exampleSources = await validateExampleSources();
  const playgroundIds = await validatePlaygroundExamples();
  await validateRecipeDeepLinks();
  await validateMaintainedCatalog();

  console.log(
    `examples integrity smoke passed (${exampleSources.length} source examples, ${playgroundIds.size} archived presets, ${exampleCatalog.length} maintained presets)`,
  );
};

await main();

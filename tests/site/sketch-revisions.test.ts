import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, test } from "vitest";
import { buildSketchRevisions } from "../../scripts/site/sketch-revisions.mjs";
import { editorExamples } from "../../site/playground-r3f/example-ports.js";
import { sourceDependencies, suzanneAssetUrl } from "../../site/playground-r3f/source-dependencies.js";

const project = "https://github.com/kasparsj/triode/tree/73f1681a8b129ab30a366b6210b8c39aa200e48b";
const mount = "/triode/docs/v1.0.0";
const archiveCode = "  // Ignored initial whitespace is still part of the archive source.\nsolid(0).out();\n";

async function fakeSource(parent: string, version: string, originalDefault: number) {
  const directory = join(parent, version);
  const files = {
    "package.json": '{"type":"module"}',
    "playground/assets/index.js": "/* emitted Playground JS */",
    "legacy-playground/dist/triode.js": "/* emitted pinned engine */",
    "legacy-playground/playground/examples.js":
      `export const playgroundExamples = [{ id: "textured-box", label: "Textured Box",
        code: "  solid(params.test).out();", params: [{ label: "Test", name: "test",
          min: 0, max: 1, step: 0.1, value: ${originalDefault} }] }];`,
    "legacy-playground/examples/box.html": `<script>const code = ${JSON.stringify(archiveCode)};</script>`,
  };
  await Promise.all(Object.entries(files).map(async ([name, text]) => {
    await mkdir(dirname(join(directory, name)), { recursive: true });
    await writeFile(join(directory, name), text);
  }));
  return directory;
}

async function makeIndex(directory: string) {
  const sourceRevisions = {};
  const revisionIdsByMount = {};
  await buildSketchRevisions({
    directory, mounts: [mount], runtimeVersion: "1.0.0", sourceTree: project,
    catalog: { "textured-box-jsx": true },
    archiveEntries: [{ id: "archive-box", label: "Box", archive: "box.js", source: "examples/box.js" }],
    lock: { packages: Object.fromEntries(["three", "react", "react-dom", "@react-three/fiber"]
      .map((name) => [`node_modules/${name}`, { version: "1.0.0" }])) },
    sourceRevisions, revisionIdsByMount,
  });
  const entry = (kind: string, key: string) =>
    sourceRevisions[revisionIdsByMount[mount][kind][key].revisionId];
  return { entry, revisionIdsByMount };
}

test("pins emitted catalog source, control defaults, runtime, and upstream license on each mount", async () => {
  const directory = await mkdtemp(join(tmpdir(), "triode-revisions-"));
  try {
    const first = await fakeSource(directory, "first", 0.5);
    const { entry, revisionIdsByMount } = await makeIndex(first);
    expect((await makeIndex(first)).revisionIdsByMount).toEqual(revisionIdsByMount);

    const terrain = entry("current", "terrain-component-pilot-jsx");
    expect(terrain.snapshot.source).toBe(editorExamples.find(({ id }) =>
      id === "terrain-component-pilot-jsx")?.code.trimStart());
    expect(terrain.snapshot.rendererPath).toBe(mount + "/playground/index.html");
    expect(terrain.snapshot.runtimeVersion).toBe("triode@1.0.0");
    expect(terrain.snapshot.dependencies).toContain("three@1.0.0");
    expect(terrain.snapshot.parameterValues).toMatchObject({
      "component:o0:terrain-surface:Ridge:relief": 0.6,
      "component:o0:terrain-surface:Basin:subdivisions": 64,
    });
    expect(terrain.snapshot.parameterDefaults[0]).not.toHaveProperty("authoredDefault");
    expect(entry("current", "column-field-rehearsal-jsx").snapshot.parameterDefaults.find(({ name }) =>
      name === "component:o1:column-field:Ridge:count")).toMatchObject({ value: 400, authoredDefault: true });
    const archive = entry("archive", "archive-box");
    expect(archive.snapshot.source).toBe(archiveCode);
    expect(archive.snapshot.rendererPath).toBe(mount + "/legacy-playground/playground/index.html");
    expect(archive.attribution.sourceUrl).toContain("d8a4d2c56928e287ae580e32d1c45dcb357a039c/examples/box.js");
    expect(entry("current", "mandelbrot").attribution).toMatchObject({
      license: { name: "AGPL-3.0-only" }, upstreamLicense: { name: "CC BY-NC-SA 4.0" },
    });
    expect(entry("current", "dynamic-instancing-jsx").attribution.upstreamLicense.name).toBe("MIT");
    expect(entry("current", "dynamic-instancing-jsx").snapshot.sourceDependencies).toContain(suzanneAssetUrl);
    expect(entry("current", "").attribution).toBeNull();

    const changed = await makeIndex(await fakeSource(directory, "changed", 0.9));
    const before = entry("original", "textured-box");
    const after = changed.entry("original", "textured-box");
    expect(after.attribution.revisionId).not.toBe(before.attribution.revisionId);
    expect(before.snapshot.parameterValues).toEqual({ test: 0.5 });
    expect(after.snapshot.parameterValues).toEqual({ test: 0.9 });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("records literal external dependencies and static asset helper references", () => {
  const source = `s0.initImage("https://example.test/a.png");
s1.initVideo('https://example.test/z.mp4');
s2.initImage(\`https://example.test/a.png\`);
await suzanne();`;
  expect(sourceDependencies(source)).toEqual([
    "https://example.test/a.png", "https://example.test/z.mp4", suzanneAssetUrl,
  ]);
});

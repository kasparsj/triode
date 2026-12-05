import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { playgroundExamples as currentLegacyExamples } from "../../site/playground/examples.js";
import { editorExamples } from "../../site/playground-r3f/example-ports.js";
import { archiveRevision, projectSourceHref, sketchMetadata } from "../../site/playground-r3f/sketch-metadata.js";
import { sourceDependencies } from "../../site/playground-r3f/source-dependencies.js";
import { threejsExampleLicense, threejsExampleSource } from "../../site/playground-r3f/threejs-source.js";

const archiveTree = `https://github.com/kasparsj/triode/tree/${archiveRevision}`;
const originalPath = "/legacy-playground/playground/index.html";

const plainLicense = (tree) => ({
  name: "AGPL-3.0-only", url: projectSourceHref(tree, "LICENSE"),
});

function credit(metadata, tree) {
  return {
    exampleId: metadata.id,
    title: metadata.label,
    sourceUrl: projectSourceHref(tree, metadata.source),
    license: plainLicense(tree),
    ...(metadata.hosted && {
      upstreamUrl: metadata.hosted, upstreamCredit: "Triode Extensions",
      upstreamLicense: { name: "CC BY-NC-SA 4.0", url: "https://creativecommons.org/licenses/by-nc-sa/4.0/" },
    }),
    ...(metadata.reference && {
      upstreamUrl: threejsExampleSource(metadata.reference), upstreamCredit: metadata.referenceCredit,
      upstreamLicense: { name: "MIT", url: threejsExampleLicense },
    }),
  };
}

function snapshot(example, rendererPath, runtimeVersion, dependencies, mode, source = example.code.trimStart()) {
  const parameterDefaults = [...example.params, ...(example.componentDefaults ?? [])];
  return {
    source,
    parameterDefaults,
    parameterValues: Object.fromEntries(parameterDefaults.map(({ name, value }) => [name, value])),
    runtimeVersion,
    dependencies,
    sourceDependencies: sourceDependencies(source),
    preset: example.id,
    mode,
    rendererPath,
  };
}

const writeRevision = (all, snapshot, credit) => {
  const revisionId = createHash("sha256").update(JSON.stringify({ snapshot, credit })).digest("hex");
  all[revisionId] = { snapshot, attribution: credit ? { ...credit, revisionId } : null };
  return { revisionId, exampleId: credit?.exampleId ?? null };
};

function originalPresetId(example, catalog) {
  return [`${example.id}-jsx`, example.id].find((id) => Object.hasOwn(catalog, id)) ??
    `original-${example.id}`;
}

export async function buildSketchRevisions({
  directory, mounts, catalog, archiveEntries, sourceTree, runtimeVersion, lock, sourceRevisions, revisionIdsByMount,
}) {
  const pinnedRoot = path.join(directory, "legacy-playground");
  const original = (await import(pathToFileURL(path.join(pinnedRoot, "playground/examples.js")).href)).playgroundExamples;
  const pinnedBundle = await readFile(path.join(pinnedRoot, "dist/triode.js"));
  const legacyDeps = [`legacy-runtime-sha256:${createHash("sha256").update(pinnedBundle).digest("hex")}`];
  const dependencies = ["three", "react", "react-dom", "@react-three/fiber"].map((name) =>
    `${name}@${lock.packages[`node_modules/${name}`].version}`);
  const assetDirectory = path.join(directory, "playground/assets");
  const bundleHash = createHash("sha256");
  for (const file of (await readdir(assetDirectory)).filter((file) => file.endsWith(".js")).sort()) {
    bundleHash.update(file).update(await readFile(path.join(assetDirectory, file)));
  }
  dependencies.push(`playground-sha256:${bundleHash.digest("hex")}`);

  const archiveSources = new Map(await Promise.all(archiveEntries.map(async ({ archive, id }) => {
    const file = await readFile(path.join(pinnedRoot, "examples", archive.replace(/\.js$/, ".html")), "utf8");
    // The pinned demo evaluates this JSON string verbatim.
    const literal = file.match(/\bconst code = ("(?:[^"\\]|\\.)*");/)?.[1];
    if (!literal) throw new Error(`Missing archived source in ${archive}`);
    return [id, JSON.parse(literal)];
  })));

  const blank = { code: "", id: "", params: [] };
  for (const mount of mounts) {
    const current = Object.fromEntries([blank, ...editorExamples, ...currentLegacyExamples].map((example) => {
      const metadata = example.gallery ? sketchMetadata(example) : {
        id: originalPresetId(example, catalog), label: example.label, source: "site/playground/examples.js",
      };
      return [example.id, writeRevision(sourceRevisions, snapshot(
        example, mount + "/playground/index.html", `triode@${runtimeVersion}`, dependencies, null,
      ), example.id ? credit(metadata, sourceTree) : null)];
    }));
    const legacy = Object.fromEntries([blank, ...original].map((example) => {
      const metadata = {
        label: example.label, id: originalPresetId(example, catalog), source: "site/playground/examples.js",
      };
      return [example.id, writeRevision(sourceRevisions, snapshot(
        example, mount + originalPath, `triode@${archiveRevision}`, legacyDeps, "continuous",
      ), example.id ? credit(metadata, archiveTree) : null)];
    }));
    const archive = Object.fromEntries(archiveEntries.map((metadata) => {
      const source = archiveSources.get(metadata.id);
      return [metadata.id, writeRevision(sourceRevisions, snapshot(
        blank, mount + originalPath, `triode@${archiveRevision}`, legacyDeps, "continuous", source,
      ), credit(metadata, archiveTree))];
    }));
    revisionIdsByMount[mount] = { current, original: legacy, archive };
  }
}

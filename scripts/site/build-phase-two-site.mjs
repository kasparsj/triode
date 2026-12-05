import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { guardOriginalEditor } from "../build/guard-original.mjs";
import { buildVersionedSite } from "./build-versioned-site.mjs";
import { buildSketchRevisions } from "./sketch-revisions.mjs";
import {
  archiveCatalog,
  cardDestination,
  exampleCatalog,
  playgroundAttribution,
  readArchiveExampleSources,
} from "./examples.mjs";

const project = fileURLToPath(new URL("../../", import.meta.url));
const output = path.join(project, ".omx/builds/phase-two-site");
const editorFile = "legacy-playground/playground/index.html";

const staticScripts = new Set([
  "assets/code-color.js",
  "assets/docs.js",
  "assets/examples-compatibility.js",
  "assets/gallery-navigation.js",
  "assets/gallery.js",
  "assets/theme.js",
]);
const pinnedSearchHash = "uhxx7UG3Uu0l9ryvNA/Ghx07IZO38XMtCwZofrsggzs=";
const rootAssets = {
  "/phase-four-moderation.js": { source: "site/phase-two/moderation.js", owners: ["app"] },
  "/phase-three-sketches.js": { source: "site/phase-two/sketches.js", owners: ["app"] },
  "/phase-two-app-shell.js": { source: "site/phase-two/app-shell.js", owners: ["app"] },
  "/phase-two-app-shell.css": { source: "site/phase-two/app-shell.css", owners: ["app"] },
  "/phase-two-accounts-client.js": { source: "site/phase-two/accounts-client.js", owners: ["app"] },
  "/phase-two-account-return.js": { source: "site/phase-two/account-return.js", owners: ["app"] },
  "/phase-two-accounts.css": { source: "site/phase-two/accounts.css", owners: ["app"] },
  "/phase-two-bridge.js": { source: "site/static/phase-two-bridge.js", owners: ["app", "renderer"] },
  "/phase-two-demo-links.js": { source: "site/phase-two/demo-links.js", owners: ["renderer"] },
};

async function* listFiles(directory, relative = "", skip = new Set()) {
  const entries = await fs.readdir(path.join(directory, relative), { withFileTypes: true });
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const file = path.posix.join(relative, entry.name);
    if (entry.name.startsWith("._") || skip.has(file)) continue;
    if (entry.isDirectory()) yield* listFiles(directory, file, skip);
    else if (entry.isFile()) yield file;
    else throw new Error(`Unexpected file type in generated site: ${file}`);
  }
}

async function copy(source, destination) {
  await fs.mkdir(path.dirname(destination), { recursive: true });
  await fs.copyFile(source, destination);
}

async function approveStaticHtml(source, file) {
  const html = await fs.readFile(source, "utf8");
  if (/<(?:iframe|embed|object)\b/i.test(html)) {
    throw new Error(`Embedded runtime in static app document: ${file}`);
  }
  let scriptHash;
  for (const [markup, attrs, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const src = attrs.match(/\bsrc="([^"]+)"/i)?.[1];
    if (src && !body.trim()) {
      const resolved = path.posix.join(path.posix.dirname(file), src);
      if (staticScripts.has(resolved) && !src.startsWith("/") && !src.includes(":")) continue;
    }
    if (file === "legacy-playground/docs/search.html" && markup.startsWith("<script>") && !scriptHash) {
      const hash = createHash("sha256").update(body).digest("base64");
      if (hash === pinnedSearchHash) {
        scriptHash = `sha256-${hash}`;
        continue;
      }
    }
    throw new Error(`Unclassified script in static app document: ${file}`);
  }
  return scriptHash;
}

function assetOwners(file) {
  if (
    staticScripts.has(file) ||
    /^(?:legacy-playground\/)?assets\/(?:[\w-]+\/)*[\w-]+\.(?:css|png|svg|webp|woff2|txt)$/.test(file)
  ) return ["app", "renderer"];
  if (/^(?:legacy-playground\/)?docs\/(?:search-index|versions)\.json$/.test(file)) return ["app"];
  if (
    /^assets\/(?:archive-viewer|live-presentation|phase-two-bridge)\.js$/.test(file) ||
    /^playground\/assets\/[\w.-]+\.(?:css|js|png|svg|webp|woff2)$/.test(file) ||
    /^(?:legacy-playground\/)?dist\/triode\.js$/.test(file) ||
    /^legacy-playground\/playground\/(?:examples|playground)\.js$/.test(file)
  ) return ["renderer"];
  throw new Error(`Unclassified asset in generated site: ${file}`);
}

function addDocument(routes, key, route) {
  if (Object.hasOwn(routes, key)) throw new Error(`Duplicate route in generated site: ${key}`);
  routes[key] = route;
  if (key.endsWith("/index.html")) {
    const directory = key.slice(0, -"index.html".length);
    routes[directory] = route;
    if (directory !== "/") {
      routes[directory.slice(0, -1)] ??= {
        kind: "redirect", mount: route.mount, path: directory, renderer: Boolean(route.rendererPath),
      };
    }
  }
}

async function packageSite(source, output, projects) {
  const { versions } = JSON.parse(await fs.readFile(path.join(source, "docs/versions.json"), "utf8"));
  const versionDirs = new Set(versions.map((version) => `docs/${version}`));
  const sources = readArchiveExampleSources(await fs.readFile(
    path.join(source, "legacy-playground/examples/index.html"), "utf8",
  ));
  const originals = new Set(sources.map((source) => source.replace(/\.js$/, ".html")));
  const archiveEntries = archiveCatalog(sources);
  const catalog = Object.fromEntries([...exampleCatalog, ...archiveEntries].map((entry) => [
    entry.id,
    { id: entry.id, label: entry.label, detail: cardDestination(entry) },
  ]));
  const viewers = new Map(archiveEntries.map((entry) => [cardDestination(entry), entry.id]));
  const archiveOnlyDemos = new Map(archiveEntries.map((entry) => [
    entry.archive.replace(/\.js$/, ".html"), entry.id,
  ]));
  const routes = {};
  const assets = { app: {}, renderer: {} };
  const editorDigests = {};
  const attributionByMount = {};
  const revisionIdsByMount = {};
  const sourceRevisions = {};
  const lock = JSON.parse(await fs.readFile(path.join(project, "package-lock.json"), "utf8"));

  for (const versionDir of ["", ...versionDirs]) {
    const directory = path.join(source, versionDir);
    const mounts = projects.map((project) => project + (versionDir ? `/${versionDir}` : ""));
    let buildInfo;
    const expectedDemos = new Set(originals);
    const expectedAliases = new Set(originals);
    const expectedDocuments = new Set(["index.html", "playground/index.html", editorFile, ...viewers.keys()]);

    for await (const file of listFiles(directory, "", versionDir ? undefined : versionDirs)) {
      const sourceFile = path.join(directory, file);
      const outputFile = path.posix.join(versionDir, file);
      const copyWithOwner = (owner) => copy(sourceFile, path.join(output, owner, outputFile));
      if (!file.endsWith(".html")) {
        for (const owner of assetOwners(file)) {
          await copyWithOwner(owner);
          for (const mount of mounts) assets[owner][`${mount}/${file}`] = outputFile;
        }
        continue;
      }

      expectedDocuments.delete(file);
      const alias = file.startsWith("examples/") && originals.has(file.slice("examples/".length));
      if (alias) {
        expectedAliases.delete(file.slice("examples/".length));
        for (const mount of mounts) {
          addDocument(routes, `${mount}/${file}`, {
            kind: "redirect", mount, path: `${mount}/legacy-playground/${file}`, renderer: true,
          });
        }
        continue;
      }
      const demo = file.startsWith("legacy-playground/examples/") &&
        file.slice("legacy-playground/examples/".length);
      let rendererKind;
      if (file === "playground/index.html") rendererKind = "current";
      else if (file === editorFile) rendererKind = "original";
      else if (viewers.has(file)) rendererKind = "viewer";
      else if (originals.has(demo)) rendererKind = "demo";
      if (rendererKind) {
        expectedDemos.delete(demo);
        await copyWithOwner("renderer");
        if (rendererKind === "current") {
          const html = await fs.readFile(sourceFile, "utf8");
          const tree = html.match(/id="source-code-link"\s+href="([^"]+)"/)?.[1];
          const runtimeVersion = html.match(/id="source-code-version">\(AGPL-3\.0-only, v([^ ]+)/)?.[1];
          if (!tree || !runtimeVersion) throw new Error(`Missing Playground source offer under /${versionDir}`);
          buildInfo = { sourceTree: tree, runtimeVersion };
          const attribution = playgroundAttribution(tree, sources);
          for (const mount of mounts) attributionByMount[mount] = attribution;
        }
        for (const mount of mounts) {
          const key = `${mount}/${file}`;
          addDocument(routes, key, {
            kind: rendererKind,
            mount,
            path: key,
            rendererPath: key,
            file: outputFile,
            catalogId: viewers.get(file) || archiveOnlyDemos.get(demo),
          });
        }
        continue;
      }

      if (file === "404.html" || file === "legacy-playground/404.html") {
        for (const mount of mounts) addDocument(routes, `${mount}/${file}`, {
          kind: "unavailable", mount, path: `${mount}/${file}`,
        });
        continue;
      }
      if (
        !["index.html", "examples/index.html", "legacy-playground/index.html", "legacy-playground/examples/index.html"].includes(file) &&
        !/^(?:legacy-playground\/)?docs\/(?:[\w-]+\/)*[\w-]+\.html$/.test(file)
      ) throw new Error(`Unclassified HTML in generated site: ${file}`);

      const scriptHash = await approveStaticHtml(sourceFile, file);
      await copyWithOwner("app");
      for (const mount of mounts) addDocument(routes, `${mount}/${file}`, {
        kind: file === "index.html" ? "gallery" : "static",
        mount,
        path: `${mount}/${file}`,
        file: outputFile,
        scriptHash,
      });
    }
    if (expectedDemos.size || expectedAliases.size || expectedDocuments.size) {
      throw new Error(`Missing Phase 2 routes under /${versionDir}: ${[
        ...expectedDocuments,
        ...[...expectedDemos].map((demo) => `legacy-playground/examples/${demo}`),
        ...[...expectedAliases].map((demo) => `examples/${demo}`),
      ].join(", ")}`);
    }
    await buildSketchRevisions({
      directory, mounts, catalog, archiveEntries, lock, sourceRevisions, revisionIdsByMount, ...buildInfo,
    });
    editorDigests[versionDir || "."] = await guardOriginalEditor(
      path.join(output, "renderer", versionDir, "legacy-playground"),
    );
  }

  for (const [key, { source, owners }] of Object.entries(rootAssets)) {
    const file = key.slice(1);
    for (const owner of owners) {
      await copy(path.join(project, source), path.join(output, owner, file));
      assets[owner][key] = file;
    }
  }
  await fs.writeFile(path.join(output, "manifest.json"), JSON.stringify({
    versions, projects, catalog, routes, assets, editorDigests, attributionByMount, optionalGlsl: "absent",
    sourceRevisions, revisionIdsByMount,
  }, null, 2) + "\n");
}

const projects = [...new Set(["", "/triode", process.env.TRIODE_PHASE_TWO_MOUNT].filter((value) => value !== undefined))];
if (projects.some((project) => project && !/^\/[a-z\d][a-z\d-]*$/.test(project))) {
  throw new Error("TRIODE_PHASE_TWO_MOUNT must be an absolute project prefix such as /triode");
}
await fs.mkdir(path.dirname(output), { recursive: true });
const staging = await fs.mkdtemp(path.join(path.dirname(output), "phase-two-pack-"));
try {
  const source = path.join(staging, "source");
  const packageDir = path.join(staging, "package");
  await buildVersionedSite(source, { includeGlsl: false });
  await packageSite(source, packageDir, projects);
  const publishLock = output + ".publish";
  await fs.mkdir(publishLock);
  try {
    const previous = path.join(staging, "previous");
    const hasPrevious = await fs.rename(output, previous).then(() => true, (error) => {
      if (error.code !== "ENOENT") throw error;
      return false;
    });
    try {
      await fs.rename(packageDir, output);
    } catch (error) {
      if (hasPrevious) await fs.rename(previous, output);
      throw error;
    }
  } finally {
    await fs.rmdir(publishLock);
  }
  console.log(`Phase 2 local app and renderer packages: ${output}`);
} finally {
  await fs.rm(staging, { recursive: true, force: true });
}

import { editorExamples } from "../../site/playground-r3f/example-ports.js";
import {
  archiveRevision, projectSourceHref, sketchMetadata,
} from "../../site/playground-r3f/sketch-metadata.js";
import { threejsExampleSource } from "../../site/playground-r3f/threejs-source.js";

const repo = "https://github.com/kasparsj/triode";
const techniques = ["Geometry", "Textures", "Feedback", "Lines", "Points"];
const ids = new Set();
const orders = new Set();

for (const { id, label, gallery, code, params } of editorExamples) {
  if (typeof id !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) || id.startsWith("archive-") || ids.has(id)) {
    throw new Error(`Invalid or duplicate Playground preset ID: ${id}`);
  }
  if (typeof label !== "string" || !label || typeof code !== "string" || !code.trim() || !Array.isArray(params)
    || typeof gallery?.description !== "string" || !gallery.description || !techniques.includes(gallery.technique)
    || !Number.isFinite(gallery.order) || gallery.order < 0 || orders.has(gallery.order)) {
    throw new Error(`Invalid gallery metadata for Playground preset: ${id}`);
  }
  ids.add(id);
  orders.add(gallery.order);
}

const galleryPresets = [...editorExamples].sort((a, b) => a.gallery.order - b.gallery.order);
export const exampleCatalog = galleryPresets.map(sketchMetadata);

export function playgroundAttribution(sourceTreeUrl, archiveSources) {
  const archived = `${repo}/tree/${archiveRevision}`;
  const links = [
    repo,
    sourceTreeUrl,
    projectSourceHref(sourceTreeUrl, "LICENSE"),
    archived,
    projectSourceHref(archived, "LICENSE"),
    "https://creativecommons.org/licenses/by-nc-sa/4.0/",
  ];
  for (const { source, reference, hosted, componentGuide } of exampleCatalog) {
    if (source) links.push(projectSourceHref(sourceTreeUrl, source));
    if (reference) links.push(threejsExampleSource(reference));
    if (hosted) links.push(hosted);
    if (componentGuide) links.push(projectSourceHref(
      sourceTreeUrl, `site/playground-r3f/components/${componentGuide.source}`,
    ));
  }
  for (const source of archiveSources) {
    links.push(projectSourceHref(archived, `examples/${source}`));
    links.push(projectSourceHref(repo, `examples/${source}`));
  }
  return [...new Set(links.map((link) => {
    const url = new URL(link);
    if (url.protocol !== "https:" || url.username || url.password) {
      throw new Error("Playground attribution requires an HTTPS URL");
    }
    return url.href;
  }))];
}

// One pinned source can have more than one maintained interpretation.
const archiveAliases = {
  "points/dots.js": ["dots-storm-scroll-jsx", "dots-smear-jsx", "dots-dense-jsx", "single-dot-jsx"],
};

const archiveOnlyDetails = {
  "box.js": { label: "Box", technique: "Geometry", description: "A rotating cube with an animated shader texture." },
  "linestrip/thread.js": { label: "Linestrip Thread", technique: "Lines", description: "A dancing thread drawn from animated noise." },
};

export function archiveCatalog(manifest) {
  const sources = new Set(manifest);
  if (!sources.size || sources.size !== manifest.length) throw new Error("Missing or duplicate pinned example sources");
  const ports = new Map();
  for (const { archive, id } of exampleCatalog) {
    if (!archive) continue;
    if (!sources.has(archive)) throw new Error(`Unknown pinned example source for ${id}: ${archive}`);
    const aliases = ports.get(archive) ?? [];
    aliases.push(id);
    ports.set(archive, aliases);
  }
  for (const source of new Set([...ports.keys(), ...Object.keys(archiveAliases)])) {
    const actual = ports.get(source) ?? [];
    const expected = archiveAliases[source];
    if (expected ? actual.length !== expected.length || !expected.every((id) => actual.includes(id)) : actual.length > 1) {
      throw new Error(`Undeclared or stale aliases for pinned example source: ${source}`);
    }
  }

  const archiveOnly = manifest.filter((source) => !ports.has(source));
  if (archiveOnly.length !== Object.keys(archiveOnlyDetails).length) {
    throw new Error("Archive-only example metadata must match the pinned examples without maintained ports");
  }
  const archiveIds = new Set();
  return archiveOnly.map((source) => {
    // A double hyphen represents a directory separator. IDs don't depend on titles.
    const id = "archive-" + source.replace(/\.js$/, "").replaceAll("/", "--");
    const detail = archiveOnlyDetails[source];
    if (!detail || archiveIds.has(id) || !techniques.includes(detail.technique)) {
      throw new Error(`Invalid archive-only example metadata for ${source}`);
    }
    archiveIds.add(id);
    return {
      ...detail, id, archive: source, archiveOnly: true, source: `examples/${source}`,
      kind: "Archive", image: `assets/examples/${id}.webp`,
    };
  });
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

export function cardDestination(entry) {
  return entry.archiveOnly
    ? `archive/${entry.id}/index.html`
    : `playground/index.html?example=${encodeURIComponent(entry.id)}`;
}

export function readArchiveExampleSources(index) {
  return [...index.matchAll(/<p><code>([a-z0-9/-]+\.js)<\/code><\/p>/g)]
    .map((match) => match[1]);
}

export function renderExampleCards({ base = "", entries = exampleCatalog, sourceTreeUrl }) {
  return entries.map((entry) => `
    <article class="sketch-card" data-sketch="${escapeHtml(entry.id)}" data-technique="${escapeHtml(entry.technique)}"${entry.archiveOnly ? " data-archive-only" : ""}${sourceTreeUrl
      ? ` data-source="${escapeHtml(projectSourceHref(entry.archiveOnly ? `${repo}/tree/${archiveRevision}` : sourceTreeUrl, entry.source))}"`
      : ""}${entry.reference ? ` data-reference="${escapeHtml(threejsExampleSource(entry.reference))}"` : ""}${entry.referenceCredit ? ` data-reference-credit="${escapeHtml(entry.referenceCredit)}"` : ""}${entry.hosted ? ` data-hosted="${escapeHtml(entry.hosted)}"` : ""}>
      <a href="${base + cardDestination(entry)}" aria-labelledby="sketch-title-${escapeHtml(entry.id)}"${entry.reference ? ` aria-describedby="sketch-origin-${escapeHtml(entry.id)}"` : ""}>
        <img alt="" src="${escapeHtml(entry.hosted ? entry.image : base + entry.image)}" width="543" height="411" loading="lazy" decoding="async">
        <h2 id="sketch-title-${escapeHtml(entry.id)}">${escapeHtml(entry.label)}</h2>
        <p class="sketch-tags"${entry.reference ? ` id="sketch-origin-${escapeHtml(entry.id)}"` : ""}>${escapeHtml(entry.technique)} · ${entry.kind}${entry.reference
          ? ' <strong class="sketch-origin">Three.js adaptation</strong>'
          : ""}</p>
        <p class="sketch-description">${escapeHtml(entry.description)}</p>
        ${entry.hosted ? '<p class="sketch-tags">Triode Extensions · CC BY-NC-SA 4.0</p>' : ''}
      </a>
    </article>`).join("");
}

export function renderGallery({ entries, sourceTreeUrl }) {
  const filterButtons = [["", "All"], ...techniques.map((name) => [name, name]), ["Archive", "Archive"]]
    .map(([value, name]) => `<button type="button" class="sketch-filter" data-filter="${value}" aria-pressed="${!value}">${name}</button>`)
    .join("");
  return `
    <section id="sketch-library">
      <div class="gallery-heading">
        <div>
          <h1>Browse sketches</h1>
          <p class="gallery-intro">Explore live-coded visuals and open a sketch to see how it works.</p>
        </div>
        <a class="gallery-primary" href="playground/index.html?new=1" data-new-sketch>New sketch</a>
      </div>
      <div class="gallery-controls">
        <form class="sketch-search" role="search" aria-label="Gallery" action="index.html">
          <input type="search" name="q" aria-label="Search sketches" placeholder="Search sketches">
        </form>
        <div class="sketch-filters" role="group" aria-label="Filter sketches" hidden>${filterButtons}</div>
      </div>
      <p class="sketch-count" role="status">${entries.length} sketches</p>
      <div class="examples-grid">
        ${renderExampleCards({ entries, sourceTreeUrl })}
      </div>
      <div class="gallery-empty gallery-panel" hidden>
        <h2>No sketches found</h2>
        <p>Try a different title or technique, or clear your search.</p>
        <button class="gallery-secondary" type="button" data-clear-search>Clear search</button>
      </div>
      <a class="gallery-quiet gallery-archive-link" href="legacy-playground/examples/index.html">Browse original demos</a>
    </section>`;
}

export function renderExamplesCompatibility(entries) {
  return `
    <main class="gallery-page" id="main-content" tabindex="-1">
      <section id="examples-compatibility" hidden>
        ${entries.map((entry) => `<a data-sketch="${entry.id}" href="../${cardDestination(entry)}">${escapeHtml(entry.label)}</a>`).join("")}
      </section>
      <section class="gallery-unavailable">
        <h1 hidden>Sketch not found</h1>
        <a id="compatibility-gallery" class="gallery-secondary" href="../index.html">Browse sketches</a>
      </section>
    </main>`;
}

export function renderArchiveExample(entry) {
  const base = "../../";
  const original = base + "legacy-playground/examples/" + entry.archive.replace(/\.js$/, ".html");
  const sourceTreeUrl = `${repo}/tree/${archiveRevision}`;
  return `
    <main class="gallery-page archive-page" id="main-content" tabindex="-1">
      <a id="archive-gallery" class="gallery-quiet" href="${base}index.html">Back to gallery</a>
      <div class="gallery-heading">
        <div>
          <h1>${escapeHtml(entry.label)}</h1>
          <p class="gallery-intro">${escapeHtml(entry.description)}</p>
        </div>
        <a id="archive-original" class="gallery-secondary" href="${original}">Original</a>
      </div>
      <figure class="sketch-figure">
        <div class="sketch-stage" data-preview-state="still" aria-label="Archive preview">
          <img src="${base + entry.image}" alt="Captured frame from ${escapeHtml(entry.label)}" width="640" height="371">
        </div>
        <figcaption class="sketch-caption">
          <span class="sketch-preview-status" role="status">Captured frame</span>
          <button type="button" class="gallery-secondary" data-preview-action hidden>Play preview</button>
        </figcaption>
      </figure>
      <section class="gallery-panel archive-credits" aria-label="Sketch credits">
        <p>Original Triode demo · ${escapeHtml(entry.technique)}</p>
        <a href="${projectSourceHref(sourceTreeUrl, entry.source)}">Original source</a>
        <a href="${sourceTreeUrl}">Archive revision ${archiveRevision.slice(0, 7)}</a>
        <a href="${projectSourceHref(sourceTreeUrl, "LICENSE")}">AGPL-3.0-only</a>
      </section>
    </main>`;
}

import { editorExamples, mandelbrotSketchUrl, textureLayoutSketchUrl, waveformScopeSketchUrl } from "../../site/playground-r3f/example-ports.js";
import { threejsExampleSource } from "../../site/playground-r3f/threejs-source.js";

const archiveRevision = "d8a4d2c56928e287ae580e32d1c45dcb357a039c";
const repo = "https://github.com/kasparsj/triode";
const presets = new Map(
  editorExamples.map((preset) => [preset.id, preset]),
);
const techniques = ["Geometry", "Textures", "Feedback", "Lines", "Points"];
const entries = [
  ["textured-box-jsx", "Geometry", "Wrap a Hydra signal around a spinning JSX mesh.", "box-tex.js"],
  ["feedback-kaleid", "Feedback", "Fold a kaleidoscopic signal back into its own output."],
  ["mandelbrot", "Textures", "Explore the Mandelbrot set with live controls for iterations, zoom, and center."],
  ["texture-layout", "Textures", "Wrap an atlas of mirrored pixel tiles around a spinning box. Change the seed or grid density to rearrange the mosaic."],
  ["waveform-scope", "Feedback", "Blend two sine waves into a texture and let previous traces fade into a moving trail."],
  ["scene-texture-bridge-jsx", "Textures", "Use one scene's output as the texture for another scene."],
  ["line-loop-thread-jsx", "Lines", "Draw a thread through noise-driven positions and layer its trail.", "lineloop/thread.js"],
  ["torus-pulse-jsx", "Geometry", "Animate a textured ring with spin and rhythmic scaling."],
  ["points-trail-jsx", "Points", "Draw a field of moving cyan-to-violet points with feedback trails."],
  ["terrain-displacement-jsx", "Textures", "Use dots to color a plane and noise to shape its relief.", "tex-map.js"],
  ["terrain-component-pilot-jsx", "Textures", "Wire two terrain surfaces to shared Hydra inputs and feed the scene back into Hydra."],
  ["orbit-cluster-jsx", "Geometry", "Arrange lit spheres in a rotating cluster."],
  ["instanced-columns-jsx", "Geometry", "Use two noise fields to create a landscape of shaded instanced columns.", "box-instanced-grid.js"],
  ["column-field-rehearsal-jsx", "Geometry", "Compose two independently editable column fields, including a Hydra oscillator material."],
  ["stack-circle-jsx", "Geometry", "Stack unequal shapes by height or place them around a circle.", "cmp-stack.js"],
  ["bounded-noise-jsx", "Geometry", "Move 500 colored boxes through a bounded field of noise.", "cmp-noise.js"],
  ["noise-lines-jsx", "Lines", "Animate colored lines through a noise field.", "lines/noise.js"],
  ["kaleid-plane-jsx", "Textures", "Change a plane's kaleidoscope and modulation while the scene stays in view."],
  ["world-fog-lattice-jsx", "Geometry", "Use fog and lighting to give a rotating lattice depth."],
  ["dots-storm-jsx", "Points", "Animate a dense cloud of procedural dots."],
  ["repeat-plane-jsx", "Textures", "Tile a byte texture and mix in an oscillator."],
  ["squares-sky-jsx", "Points", "Scroll 500 squares positioned by independent X and Y textures.", "points/squares.js"],
  ["dots-storm-scroll-jsx", "Points", "Scroll a field of dots with noise on X and a random texture on Y.", "points/dots.js"],
  ["dots-noise-jsx", "Points", "Draw two axes of noise and fade the dots over time.", "points/noise.js"],
  ["grid-jsx", "Points", "Place square points on a gradient grid.", "points/grid.js"],
  ["noise-flow-jsx", "Points", "Orbit a translucent field of dots over green.", "points/noise-flow.js"],
  ["polygon-rings-jsx", "Lines", "Change a polygon into a harmonic ring of lines or dots.", "lineloop/lineloop.js"],
  ["shared-ring-jsx", "Lines", "Build a closed path and mark its corners from the same ordered samples."],
  ["sphere-rings-jsx", "Lines", "Arrange two families of rings around a sphere.", "lineloop/sphere.js"],
  ["drawing-mix-jsx", "Lines", "Add or layer a drawing over a triangle and noise.", "lines/lines.js"],
  ["dots-smear-jsx", "Points", "Smear a field of color with a slow fade.", "points/dots.js"],
  ["dots-dense-jsx", "Points", "Scroll one axis through a dense field of white dots.", "points/dots.js"],
  ["single-dot-jsx", "Points", "Layer a single large dot over a white background.", "points/dots.js"],
  ["afterimage-jsx", "Feedback", "Hold the bright edges of a rotating cube across frames."],
  ["render-to-texture-jsx", "Textures", "Render two tori once and wrap the live image around a grid of spheres."],
  ["geometry-colors-jsx", "Geometry", "Color geometry vertices from position and compare three ramps."],
  ["morph-targets-jsx", "Geometry", "Blend a subdivided box toward a sphere and a twisted box."],
  ["dashed-lines-jsx", "Lines", "Edit the dash and gap separately for a Hilbert curve and the cube edges."],
  ["points-waves-jsx", "Points", "Drive the height and size of round points with two crossing waves."],
  ["dynamic-instancing-jsx", "Geometry", "Animate a lattice of Suzanne heads with one shared geometry."],
  ["dynamic-water-geometry-jsx", "Geometry", "Edit the wave and navigate the moving water surface."],
  ["draw-range-jsx", "Lines", "Change link distance and neighbor limits while the particles move."],
  ["spline-extrusion-jsx", "Geometry", "Orbit a tube or ride along an open pipe or a closed knot."],
];

const componentGuides = {
  "draw-range-jsx": {
    source: "particle-links.jsx",
    section: "particlelinks",
    step: "Set Link distance to zero in the Playground, then raise it again. The links disappear and return while the particles keep moving.",
  },
  "instanced-columns-jsx": {
    source: "column-field.jsx",
    section: "columnfield",
    step: "Choose City as the Height rule in the Playground. Place the caret on renderScene and choose Run, or press Ctrl+Shift+Enter to run the full buffer.",
  },
  "column-field-rehearsal-jsx": {
    source: "column-field.jsx",
    section: "columnfield",
    step: "Change Ridge → Count in the Playground. Place the caret in the Ridge cue and choose Run or press Alt+Enter. Towers keeps playing.",
  },
};

export const exampleCatalog = entries.map(([id, technique, description, archive]) => {
  const { label, reference, referenceCredit } = presets.get(id) ?? {};
  if (!label || !techniques.includes(technique)) throw new Error(`Invalid gallery example: ${id}`);
  let source = reference
    ? `site/playground-r3f/threejs/${id.slice(0, -4)}.js`
    : id === "feedback-kaleid"
      ? "site/playground/examples.js"
      : "site/playground-r3f/example-ports.js";
  if (id === "terrain-component-pilot-jsx") source = "site/playground-r3f/components/terrain-surface.jsx";
  const hosted = {
    mandelbrot: mandelbrotSketchUrl,
    "texture-layout": textureLayoutSketchUrl,
    "waveform-scope": waveformScopeSketchUrl,
  }[id];
  return {
    id, label, technique, description, archive, source, reference, referenceCredit, hosted,
    componentGuide: componentGuides[id],
    kind: ["feedback-kaleid", "mandelbrot", "waveform-scope"].includes(id) ? "Hydra" : "JSX",
    image: hosted ? `${hosted}preview.webp` : `assets/examples/${id}.webp`,
  };
});

if (new Set(exampleCatalog.map(({ id }) => id)).size !== presets.size) {
  throw new Error("The gallery must cover every shipped Playground preset");
}

export const sketchSourceAssets = exampleCatalog.map(({ id }) => [
  `assets/sketch-source/${id}.txt`,
  presets.get(id).code.trimStart(),
]);

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

function sourceHref(sourceTreeUrl, source) {
  const tree = sourceTreeUrl.includes("/tree/")
    ? sourceTreeUrl.replace("/tree/", "/blob/")
    : `${sourceTreeUrl}/blob/main`;
  return `${tree}/${source}`;
}

export function renderExampleCards({ base = "", entries = exampleCatalog, sourceTreeUrl }) {
  return entries.map((entry) => `
    <article class="sketch-card" data-sketch="${escapeHtml(entry.id)}" data-technique="${escapeHtml(entry.technique)}"${sourceTreeUrl
      ? ` data-source="${escapeHtml(sourceHref(sourceTreeUrl, entry.source))}"`
      : ""}${entry.reference ? ` data-reference="${escapeHtml(threejsExampleSource(entry.reference))}"` : ""}${entry.referenceCredit ? ` data-reference-credit="${escapeHtml(entry.referenceCredit)}"` : ""}${entry.archive ? ` data-archive="${escapeHtml(entry.archive)}"` : ""}${entry.hosted ? ` data-hosted="${escapeHtml(entry.hosted)}"` : ""}${sourceTreeUrl && entry.componentGuide
      ? ` data-component-source="${escapeHtml(sourceHref(sourceTreeUrl, `site/playground-r3f/components/${entry.componentGuide.source}`))}" data-reproduction="${escapeHtml(entry.componentGuide.step)}" data-guide-section="${escapeHtml(entry.componentGuide.section)}"`
      : ""}>
      <a href="${base}examples/index.html?example=${encodeURIComponent(entry.id)}" aria-labelledby="sketch-title-${escapeHtml(entry.id)}"${entry.reference ? ` aria-describedby="sketch-origin-${escapeHtml(entry.id)}"` : ""}>
        <img alt="" src="${escapeHtml(entry.hosted ? entry.image : base + entry.image)}" width="543" height="411" loading="lazy" decoding="async">
        <h3 id="sketch-title-${escapeHtml(entry.id)}">${escapeHtml(entry.label)}</h3>
        <p class="sketch-tags"${entry.reference ? ` id="sketch-origin-${escapeHtml(entry.id)}"` : ""}>${escapeHtml(entry.technique)} · ${entry.kind}${entry.reference
          ? ' <strong class="sketch-origin">Three.js adaptation</strong>'
          : ""}</p>
        <p class="sketch-description">${escapeHtml(entry.description)}</p>
        ${entry.hosted ? '<p class="sketch-tags">Triode Extensions · CC BY-NC-SA 4.0</p>' : ''}
      </a>
    </article>`).join("");
}

export function renderExamples({ sourceTreeUrl }) {
  const filterButtons = [["", "All examples"], ...techniques.map((name) => [name, name])]
    .map(([value, name]) => `<button type="button" class="sketch-filter" data-filter="${value}" aria-pressed="${!value}">${value
      ? name
      : '<span class="sketch-filter-wide">All examples</span><span class="sketch-filter-short" aria-hidden="true">All</span>'}</button>`)
    .join("");
  return {
    styles: '<link rel="stylesheet" href="../assets/gallery.css"><link rel="stylesheet" href="../assets/live-presentation.css">',
    scripts: '<script type="module" src="../assets/gallery.js"></script>',
    content: `
      <main class="gallery-page" id="main-content" tabindex="-1">
        <section id="sketch-library">
          <h1 tabindex="-1">Examples</h1>
          <p class="gallery-intro">Find a sketch, see it run, and open the editable version in the Playground.</p>
          <div class="gallery-layout">
            <form class="sketch-search" role="search" aria-label="Examples" action="index.html">
              <input type="search" name="q" aria-label="Search sketches" placeholder="Search by title or technique">
              <span class="sketch-count" role="status">${exampleCatalog.length} sketches</span>
            </form>
            <div class="sketch-filters" hidden>
              <h2>Browse by technique</h2>
              <div class="sketch-filter-list" role="group" aria-label="Browse by technique">${filterButtons}</div>
            </div>
            <div class="examples-grid">
              ${renderExampleCards({ base: "../", sourceTreeUrl })}
            </div>
            <div class="gallery-empty gallery-panel" hidden>
              <h2>No sketches found</h2>
              <p>Try a different title or technique, or clear your search.</p>
              <button class="gallery-secondary" type="button" data-clear-search>Clear search</button>
            </div>
            <aside class="gallery-archive">
              <section class="gallery-panel">
                <h2>Original examples</h2>
                <p>Runs in the archived Triode gallery.</p>
                <a class="gallery-quiet" href="../legacy-playground/examples/index.html">Browse archive</a>
              </section>
            </aside>
          </div>
        </section>

        <section id="sketch-viewer" hidden>
          <a class="gallery-quiet sketch-back" href="index.html">Back to Examples</a>
          <div class="sketch-heading"><h1 tabindex="-1"></h1><p class="sketch-tags"></p></div>
          <div class="sketch-viewer-layout">
            <figure class="sketch-figure">
              <div class="sketch-stage" aria-label="Live preview">
                <img alt="" width="543" height="411">
                <div class="sketch-presentation-actions presentation-actions">
                  <button class="gallery-secondary" type="button" data-toggle-source
                    aria-controls="sketch-source" aria-pressed="true">Code</button>
                  <button class="gallery-secondary" type="button" data-exit-presentation>Exit fullscreen</button>
                </div>
                <pre id="sketch-source" class="sketch-source presentation-panel code-color" aria-label="Sketch source" tabindex="0" hidden></pre>
              </div>
              <figcaption class="sketch-caption">
                <span class="sketch-preview-status" role="status"></span>
                <button class="gallery-quiet" type="button" data-preview-action hidden>Play preview</button>
                <button class="gallery-quiet" type="button" data-enter-presentation>Fullscreen</button>
                <button class="gallery-quiet sketch-copy-wide" type="button" data-copy-link>Copy link</button>
                <span class="sketch-copy-status" role="status"></span>
              </figcaption>
            </figure>
            <section class="gallery-panel sketch-edit">
              <h2>Edit this sketch</h2>
              <p class="sketch-summary"></p>
              <div class="sketch-edit-actions">
                <a class="gallery-primary" data-editor-link target="_blank" rel="noopener"
                   aria-describedby="sketch-editor-note">Open in Playground</a>
                <span class="sketch-editor-note" id="sketch-editor-note">Opens in a new tab.</span>
                <button class="gallery-quiet sketch-copy-short" type="button" data-copy-link>Copy link</button>
                <button class="gallery-quiet" type="button" data-copy-cue hidden>Copy cue</button>
                <a class="gallery-quiet" data-component-source-link hidden>View component source</a>
                <span class="sketch-cue-status" data-copy-cue-status role="status"></span>
                <div class="sketch-attribution" hidden>
                  <p>Adapted from Three.js r157 · © 2010–2023 three.js authors<span data-reference-credit></span></p>
                  <a class="gallery-quiet" data-reference-link>Original Three.js source</a>
                  <a class="gallery-quiet" href="../assets/licenses/threejs-r157.txt">MIT license</a>
                </div>
                <p data-hosted-sketch hidden>
                  <a class="gallery-quiet" data-hosted-link>Triode Extensions</a>
                  <a class="gallery-quiet" href="https://creativecommons.org/licenses/by-nc-sa/4.0/">CC BY-NC-SA 4.0</a>
                </p>
              </div>
              <a class="gallery-quiet" data-source-link>View source</a>
            </section>
            <section class="gallery-panel sketch-learn">
              <h2>Learn how it works</h2>
              <p data-learning-step>Start with a Hydra signal and route it onto a Three.js scene.</p>
              <a class="gallery-quiet" data-learning-link href="../docs/getting-started/quickstart.html">Read the quickstart</a>
            </section>
            <section class="gallery-panel sketch-original" hidden>
              <h2>Original demo</h2>
              <p>Run the original demo from the <a href="${repo}/tree/${archiveRevision}">d8a4d2c archive</a>.</p>
              <div class="sketch-original-actions">
                <a class="gallery-quiet" data-archive-link>Open archived demo</a>
                <a class="gallery-quiet" data-archive-source data-revision-url="${repo}/blob/${archiveRevision}/examples/">Original source</a>
              </div>
            </section>
          </div>
        </section>

        <section class="gallery-unavailable" hidden>
          <h1 tabindex="-1">Sketch not found</h1>
          <p>Choose an available sketch from the Examples gallery.</p>
          <a class="gallery-secondary sketch-back" href="index.html">Back to Examples</a>
        </section>
      </main>`,
  };
}

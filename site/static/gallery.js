import { colorCode } from "./code-color.js";
import { mountPresentation } from "./live-presentation.js";

const library = document.querySelector("#sketch-library");
const viewer = document.querySelector("#sketch-viewer");
const unavailable = document.querySelector(".gallery-unavailable");
const cards = [...library.querySelectorAll(".sketch-card")];
const byId = new Map(cards.map((card) => [card.dataset.sketch, card]));
const search = library.querySelector(".sketch-search");
const input = search.elements.q;
const count = search.querySelector(".sketch-count");
const empty = library.querySelector(".gallery-empty");
const filters = [...library.querySelectorAll("[data-filter]")];
const backLinks = document.querySelectorAll(".sketch-back");
const stage = viewer.querySelector(".sketch-stage");
const still = stage.querySelector("img");
const previewStatus = viewer.querySelector(".sketch-preview-status");
const previewAction = viewer.querySelector("[data-preview-action]");
const enterPresentation = viewer.querySelector("[data-enter-presentation]");
const sourceToggle = stage.querySelector("[data-toggle-source]");
const source = stage.querySelector("#sketch-source");
const copyStatus = viewer.querySelector(".sketch-copy-status");
const copyCue = viewer.querySelector("[data-copy-cue]");
const copyCueStatus = viewer.querySelector("[data-copy-cue-status]");
const learningStep = viewer.querySelector("[data-learning-step]");
const learningLink = viewer.querySelector("[data-learning-link]");
const quickstartStep = learningStep.textContent;
const quickstartLink = { href: learningLink.getAttribute("href"), text: learningLink.textContent };
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const moduleUrl = new URL("../playground/gallery-stage.js", location.href);

let currentCard;
let rememberedCard;
let writeSearch;
let technique = "";
let previewState;
let generation = 0;
let live;
let retired = Promise.resolve();
let cleanupFailed = false;
let loading;
let stageModule;
let moduleFailures = 0;
let onScreen = false;
let allowMotion = !reducedMotion.matches;
let sourceRequest;
let cueRequest;
let cueText;

const presentation = mountPresentation(stage, enterPresentation, (active) => {
  sourceRequest?.abort();
  sourceRequest = undefined;
  source.hidden = !active;
  live?.setPresentation(active);
  if (active) {
    sourceToggle.setAttribute("aria-pressed", "true");
    void loadSource(currentCard.dataset.sketch);
    syncPreview();
  }
});

sourceToggle.addEventListener("click", () => {
  source.hidden = !source.hidden;
  sourceToggle.setAttribute("aria-pressed", String(!source.hidden));
});

async function fetchCue(id, signal) {
  const url = new URL(`./sketch-source/${encodeURIComponent(id)}.txt`, import.meta.url);
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error("Source unavailable");
  return response.text();
}

async function loadSource(id) {
  const request = new AbortController();
  sourceRequest = request;
  source.textContent = "Loading sketch source…";
  try {
    const text = await fetchCue(id, request.signal);
    if (!request.signal.aborted) colorCode(source, text);
  } catch {
    if (!request.signal.aborted) source.textContent = "Source unavailable. Use View source after exiting fullscreen.";
  }
}

function galleryUrl(example, includeBrowseState = true) {
  const url = new URL(location.href);
  url.pathname = new URL("index.html", location.href).pathname;
  const backend = url.searchParams.get("backend");
  url.search = "";
  if (backend === "webgl2") url.searchParams.set("backend", backend);
  url.hash = "";
  if (example) url.searchParams.set("example", example);
  if (includeBrowseState) {
    if (input.value.trim()) url.searchParams.set("q", input.value.trim());
    if (technique) url.searchParams.set("technique", technique.toLowerCase());
  }
  return url;
}

function filterCards() {
  const terms = input.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
  let matches = 0;
  for (const card of cards) {
    const haystack = card.textContent.toLowerCase();
    card.hidden = Boolean(technique && card.dataset.technique !== technique) ||
      !terms.every((term) => haystack.includes(term));
    if (!card.hidden) matches++;
    card.firstElementChild.href = galleryUrl(card.dataset.sketch);
  }
  for (const button of filters) button.setAttribute("aria-pressed", String(button.dataset.filter === technique));
  count.textContent = matches === 1 ? "1 sketch" : `${matches} sketches`;
  empty.hidden = matches !== 0;
}

function syncBrowseUrl() {
  clearTimeout(writeSearch);
  const url = galleryUrl();
  if (url.href !== location.href) history.replaceState(history.state, "", url);
}

function changeSearch() {
  filterCards();
  clearTimeout(writeSearch);
  writeSearch = setTimeout(syncBrowseUrl, 120);
}

function setPreview(state, text, action) {
  previewState = state;
  stage.dataset.previewState = state;
  // Even if a frame was mounted, show the stable still until publication.
  still.hidden = state === "playing";
  previewStatus.textContent = text;
  previewAction.hidden = !action;
  if (action) previewAction.textContent = action;
}

function showRefresh() {
  setPreview("refresh-required", "Live preview could not reset. Showing a still.", "Refresh page");
}

async function retireStage(active) {
  try {
    await active.stop();
  } catch {
    // Cleanup is uncertain. A fresh document is the safe recovery boundary.
    cleanupFailed = true;
    if (currentCard) showRefresh();
  }
}

function stopPreview() {
  generation++;
  loading = undefined;
  if (live) {
    retired = retireStage(live);
    live = undefined;
  }
}

function loadStage() {
  if (!stageModule) {
    const url = new URL(moduleUrl);
    // Browsers remember failed dynamic imports for the lifetime of a document.
    if (moduleFailures) url.searchParams.set("retry", moduleFailures);
    stageModule = import(url.href).catch((error) => {
      moduleFailures++;
      stageModule = undefined;
      throw error;
    });
  }
  return stageModule;
}

function failPreview(attempt) {
  if (attempt !== generation) return;
  stopPreview();
  setPreview("failed", "Live preview unavailable. Showing a still.", "Retry preview");
}

async function startPreview() {
  const attempt = ++generation;
  const id = currentCard.dataset.sketch;
  loading = attempt;
  setPreview("loading", "Loading live preview…");
  try {
    await retired;
    if (attempt !== generation || cleanupFailed) return;
    const module = await loadStage();
    if (attempt !== generation) return;
    live = module.mountGalleryStage(stage, id, () => failPreview(attempt));
    const output = await live.ready;
    if (attempt !== generation) return;
    setPreview("playing", output ? `Preview · ${output}` : "Live preview", "Pause preview");
  } catch {
    failPreview(attempt);
  } finally {
    if (loading === attempt) loading = undefined;
  }
}

function syncPreview() {
  if (!currentCard || previewState === "failed" || cleanupFailed) return;
  if (document.hidden || (!onScreen && !presentation.active) || !allowMotion) {
    if (loading || live) stopPreview();
    if (!allowMotion) setPreview("paused", "Showing a still.", "Play preview");
    else setPreview("paused", "Live preview paused.");
    return;
  }
  if (!loading && !live) void startPreview();
}

const visibility = new IntersectionObserver(([entry]) => {
  onScreen = entry.isIntersecting;
  syncPreview();
});

async function prepareCueCopy(id) {
  const request = new AbortController();
  cueRequest = request;
  try {
    const text = await fetchCue(id, request.signal);
    if (request.signal.aborted) return;
    cueText = text;
    copyCue.disabled = false;
  } catch {
    if (!request.signal.aborted) {
      copyCueStatus.textContent = "Cue unavailable. Open the Playground to copy it from the editor.";
    }
  }
}

function openViewer(card) {
  const title = card.querySelector("h3").textContent;
  const id = card.dataset.sketch;
  const archive = card.dataset.archive;
  const original = viewer.querySelector(".sketch-original");
  viewer.querySelector("h1").textContent = title;
  const tags = card.querySelector(".sketch-tags").cloneNode(true);
  viewer.querySelector(".sketch-tags").replaceChildren(...tags.childNodes);
  viewer.querySelector(".sketch-summary").textContent = card.querySelector(".sketch-description").textContent;
  const editor = new URL("../playground/index.html", location.href);
  editor.searchParams.set("example", id);
  if (new URLSearchParams(location.search).get("backend") === "webgl2") {
    editor.searchParams.set("backend", "webgl2");
  }
  viewer.querySelector("[data-editor-link]").href = editor.href;
  viewer.querySelector("[data-source-link]").href = card.dataset.source;
  const attribution = viewer.querySelector(".sketch-attribution");
  const { reference, referenceCredit, hosted, componentSource, reproduction, guideSection } = card.dataset;
  const componentSourceLink = viewer.querySelector("[data-component-source-link]");
  const hasComponentGuide = Boolean(componentSource);
  viewer.classList.toggle("has-component-guide", hasComponentGuide);
  copyCue.hidden = !hasComponentGuide;
  componentSourceLink.hidden = !hasComponentGuide;
  learningStep.textContent = reproduction ?? quickstartStep;
  if (hasComponentGuide) {
    componentSourceLink.href = componentSource;
    learningLink.href = `../docs/reference/playground-components.html#${guideSection}`;
    learningLink.textContent = "Read the Playground component reference";
    void prepareCueCopy(id);
  } else {
    componentSourceLink.removeAttribute("href");
    learningLink.href = quickstartLink.href;
    learningLink.textContent = quickstartLink.text;
  }
  const referenceLink = attribution.querySelector("[data-reference-link]");
  attribution.hidden = !reference;
  if (reference) referenceLink.href = reference;
  else referenceLink.removeAttribute("href");
  attribution.querySelector("span[data-reference-credit]").textContent = referenceCredit
    ? " · Original example by " + referenceCredit
    : "";
  const hostedCredit = viewer.querySelector("[data-hosted-sketch]");
  const hostedLink = hostedCredit.querySelector("[data-hosted-link]");
  hostedCredit.hidden = !hosted;
  if (hosted) hostedLink.href = hosted;
  else hostedLink.removeAttribute("href");
  if (archive) {
    viewer.querySelector("[data-archive-link]").href =
      `../legacy-playground/examples/${archive.replace(/\.js$/, ".html")}`;
    const source = viewer.querySelector("[data-archive-source]");
    source.href = source.dataset.revisionUrl + archive;
  }
  original.hidden = !archive;
  still.src = card.querySelector("img").src;
  still.alt = `Still from ${title}`;
  copyStatus.textContent = "";
  document.title = `${title} | Triode`;
  if (cleanupFailed) showRefresh();
  else setPreview("paused", "Showing a still.", allowMotion ? null : "Play preview");
  visibility.observe(stage);
}

function showRoute({ focus = false } = {}) {
  clearTimeout(writeSearch);
  cueRequest?.abort();
  cueRequest = undefined;
  cueText = undefined;
  copyCue.disabled = true;
  copyCueStatus.textContent = "";
  presentation.close(false);
  visibility.unobserve(stage);
  onScreen = false;
  stopPreview();
  allowMotion = !reducedMotion.matches;
  const params = new URLSearchParams(location.search);
  const id = params.get("example");
  input.value = params.get("q") || "";
  const filter = params.get("technique")?.toLowerCase();
  technique = filters.find((button) => button.dataset.filter.toLowerCase() === filter)?.dataset.filter || "";
  currentCard = byId.get(id);
  library.hidden = Boolean(id);
  viewer.hidden = !currentCard;
  unavailable.hidden = !id || Boolean(currentCard);
  for (const link of backLinks) link.href = galleryUrl();

  if (currentCard) {
    openViewer(currentCard);
    if (focus) viewer.querySelector("h1").focus();
  } else {
    filterCards();
    document.title = "Examples | Triode";
    if (focus) {
      const previous = byId.get(rememberedCard);
      const target = id ? unavailable.querySelector("h1") :
        previous && !previous.hidden ? previous.firstElementChild : library.querySelector("h1");
      target.focus();
    }
  }
}

function plainClick(event) {
  return event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
}

library.querySelector(".sketch-filters").hidden = false;
input.addEventListener("input", changeSearch);
search.addEventListener("submit", (event) => {
  event.preventDefault();
  syncBrowseUrl();
});
for (const button of filters) {
  button.addEventListener("click", () => {
    technique = button.dataset.filter;
    filterCards();
    syncBrowseUrl();
  });
}
library.querySelector("[data-clear-search]").addEventListener("click", () => {
  input.value = "";
  technique = "";
  filterCards();
  syncBrowseUrl();
  input.focus();
});
library.querySelector(".examples-grid").addEventListener("click", (event) => {
  const card = event.target.closest("[data-sketch]");
  if (!card || !plainClick(event)) return;
  event.preventDefault();
  syncBrowseUrl();
  rememberedCard = card.dataset.sketch;
  history.pushState({ fromGallery: true }, "", card.firstElementChild.href);
  window.scrollTo(0, 0);
  showRoute({ focus: true });
});
for (const link of backLinks) {
  link.addEventListener("click", (event) => {
    if (!plainClick(event)) return;
    event.preventDefault();
    if (history.state?.fromGallery) history.back();
    else {
      history.replaceState(history.state, "", link.href);
      showRoute({ focus: true });
    }
  });
}

for (const button of viewer.querySelectorAll("[data-copy-link]")) {
  button.addEventListener("click", async () => {
    const card = currentCard;
    const url = galleryUrl(card.dataset.sketch, false);
    try {
      await navigator.clipboard.writeText(url.href);
      if (card === currentCard) copyStatus.textContent = "Link copied.";
    } catch {
      if (card === currentCard) copyStatus.textContent = "Copy the link from the address bar.";
    }
  });
}
copyCue.addEventListener("click", async () => {
  const request = cueRequest;
  if (!request || request.signal.aborted || cueText === undefined) return;
  try {
    await navigator.clipboard.writeText(cueText);
    if (!request.signal.aborted) {
      copyCueStatus.textContent = "Cue copied. Open this example in the Playground, select all the editor text, and paste to replace it.";
    }
  } catch {
    if (!request.signal.aborted) {
      copyCueStatus.textContent = "Open the Playground to copy the cue from the editor.";
    }
  }
});
previewAction.addEventListener("click", () => {
  if (cleanupFailed) {
    location.reload();
    return;
  }
  allowMotion = previewState !== "playing";
  if (previewState === "failed") setPreview("paused", "Showing a still.");
  syncPreview();
});
reducedMotion.addEventListener("change", (query) => {
  allowMotion = !query.matches;
  syncPreview();
});
document.addEventListener("visibilitychange", syncPreview);
window.addEventListener("pagehide", stopPreview);
window.addEventListener("pageshow", syncPreview);
window.addEventListener("popstate", () => showRoute({ focus: true }));
showRoute();

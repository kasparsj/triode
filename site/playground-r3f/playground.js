import { DataUtils, Mesh } from 'three';
import { playgroundExamples as legacyExamples } from "../playground/examples.js";
import Triode from "../../src/triode-synth.js";
import { createSceneHost } from "./scene-host.jsx";
import { cueDestinations, cueParameterFootprints, cueRange } from "./cue-source.js";
import { cueErrorLocation, runCue } from "./cue-runner.js";
import { editorExamples } from "./example-ports.js";
import { audioBandHistory, createAudioBandControls } from "./audio-band-history.js";
import { cueError } from "./cue-bindings.js";
import { readComponentOverrides } from "./cue-parameters.js";
import { mountEditorPresentation } from "./editor-presentation.js";
import { galleryReturn } from "../static/gallery-navigation.js";
import {
  canonicalAppUrl, createPreviewCapture, createRendererBridge, draftKey, frameKey, packDraftUrl, privateOnEntry,
  reviewKey, reviewOnEntry, sameRevisionSnapshot, unpackDraftUrl,
} from "../static/phase-two-bridge.js";
import {
  configureMandelbrotZoom, connectMandelbrotNavigation, createMandelbrotLandmarks,
} from "./mandelbrot-navigation.js";
import { threejsExampleSource } from "./threejs-source.js";
import { archiveRevision, projectSourceHref, sketchMetadata } from "./sketch-metadata.js";

const defaultExample = editorExamples.find(({ id }) => id === "textured-box-jsx");
const newSketch = { label: "New sketch", id: "", code: "", params: [] };
const terrainPilotId = "terrain-component-pilot-jsx";
const trailHistoryExamples = new Set(["line-loop-thread-jsx", "dots-storm-jsx", "points-trail-jsx", terrainPilotId]);
const retainedCueExamples = new Set([terrainPilotId, "column-field-rehearsal-jsx", audioBandHistory.id]);
const archivedExamples = legacyExamples.filter((example) => !editorExamples.includes(example));
const playgroundExamples = [...editorExamples, ...archivedExamples];
const activeCues = new Set();
const listeners = new AbortController();
const listen = (target, type, handler) =>
  target.addEventListener(type, handler, { signal: listeners.signal });
let host, previousFrame, resizeObserver;
let stopping = false;
let rendererReady = false;
let rendererUnavailable = false;
let autoRunOnReady = false;
let revision = 0;
let invocation = 0;
let hasWorkingOutput = false;
let inspectedOutput;
let parameterScope;
let disconnectMandelbrot;
let audioBands;
let audioErrorInvocation = 0;
const controlSetters = new Map();

const URL_KEYS = Object.freeze({
  example: "example",
  code: "code",
  params: "params",
  newSketch: "new",
});
const FLOAT_EPSILON = 1e-9;
const DRAFT_ENTRY = "triodeDraftEntry";
const DRAFT_POSITION = "triodeDraftPosition";
const DRAFT_REVIEW = "triodeDraftReview";
const DRAFT_STORAGE_PREFIX = "triode:playground-draft:";
const draftBackups = new Map();
let draftEntry;
let draftPosition;
let shareDebounceId;
const compactView = window.matchMedia("(max-width: 720px)");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

const els = {
  main: document.querySelector(".playground-page"),
  exampleDetails: document.getElementById("example-details"),
  galleryNav: document.querySelector(".nav a[href='../index.html']"),
  exampleSelect: document.getElementById("example-select"),
  exampleAttribution: document.getElementById("example-attribution"),
  exampleCredit: document.getElementById("example-credit"),
  exampleUpstream: document.getElementById("example-upstream"),
  runButton: document.getElementById("run-btn"),
  runWholeSketch: document.getElementById("run-whole-sketch-btn"),
  resetButton: document.getElementById("reset-btn"),
  copyLinkButton: document.getElementById("copy-link-btn"),
  copySourceButton: document.getElementById("copy-source-btn"),
  legacyLink: document.getElementById("legacy-link"),
  glslArchiveLink: document.getElementById("glsl-archive-link"),
  retryButton: document.getElementById("retry-renderer-btn"),
  clearButton: document.getElementById("clear-scene-btn"),
  status: document.getElementById("status"),
  shareStatus: document.getElementById("share-status"),
  controls: document.getElementById("controls"),
  stageCaption: document.querySelector(".stage-caption"),
  code: document.getElementById("code-editor"),
  canvas: document.getElementById("playground-canvas"),
  fallback: document.getElementById("stage-fallback"),
  still: document.getElementById("stage-still"),
  fallbackLabel: document.getElementById("stage-fallback-label"),
  playPreview: document.getElementById("play-preview-btn"),
  error: document.getElementById("error"),
  errorHint: document.getElementById("cue-feedback-hint"),
  editorOutput: document.getElementById("editor-output-label"),
  stageOutput: document.getElementById("stage-output-label"),
  outputPicker: document.getElementById("inspect-output"),
  outputInspection: document.getElementById("output-inspection"),
  inspectionStatus: document.getElementById("inspection-status"),
  returnOutput: document.getElementById("return-authored-output"),
  jumpToCue: document.getElementById("jump-to-cue"),
};
const parameterStatus = document.createElement("p");
parameterStatus.id = "parameter-status";
parameterStatus.setAttribute("role", "status");
els.controls.after(parameterStatus);

const archiveUrl = new URL(els.legacyLink.href);
const glslArchiveUrl = els.glslArchiveLink ? new URL(els.glslArchiveLink.href) : null;
const sourceTreeUrl = document.getElementById("source-code-link").href;

const state = {
  runtime: null,
  rawCode: null,
  selectedExample: defaultExample,
  values: {},
  componentControls: [],
  scalarControls: [],
  legacyControls: [],
  legacyDraft: false,
  shareStatusTimeoutId: null,
  explicitCode: false,
  reviewBeforeRun: false,
  rawParams: null,
  locallyEdited: false,
  waitingForPlay: false,
};
const directAppUrl = canonicalAppUrl();
const phaseTwo = directAppUrl !== null;
const phaseTwoEntry = phaseTwo ? unpackDraftUrl(location.href) : null;
let privateSnapshot;
let previewRun;
const previewCapture = createPreviewCapture(els.canvas);
const bridge = createRendererBridge({
  snapshot: rendererSnapshot,
  savedRevision: revisionSnapshot,
  applySnapshot: applyPrivateSnapshot,
  capturePreview: (saved) => previewCapture.request(() => rendererReady && !state.runtime._lost &&
    !inspectedOutput && activeCues.size === 0 && sameRevisionSnapshot(previewRun, saved) &&
    sameRevisionSnapshot(revisionSnapshot(), saved)),
  restoreFocus: () => (frameNavigationFocus ?? els.exampleSelect).focus({ preventScroll: true }),
});
let frameNavigationFocus;
const directAppLink = phaseTwo && !bridge ? document.createElement("a") : null;

const asNumber = (value) => {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const isSameNumber = (left, right) => Math.abs(left - right) <= FLOAT_EPSILON;

const isMandelbrotViewParam = (name) =>
  state.selectedExample.id === "mandelbrot" && (name === "zoom" || name === "centerX" || name === "centerY");

const isSameParamNumber = (name, left, right) =>
  isMandelbrotViewParam(name) ? left === right : isSameNumber(left, right);

const canvasSize = () => {
  const { width, height } = document.querySelector("#stage-frame").getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  return [Math.max(1, Math.floor(width * dpr)), Math.max(1, Math.floor(height * dpr))];
};

const setStatus = (text, isError = false) => {
  els.status.textContent = text;
  els.status.dataset.state = isError ? "error" : "ok";
  if (state.runtime) {
    const label = state.runtime.isRenderingAll ? "" : state.runtime.output?.label;
    els.editorOutput.textContent = label || "";
    els.stageOutput.textContent = state.runtime.isRenderingAll ? "All outputs" : label ? "Output " + label : "";
  }
};

const clearError = () => {
  els.error.textContent = "";
  els.error.hidden = true;
  els.error.parentElement.hidden = true;
};

const showError = (message) => {
  els.error.textContent = (rendererUnavailable ? "Renderer unavailable · " : "Cue failed · ") + message;
  let hint = "Fix the cue, then Run again.";
  if (rendererUnavailable) {
    hint = "Your draft is still available. Reload the renderer to continue.";
  } else if (hasWorkingOutput) {
    hint = "Last working output retained. Fix the cue, then Run again.";
  }
  els.errorHint.textContent = hint;
  els.error.hidden = false;
  els.error.parentElement.hidden = false;
};

function refreshInspection() {
  const outputs = rendererReady ? host.availableOutputs() : [];
  if ([...els.outputPicker.options].slice(1).map(({ value }) => value).join() !== outputs.join()) {
    els.outputPicker.replaceChildren(new Option("Sketch output", ""),
      ...outputs.map((label) => new Option(label, label)));
  }
  if (inspectedOutput && !outputs.includes(inspectedOutput)) {
    host?.setInspectedOutput(null);
    inspectedOutput = undefined;
  }
  els.outputPicker.disabled = outputs.length === 0;
  els.outputPicker.value = inspectedOutput ?? "";
  els.outputInspection.hidden = !inspectedOutput;
  const producer = inspectedOutput && host.outputProducer(inspectedOutput, els.code.value);
  els.jumpToCue.disabled = !producer;
  const details = producer ? producer.name : "Producing cue unavailable for this source.";
  els.inspectionStatus.textContent = inspectedOutput
    ? ["Inspecting " + inspectedOutput, details].filter(Boolean).join(" · ") : "";
}

function inspectOutput(label) {
  if (!rendererReady || !host.setInspectedOutput(label || null)) return;
  inspectedOutput = label || undefined;
  refreshInspection();
}

const setShareStatus = (text, isError = false) => {
  if (!els.shareStatus) {
    return;
  }

  window.clearTimeout(state.shareStatusTimeoutId);
  els.shareStatus.textContent = text;
  els.shareStatus.dataset.state = isError ? "error" : "ok";
  if (text) {
    state.shareStatusTimeoutId = window.setTimeout(() => {
      els.shareStatus.textContent = "";
      delete els.shareStatus.dataset.state;
    }, 2400);
  }
};

const paramDescriptors = (example) => [...example.params, ...(example.legacyParams ?? [])];

const toParamState = (example) => {
  return paramDescriptors(example).reduce((acc, param) => {
    acc[param.name] = param.value;
    return acc;
  }, {});
};

const readUrlState = (search = phaseTwoEntry?.search ?? window.location.search) => {
  const query = new URLSearchParams(search);
  let paramOverrides = null;

  if (query.has(URL_KEYS.params)) {
    try {
      const parsed = JSON.parse(query.get(URL_KEYS.params) || "{}");
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        paramOverrides = parsed;
      }
    } catch (_error) {
      paramOverrides = null;
    }
  }

  return {
    exampleId: query.get(URL_KEYS.example),
    neutral: query.get(URL_KEYS.newSketch) === "1",
    hasCodeOverride: query.has(URL_KEYS.code),
    codeOverride: query.get(URL_KEYS.code) || "",
    paramOverrides,
    rawParams: query.get(URL_KEYS.params),
  };
};

const applyParamOverrides = (overrides) => {
  if (!overrides || typeof overrides !== "object") {
    return;
  }

  paramDescriptors(state.selectedExample).forEach((param) => {
    if (!Object.hasOwn(overrides, param.name)) {
      return;
    }
    const parsed = asNumber(overrides[param.name]);
    if (!param.options || param.options.some(({ value }) => value === parsed)) {
      state.values[param.name] = clamp(parsed, param.min, param.max);
    }
  });
};

const collectParamOverrides = () => {
  const overrides = Object.fromEntries(parameterScope?.componentOverrides ?? []);
  const legacy = state.legacyDraft ? state.selectedExample.legacyParams : state.legacyControls;
  for (const param of [...state.selectedExample.params, ...legacy, ...state.componentControls]) {
    const value = asNumber(state.values[param.name]);
    if (!isSameParamNumber(param.name, value, param.value)) {
      overrides[param.name] = value;
    }
  }
  return overrides;
};

const buildShareUrl = () => {
  const nextUrl = phaseTwo ? unpackDraftUrl(location.href) ?? new URL(location.href) : new URL(location.href);
  if (phaseTwo && !phaseTwoEntry) {
    nextUrl.searchParams.delete(draftKey);
    nextUrl.hash = "";
  }
  const query = new URLSearchParams(nextUrl.search);
  const codeValue = els.code.value;
  const defaultCode = state.selectedExample.code.trimStart();
  const paramOverrides = collectParamOverrides();

  if (state.selectedExample === newSketch) {
    query.set(URL_KEYS.newSketch, "1");
    query.delete(URL_KEYS.example);
  } else {
    query.delete(URL_KEYS.newSketch);
    query.set(URL_KEYS.example, state.selectedExample.id);
  }
  if (state.explicitCode || codeValue !== defaultCode || (phaseTwo && state.locallyEdited)) {
    query.set(URL_KEYS.code, state.rawCode ?? codeValue);
  } else {
    query.delete(URL_KEYS.code);
  }

  if (state.rawParams !== null) {
    query.set(URL_KEYS.params, state.rawParams);
  } else if (Object.keys(paramOverrides).length > 0) {
    query.set(URL_KEYS.params, JSON.stringify(paramOverrides));
  } else {
    query.delete(URL_KEYS.params);
  }

  nextUrl.search = query.toString();
  return nextUrl;
};

function revisionSnapshot() {
  const example = state.selectedExample;
  const source = state.rawCode ?? els.code.value;
  const pending = state.legacyDraft ? [] : parameterScope?.pendingComponentDefaults ?? [];
  const components = state.componentControls.map(({ selectedValue: _selectedValue, ...param }) => param);
  const parameterDefaults = [...state.scalarControls, ...state.legacyControls, ...components, ...pending];
  const values = new Map(parameterScope?.unregisteredValues);
  for (const [name, value] of parameterScope?.componentOverrides ?? []) {
    if (Number.isFinite(value)) values.set(name, value);
  }
  for (const { name, value } of parameterDefaults) {
    values.set(name, Object.hasOwn(state.values, name) ? state.values[name] : values.get(name) ?? value);
  }
  return {
    source,
    parameterDefaults,
    parameterValues: Object.fromEntries(values),
    preset: privateSnapshot?.preset ?? example.id,
    mode: null,
  };
}

function applyPrivateSnapshot(snapshot) {
  privateSnapshot = snapshot;
  loadExample(snapshot.preset, {
    neutral: true, hasCodeOverride: true, codeOverride: snapshot.source,
    reviewBeforeRun: true, syncShare: false,
  });
}

function rendererSnapshot() {
  if (!draftEntry) return null;
  if (privateOnEntry) {
    if (!privateSnapshot) return null;
    return {
      code: null, params: null, preset: privateSnapshot.preset || null, mode: null, hash: "",
      review: true, dirty: state.locallyEdited,
    };
  }
  const url = buildShareUrl();
  const query = url.searchParams;
  const code = query.get(URL_KEYS.code);
  const params = query.get(URL_KEYS.params);
  const dirty = state.locallyEdited || code !== null || params !== null;
  return {
    code, params, dirty, preset: query.get(URL_KEYS.example),
    mode: query.get("mode"), hash: url.hash,
    review: dirty || state.reviewBeforeRun,
  };
}

function syncDirectAppLink(url) {
  if (!directAppLink) return;
  directAppUrl.search = url.search;
  directAppUrl.searchParams.delete(frameKey);
  directAppUrl.searchParams.delete(reviewKey);
  directAppUrl.hash = url.hash;
  directAppLink.href = packDraftUrl(directAppUrl).href;
}

function requestFrameNavigation(target, destination) {
  frameNavigationFocus = target;
  bridge.navigate(destination);
}

function newDraftEntry() {
  return window.crypto.getRandomValues(new Uint32Array(4)).join("-");
}

function selectDraftEntry() {
  const entry = history.state;
  draftEntry = entry?.[DRAFT_ENTRY] ?? newDraftEntry();
  draftPosition = entry?.[DRAFT_POSITION] ?? 0;
  if (entry?.[DRAFT_ENTRY] !== draftEntry || entry?.[DRAFT_POSITION] !== draftPosition) {
    history.replaceState({ ...entry, [DRAFT_ENTRY]: draftEntry, [DRAFT_POSITION]: draftPosition }, "");
  }
}

function guardDraftExit(event) {
  if (checkpointDraft()) return;
  event.preventDefault();
  event.returnValue = true;
}

function rememberDraft(url, review = state.locallyEdited || state.reviewBeforeRun) {
  const backup = { href: url.href, review };
  draftBackups.set(draftEntry, backup);
  if (review) listen(window, "beforeunload", guardDraftExit);
  try {
    sessionStorage.setItem(DRAFT_STORAGE_PREFIX + draftEntry, JSON.stringify(backup));
    backup.persisted = true;
  } catch {
    // When storage is blocked, same-document history can still restore the in-memory backup.
  }
}

function forgetDraft() {
  window.removeEventListener("beforeunload", guardDraftExit);
  draftBackups.delete(draftEntry);
  try {
    sessionStorage.removeItem(DRAFT_STORAGE_PREFIX + draftEntry);
  } catch {
    // Storage is optional for normal URL synchronization.
  }
}

function replaceDraftUrl(url, reviewBeforeRun = false) {
  try {
    if (url.href !== location.href || (reviewBeforeRun && !history.state?.[DRAFT_REVIEW])) {
      const entry = reviewBeforeRun ? { ...history.state, [DRAFT_REVIEW]: true } : history.state;
      history.replaceState(entry, "", url);
    }
    if (url.href !== location.href || (reviewBeforeRun && !history.state?.[DRAFT_REVIEW])) {
      return false;
    }
    forgetDraft();
    return true;
  } catch {
    // Keep the entry backup when the browser defers or throttles history writes.
    return false;
  }
}

function flushPendingDraft() {
  window.clearTimeout(shareDebounceId);
  const pending = draftBackups.get(draftEntry);
  if (pending && history.state?.[DRAFT_ENTRY] === draftEntry) {
    replaceDraftUrl(new URL(pending.href), pending.review);
  }
}

function restoreDraft() {
  window.clearTimeout(shareDebounceId);
  selectDraftEntry();
  let saved = draftBackups.get(draftEntry);
  if (!saved) {
    try {
      const backup = sessionStorage.getItem(DRAFT_STORAGE_PREFIX + draftEntry);
      saved = backup?.startsWith("{") ? JSON.parse(backup) : backup && { href: backup, review: false };
    } catch {
      // The URL remains the authoritative share format.
    }
  }
  let url = phaseTwoEntry ?? new URL(location.href);
  let reviewBeforeRun = history.state?.[DRAFT_REVIEW] === true || (phaseTwo && (reviewOnEntry || !phaseTwoEntry));
  if (saved) {
    try {
      const candidate = new URL(saved.href);
      if (candidate.origin === url.origin && candidate.pathname === url.pathname) {
        url = candidate;
        reviewBeforeRun ||= saved.review;
        draftBackups.set(draftEntry, saved);
        replaceDraftUrl(url, reviewBeforeRun);
      } else {
        forgetDraft();
      }
    } catch {
      forgetDraft();
    }
  }
  const seed = readUrlState((phaseTwo ? unpackDraftUrl(url) ?? url : url).search);
  loadExample(seed.exampleId, {
    ...seed,
    syncShare: false,
    reviewBeforeRun,
  });
}

function restoreHistoryEntry() {
  const entry = history.state;
  if (entry?.[DRAFT_ENTRY] === draftEntry) return;
  const backup = draftBackups.get(draftEntry);
  const position = entry?.[DRAFT_POSITION];
  if (backup?.review && !backup.persisted && Number.isInteger(position) && position !== draftPosition) {
    // popstate fires after moving to the other entry. Return to the draft
    // without replacing its editor or discarding the in-memory backup.
    history.go(draftPosition - position);
    setShareStatus("Could not save this draft in history. Try again.", true);
    return;
  }
  restoreDraft();
}

function hasDraftChanges() {
  return state.locallyEdited || state.reviewBeforeRun || state.explicitCode || state.rawParams !== null
    || els.code.value !== state.selectedExample.code.trimStart()
    || Object.keys(collectParamOverrides()).length > 0;
}

function checkpointDraft() {
  if (!hasDraftChanges()) return true;
  window.clearTimeout(shareDebounceId);
  const url = buildShareUrl();
  const current = phaseTwo ? packDraftUrl(url) : url;
  rememberDraft(current, true);
  if (replaceDraftUrl(current, true)) return true;
  setShareStatus("Could not save this draft in history. Try again.", true);
  return false;
}

function openPreset(id, preserveDraft) {
  if (preserveDraft && !checkpointDraft()) return false;

  const url = new URL(location.href);
  url.searchParams.delete(URL_KEYS.code);
  url.searchParams.delete(URL_KEYS.params);
  const neutral = id === newSketch.id;
  url.searchParams.delete(neutral ? URL_KEYS.example : URL_KEYS.newSketch);
  url.searchParams.set(neutral ? URL_KEYS.newSketch : URL_KEYS.example, neutral ? "1" : id);
  const nextEntry = newDraftEntry();
  const nextPosition = draftPosition + 1;
  try {
    history.pushState({ [DRAFT_ENTRY]: nextEntry, [DRAFT_POSITION]: nextPosition }, "", url);
    if (history.state?.[DRAFT_ENTRY] !== nextEntry) throw new Error("History entry unavailable");
  } catch {
    setShareStatus("Could not open a new history entry. Your draft is still here.", true);
    return false;
  }
  draftEntry = nextEntry;
  draftPosition = nextPosition;
  setShareStatus("");
  loadExample(id, { neutral, syncShare: false });
  return true;
}

function choosePreset(event) {
  const id = event.target.value;
  const previous = state.selectedExample.id;
  if (id === previous) return;
  if (bridge) {
    els.exampleSelect.value = previous;
    requestFrameNavigation(els.exampleSelect, { kind: "current", preset: id || null, transfer: false });
    return;
  }
  const preserveDraft = hasDraftChanges();
  if (preserveDraft && !window.confirm("Switch sketches? You can return to this draft with Back.")) {
    els.exampleSelect.value = previous;
    return;
  }
  if (!openPreset(id, preserveDraft)) els.exampleSelect.value = previous;
}

function resetPreset() {
  const id = state.selectedExample.id;
  if (bridge) {
    requestFrameNavigation(els.resetButton, { kind: "current", preset: id || null, transfer: false });
    return;
  }
  if (hasDraftChanges()) openPreset(id, true);
  else loadExample(id, { neutral: state.selectedExample === newSketch });
}

const syncArchiveLink = (shareUrl) => {
  if (privateOnEntry) return;
  shareUrl ??= buildShareUrl();
  syncDirectAppLink(shareUrl);
  archiveUrl.search = shareUrl.search;
  archiveUrl.hash = shareUrl.hash;
  els.legacyLink.href = phaseTwo ? packDraftUrl(archiveUrl).href : archiveUrl.href;
  if (glslArchiveUrl && glslArchiveUrl.pathname.includes("/glsl-playground/playground/")) {
    glslArchiveUrl.search = shareUrl.search;
    glslArchiveUrl.hash = shareUrl.hash;
    els.glslArchiveLink.href = glslArchiveUrl.href;
  }
};

const queueShareSync = () => {
  if (privateOnEntry) {
    bridge?.publish();
    return;
  }
  const shareUrl = buildShareUrl();
  syncArchiveLink(shareUrl);
  if (bridge) {
    bridge.publish();
    return;
  }
  rememberDraft(phaseTwo ? packDraftUrl(shareUrl) : shareUrl);
  window.clearTimeout(shareDebounceId);
  shareDebounceId = window.setTimeout(flushPendingDraft, 160);
};

const copyShareLink = async () => {
  if (privateOnEntry) return;
  const shareUrl = buildShareUrl();
  rememberDraft(shareUrl);
  flushPendingDraft();
  try {
    await navigator.clipboard.writeText(shareUrl.href);
    setShareStatus("Link copied.");
  } catch (_error) {
    setShareStatus(shareUrl.href === location.href
      ? "Clipboard blocked. Copy from the address bar."
      : "Clipboard blocked. The draft link could not be copied.", true);
  }
};

async function copySource() {
  try {
    await navigator.clipboard.writeText(els.code.value);
    setShareStatus("Source copied.");
  } catch {
    setShareStatus("Clipboard blocked. Copy directly from the editor.", true);
  }
}

function syncGalleryLinks() {
  const galleryBase = phaseTwo && !bridge ? directAppUrl : location.href;
  const gallery = galleryReturn(new URL("../", galleryBase), new URLSearchParams(location.search));
  els.exampleDetails.href = gallery.href;
  if (els.galleryNav) els.galleryNav.href = gallery.href;
}

const createControl = (param) => {
  const wrapper = document.createElement("div");
  wrapper.className = "param-row";
  wrapper.dataset.parameter = param.name;
  wrapper.dataset.parameterLabel = param.instance ? param.instance + " " + param.label : param.label;
  if (param.control) wrapper.dataset.control = param.control;

  const label = document.createElement("label");
  const labelText = param.label + (param.unit ? " (" + param.unit + ")" : "");
  label.textContent = labelText;
  label.htmlFor = `param-${param.name}`;
  if (param.control) {
    const mode = document.createElement("span");
    mode.className = "param-mode";
    mode.textContent = param.live ? " · Live" : " · Requires Run";
    label.append(mode);
  }

  const setValue = (value) => {
    if (!Number.isFinite(value) || value < param.min || value > param.max ||
      isSameParamNumber(param.name, value, state.values[param.name])) return;
    if (!rendererReady) autoRunOnReady = false;
    revision++;
    state.locallyEdited = true;
    state.rawParams = null;
    state.values[param.name] = value;
    // Keep an explicit saved component value in sync with edits to its old control.
    const overrides = parameterScope?.componentOverrides;
    if (param.componentAlias && overrides?.has(param.componentAlias)) {
      overrides.set(param.componentAlias, value);
    }
    const live = rendererReady && host?.updateLiveParam(parameterScope, param.name, value);
    if (live && host.parameterStatus(parameterScope, param.name) === "live" &&
      els.status.dataset.state !== "error" && !els.status.textContent.startsWith("Preparing cue")) {
      setStatus("Parameters applied (live)");
    }
    queueShareSync();
    updateParameterStatus();
  };

  if (param.options) {
    const select = document.createElement("select");
    select.id = label.htmlFor;
    for (const { value, label } of param.options) select.append(new Option(label, value));
    select.value = String(state.values[param.name]);
    select.addEventListener("change", () => setValue(Number(select.value)));
    wrapper.append(label, select);
    return wrapper;
  }

  const slider = document.createElement("input");
  slider.type = "range";
  slider.id = `param-${param.name}`;
  slider.min = String(param.min);
  slider.max = String(param.max);
  slider.step = String(param.step);
  const exact = isMandelbrotViewParam(param.name);
  const zoom = exact && param.name === "zoom" ? configureMandelbrotZoom(slider, param) : undefined;
  if (exact) wrapper.dataset.precision = "exact";

  const number = document.createElement("input");
  number.type = "number";
  number.setAttribute("aria-label", labelText + " value");
  number.min = String(param.min);
  number.max = String(param.max);
  number.step = exact ? "any" : String(param.step);
  number.value = String(state.values[param.name]);

  const syncSlider = () => {
    const value = state.values[param.name];
    if (zoom) zoom.sync(value);
    else slider.value = String(value);
  };
  const updateTrack = () => {
    const min = Number(slider.min);
    const progress = (slider.valueAsNumber - min) / Math.max(Number(slider.max) - min, FLOAT_EPSILON);
    slider.style.setProperty("--progress", (100 * progress) + "%");
  };
  syncSlider();
  updateTrack();

  controlSetters.set(param.name, (value) => {
    setValue(value);
    number.value = String(state.values[param.name]);
    syncSlider();
    updateTrack();
  });

  slider.addEventListener("input", () => {
    setValue(zoom ? zoom.read() : slider.valueAsNumber);
    if (zoom) zoom.sync(state.values[param.name]);
    number.value = zoom ? String(state.values[param.name]) : slider.value;
    updateTrack();
  });

  number.addEventListener("input", () => {
    if (!number.validity.valid) return;
    // Firefox rounds valueAsNumber even when the input still holds the full value.
    setValue(exact ? Number.parseFloat(number.value) : number.valueAsNumber);
    syncSlider();
    updateTrack();
  });

  if (exact) {
    number.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      event.preventDefault();
      const value = state.values[param.name];
      const step = zoom ? Math.min(param.step, value * 0.05) : param.step;
      const direction = event.key === "ArrowUp" ? 1 : -1;
      controlSetters.get(param.name)(clamp(value + direction * step, param.min, param.max));
    });
  }

  number.addEventListener("blur", () => {
    number.value = String(state.values[param.name]);
  });

  wrapper.appendChild(label);
  wrapper.appendChild(slider);
  wrapper.appendChild(number);

  return wrapper;
};

const renderControls = () => {
  els.controls.replaceChildren();
  controlSetters.clear();
  if (state.selectedExample.id === "mandelbrot") {
    els.controls.append(createMandelbrotLandmarks(setMandelbrotView, "playground-quiet"));
  }
  [...state.scalarControls, ...state.legacyControls].forEach((param) => {
    els.controls.appendChild(createControl(param));
  });
  const instances = new Map();
  for (const param of state.componentControls) {
    if (!instances.has(param.identity)) {
      const fieldset = document.createElement("fieldset");
      fieldset.className = "params-component";
      fieldset.dataset.component = param.instance;
      const legend = document.createElement("legend");
      legend.textContent = `${param.instance} · ${param.output}`;
      fieldset.append(legend);
      els.controls.append(fieldset);
      instances.set(param.identity, { fieldset, groups: new Map() });
    }
    const { fieldset, groups } = instances.get(param.identity);
    if (!groups.has(param.group)) {
      const group = document.createElement("div");
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", param.group);
      const title = document.createElement("div");
      title.className = "params-component-group";
      title.textContent = param.group;
      group.append(title);
      fieldset.append(group);
      groups.set(param.group, group);
    }
    groups.get(param.group).append(createControl(param));
  }
  document.getElementById("no-parameters").hidden = els.controls.childElementCount > 0;
};

function setMandelbrotView(view) {
  for (const [name, value] of Object.entries(view)) controlSetters.get(name)(value);
}

function syncComponentControls(outputs, { wholeSource = false, pinDefaults = false } = {}) {
  const replaced = new Set(outputs);
  const previous = state.componentControls;
  const pinned = pinDefaults ? new Map(privateSnapshot.parameterDefaults.map((param) => [param.name, param])) : null;
  const published = new Map(host.componentControls(parameterScope)
    .filter((param) => replaced.has(param.output))
    .map((param) => {
      const saved = pinned?.get(param.name);
      // A Run applies added, changed, or removed defaults declared in code.
      const descriptor = saved && !saved.authoredDefault && !param.authoredDefault ? { ...param, ...saved } : param;
      return [param.name, descriptor];
    }));
  const next = [];
  for (const param of previous) {
    if (!wholeSource && !replaced.has(param.output)) next.push(param);
    else if (published.has(param.name)) {
      next.push(published.get(param.name));
      published.delete(param.name);
    }
  }
  next.push(...published.values());

  const pending = parameterScope.pendingComponentDefaults;
  const stillPending = wholeSource ? [] : pending.filter((param) => !replaced.has(param.output));
  parameterScope.pendingComponentDefaults = stillPending;
  const names = new Set(next.map((param) => param.name));
  // Pending defaults may describe component values carried by a legacy draft.
  // Only discard overrides for controls that were previously bound.
  for (const param of previous) {
    if ((wholeSource || replaced.has(param.output)) && !names.has(param.name)) {
      parameterScope.componentOverrides.delete(param.name);
    }
  }
  const schema = privateSnapshot
    ? privateSnapshot.parameterDefaults.filter((param) => param.componentAlias)
    : state.selectedExample.legacyParams;
  const legacy = schema?.filter(({ name, componentAlias }) =>
    host.parameterStatus(parameterScope, name) ||
    (state.legacyDraft && !next.some((control) => control.name === componentAlias))) ?? [];
  const legacyChanged = legacy.length !== state.legacyControls.length
    || legacy.some((param, i) => param !== state.legacyControls[i]);
  const changed = next.length !== previous.length || next.some((param, i) => param.name !== previous[i].name);
  const previousDefaults = new Map(previous.map(({ name, value }) => [name, value]));
  const defaultsChanged = next.some(({ name, value }) =>
    previousDefaults.has(name) && !isSameNumber(value, previousDefaults.get(name)));
  const overrideCount = parameterScope.componentOverrides.size;
  const consumedOverrides = overrideCount !== parameterScope.componentOverrideCount;
  if (consumedOverrides) parameterScope.componentOverrideCount = overrideCount;
  // Preserve the supplied JSON through registration. Existing legacy aliases
  // become component keys once those overrides are used by a published cue.
  const migrated = consumedOverrides && parameterScope.componentAliasesMigrated;
  if (migrated || (state.locallyEdited && (consumedOverrides || defaultsChanged))) state.rawParams = null;
  state.componentControls = next;
  state.legacyControls = legacy;
  if (changed) {
    for (const { name } of previous) if (!names.has(name)) delete state.values[name];
    for (const { name, selectedValue } of next) state.values[name] ??= selectedValue;
  }
  if (changed || legacyChanged || defaultsChanged) renderControls();
  if (changed || legacyChanged || consumedOverrides || defaultsChanged || stillPending.length !== pending.length) {
    queueShareSync();
  }
}

function updateSketchDetails(example) {
  const metadata = !privateOnEntry && editorExamples.includes(example) && sketchMetadata(example);
  const { hosted, source, archive, componentGuide } = metadata ?? {};
  const setLink = (id, href) => {
    const link = document.getElementById(id);
    link.hidden = !href;
    if (href) link.href = href;
    else link.removeAttribute("href");
  };
  const title = privateOnEntry ? "Private sketch" : example.label;
  document.title = title + " | Triode";
  document.getElementById("sketch-title").textContent = title;
  const description = document.getElementById("sketch-description");
  description.textContent = metadata?.description ?? "";
  description.hidden = !metadata?.description;
  setLink("sketch-source-link", source && projectSourceHref(sourceTreeUrl, source));
  setLink("sketch-license-link", source && projectSourceHref(sourceTreeUrl, "LICENSE"));
  setLink("hosted-sketch-link", hosted);
  document.getElementById("hosted-license-link").hidden = !hosted;
  setLink("archive-demo-link", archive && "../legacy-playground/examples/" + archive.replace(/\.js$/, ".html"));
  setLink("archive-source-link", archive && `https://github.com/kasparsj/triode/blob/${archiveRevision}/examples/${archive}`);
  setLink("component-source-link", componentGuide &&
    projectSourceHref(sourceTreeUrl, "site/playground-r3f/components/" + componentGuide.source));
  const guide = componentGuide ? "../docs/reference/playground-components.html#" + componentGuide.section
    : example.id === terrainPilotId ? "../docs/playground.html#terrain-component-pilot" : null;
  setLink("component-guide-link", guide);
  const reproduction = document.getElementById("component-reproduction");
  reproduction.textContent = componentGuide?.step ?? "";
  reproduction.hidden = !componentGuide;
  els.exampleAttribution.hidden = privateOnEntry || !example.reference;
  if (example.reference) els.exampleUpstream.href = threejsExampleSource(example.reference);
  else els.exampleUpstream.removeAttribute("href");
  els.exampleCredit.textContent = example.referenceCredit
    ? " · Original example by " + example.referenceCredit
    : "";
  return metadata;
}

function showFallback(message, showStill = false) {
  const example = state.selectedExample;
  const hasStill = showStill && state.previewImage && !state.explicitCode &&
    els.code.value === example.code.trimStart();
  els.fallbackLabel.textContent = hasStill ? "Still from " + example.label + " · " + message : message;
  els.still.hidden = !hasStill;
  if (hasStill) {
    els.still.alt = "Still from " + example.label;
    if (els.still.getAttribute("src") !== state.previewImage) els.still.src = state.previewImage;
  } else {
    els.still.removeAttribute("src");
  }
  els.fallback.hidden = false;
  els.canvas.setAttribute("aria-hidden", "true");
}

function hideFallback() {
  els.fallback.hidden = true;
  els.canvas.removeAttribute("aria-hidden");
}

const loadExample = (exampleId, options = {}) => {
  const {
    neutral = false,
    hasCodeOverride = false,
    codeOverride = "",
    paramOverrides = null,
    rawParams = null,
    reviewBeforeRun: restoredReview = false,
    syncShare = true,
  } = options;
  const requestedExample = playgroundExamples.find((example) => example.id === exampleId);
  let reviewBeforeRun = restoredReview;
  if (phaseTwo) {
    const query = phaseTwoEntry?.searchParams ?? new URLSearchParams(location.search);
    const startupKeys = new Set(["example", "return", "backend", "new", frameKey, reviewKey]);
    reviewBeforeRun ||= rawParams !== null || (exampleId !== null && !requestedExample) ||
      [...query.keys()].some((key) => !startupKeys.has(key));
  }
  // The original editor used its first preset as the parameter schema for code-only links.
  const nextExample = requestedExample ?? (neutral ? newSketch : hasCodeOverride ? legacyExamples[0] : defaultExample);
  // A blank draft starts a new graph. Preset switches retain the existing
  // lease rules for disjoint outputs that can finish before the new preset.
  if (nextExample === newSketch) {
    for (const lease of activeCues) lease.cancel();
    activeCues.clear();
    host?.resetOutputs();
  } else {
    for (const lease of parameterScope?.retainedCues ?? []) lease.cancel();
    host?.resetOutputInspection();
  }
  inspectedOutput = undefined;
  hasWorkingOutput = false;
  previewRun = undefined;
  if (audioBands) {
    audioBands.dispose();
    host?.retirePreset(audioBandHistory, state.runtime.s[0], audioBands.canvas);
  }
  audioBands = nextExample === audioBandHistory ? createAudioBandControls("playground-quiet") : undefined;
  if (audioBands) els.stageCaption.append(audioBands.controls);
  revision++;
  state.locallyEdited = false;
  state.explicitCode = hasCodeOverride;
  state.reviewBeforeRun = reviewBeforeRun;
  state.rawCode = hasCodeOverride ? codeOverride : null;
  state.rawParams = rawParams;
  state.selectedExample = nextExample;
  state.scalarControls = privateSnapshot
    ? privateSnapshot.parameterDefaults.filter((param) => !param.control && !param.componentAlias)
    : nextExample.params;
  state.values = privateSnapshot ? { ...privateSnapshot.parameterValues } : toParamState(nextExample);
  state.componentControls = privateSnapshot?.parameterDefaults.filter((param) => param.control) ?? [];
  state.legacyDraft = hasCodeOverride && Boolean(nextExample.usesLegacyControls?.(codeOverride));
  state.legacyControls = privateSnapshot
    ? privateSnapshot.parameterDefaults.filter((param) => param.componentAlias)
    : state.legacyDraft ? nextExample.legacyParams : [];
  const overrides = privateSnapshot?.parameterValues ??
    (nextExample.normalizeSavedControls?.(paramOverrides, state.legacyDraft) ?? paramOverrides);
  if (!privateSnapshot) applyParamOverrides(overrides);
  const componentOverrides = readComponentOverrides(overrides);
  const componentAliasesMigrated = !privateSnapshot && [...componentOverrides.keys()].some(key =>
    !Object.hasOwn(paramOverrides ?? {}, key));
  const retainedCues = retainedCueExamples.has(nextExample.id) ? new Set() : undefined;
  const descriptorNames = new Set([...state.scalarControls, ...state.legacyControls].map(({ name }) => name));
  const unregisteredValues = Object.entries(overrides ?? {}).filter(([name, value]) =>
    !componentOverrides.has(name) && !descriptorNames.has(name) && Number.isFinite(value));
  const pendingComponentDefaults = privateSnapshot ? [] : nextExample.componentDefaults ?? [];
  parameterScope = { values: state.values, initial: currentParams(), retainedCues, unregisteredValues, pendingComponentDefaults,
    componentOverrides, componentAliasesMigrated, componentOverrideCount: componentOverrides.size };
  els.code.value = hasCodeOverride
    ? codeOverride
    : nextExample.code.trimStart();
  els.code.readOnly = privateOnEntry && !privateSnapshot;
  updateHighlight();
  els.exampleSelect.value = nextExample.id;
  const metadata = updateSketchDetails(nextExample);
  state.previewImage = metadata && (metadata.hosted ? metadata.image : "../" + metadata.image);
  syncGalleryLinks();
  renderControls();
  refreshInspection();
  disconnectMandelbrot?.();
  disconnectMandelbrot = nextExample.id === "mandelbrot"
    && state.scalarControls.length
    ? connectMandelbrotNavigation(els.canvas, state.scalarControls, () => {
      const runtime = state.runtime;
      if (rendererReady && !runtime._lost && !runtime.isRenderingAll && runtime.output === runtime.o[0] &&
        host.parameterStatus(parameterScope, "zoom") === "live") return state.values;
    }, setMandelbrotView) : undefined;
  document.getElementById("mandelbrot-gestures").hidden = !disconnectMandelbrot;
  updateParameterStatus();
  els.legacyLink.hidden = privateOnEntry || (!archivedExamples.includes(nextExample) &&
    !(hasCodeOverride && legacyExamples.includes(nextExample)));
  if (syncShare) {
    queueShareSync();
  } else {
    syncArchiveLink();
  }
  bridge?.publish();
  const runnable = editorExamples.includes(nextExample);
  const draft = hasCodeOverride || (reviewBeforeRun && runnable);
  state.waitingForPlay = runnable && !draft && reducedMotion.matches;
  els.playPreview.hidden = !state.waitingForPlay;
  showInitialPreview(runnable, draft);
  const autoRun = runnable && !draft && !state.waitingForPlay;
  if (rendererReady) {
    if (autoRun) runSketch("buffer");
    else showLoadedStatus(draft);
  } else {
    autoRunOnReady = autoRun;
  }
};

function showInitialPreview(runnable, draft) {
  if (rendererUnavailable) showFallback("Live preview unavailable.", runnable && !draft);
  else if (state.waitingForPlay) showFallback("Select Play preview to start.", true);
  else if (state.selectedExample === newSketch && !els.code.value) showFallback("Write a cue in Code, then Run.");
  else if (draft) showFallback("Run to preview this draft.", true);
  else if (!runnable) showFallback("Open the legacy Playground to run the original sketch.");
  else showFallback("Starting live preview.", true);
}

function showLoadedStatus(draft) {
  invocation++;
  if (rendererUnavailable) return;
  clearError();
  setStatus(state.waitingForPlay ? "Preview paused."
    : state.selectedExample === newSketch && !els.code.value ? "New sketch ready."
    : draft ? "Shared sketch loaded. Run to apply it."
    : "Original sketch loaded. Open the legacy Playground to run it.");
}

function report(cause, range, source, { updateStatus = true } = {}) {
  previewRun = undefined;
  audioErrorInvocation = invocation;
  audioBands?.setAvailable(false);
  const error = cueError(cause, "Evaluation");
  if (updateStatus) setStatus(error.stage + ": " + error.message, true);
  const { name, line, column } = cueErrorLocation(cause, source, range);
  const details = [name, line && ("Line " + line + (column ? ", column " + column : ""))].filter(Boolean);
  showError([...details, error.message].join("\n"));
  if (error.stage === "Deformation") {
    updateParameterStatus();
    refreshInspection();
  }
}

function currentParams() {
  return Object.freeze({ ...state.values });
}

function updateParameterStatus() {
  const pending = [];
  for (const row of els.controls.querySelectorAll("[data-parameter]")) {
    const name = row.dataset.parameter;
    const status = rendererReady ? host?.parameterStatus(parameterScope, name) : undefined;
    const untracked = isSameParamNumber(name, parameterScope.initial[name], state.values[name]) ? "applied" : "pending";
    row.dataset.parameterState = status ?? untracked;
    if (row.dataset.parameterState === "pending") pending.push(row.dataset.parameterLabel);
  }
  parameterStatus.textContent = pending.length ? `Parameters pending. Run to apply ${pending.join(", ")}.` : "";
}

async function runSketch(gesture, event) {
  if (!rendererReady || state.runtime._lost || (privateOnEntry && !privateSnapshot)) return;
  const source = els.code.value;
  if (phaseTwo && !event?.isTrusted &&
    (event || state.locallyEdited || state.explicitCode || state.reviewBeforeRun ||
      !editorExamples.includes(state.selectedExample) || source !== state.selectedExample.code.trimStart())) return;
  const range = cueRange(source, els.code.selectionStart, els.code.selectionEnd, gesture);
  if (!range || !source.slice(...range).trim()) return;
  previewRun = undefined;
  state.waitingForPlay = false;
  els.playPreview.hidden = true;
  const params = currentParams();
  const paramOwner = parameterScope;
  const reads = new Set();
  const computedParamReads = new Map();
  const values = new Proxy(params, {
    get(target, name) {
      if (Object.hasOwn(target, name)) reads.add(name);
      return target[name];
    },
  });
  const sourceRevision = revision;
  const attempt = ++invocation;
  const example = state.selectedExample;
  const activeAudio = audioBands;
  const entry = draftEntry;
  const preset = editorExamples.includes(example) ? example : undefined;
  const wholeSource = range[0] === 0 && range[1] === source.length;
  const pinDefaults = privateSnapshot?.source === (state.rawCode ?? source);
  const isPreset = preset && wholeSource &&
    (source === preset.code.trimStart() || source === preset.previousCode?.trimStart());
  const { retainedCues } = paramOwner;
  let lease;
  clearError();
  setStatus("Preparing cue");
  els.status.dataset.sourceRevision = sourceRevision;
  els.status.dataset.range = range.join(":");
  try {
    let presetDestinations = [];
    if (!isPreset && preset && (wholeSource || retainedCues)) {
      // Independent cues keep ownership of their stock destinations.
      const stockSource = preset.code.trimStart();
      presetDestinations = [...cueDestinations(stockSource, [0, stockSource.length], "buffer")];
    }
    const recordKey = (site, key) => {
      if ((key !== null && typeof key === "object") || typeof key === "function") {
        // The property access will coerce this value. Avoid running its code twice.
        computedParamReads.set(site, null);
      } else if (computedParamReads.get(site) !== null) {
        const name = typeof key === "symbol" ? key : String(key);
        if (Object.hasOwn(params, name)) {
          if (!computedParamReads.has(site)) computedParamReads.set(site, new Set());
          computedParamReads.get(site).add(name);
        }
      }
      return key;
    };
    const { id, outputs } = await runCue(host, {
      source, range, gesture, trackProducers: true,
      prepare(destinations, admitted) {
        lease = admitted;
        activeCues.add(lease);
        retainedCues?.add(lease);
        const parameterPlan = cueParameterFootprints(source, range, destinations);
        return {
          parameterPlan,
          bindings: {
            params: values, [parameterPlan.recorder]: recordKey,
            ...(activeAudio && { audioBandCanvas: activeAudio.canvas }),
          },
          options: {
            preset, presetDestinations: isPreset ? [...destinations] : presetDestinations, reportOutputs: true,
            replacePreset: isPreset, keepPreset: Boolean(retainedCues), params, paramScope: paramOwner,
            paramFootprints: parameterPlan.footprints, paramReads: reads, computedParamReads, draftEntry: entry,
            resetTrailHistory: isPreset && trailHistoryExamples.has(example.id),
          },
        };
      },
    });
    if (!rendererReady) return;
    refreshInspection();
    if (entry !== draftEntry || parameterScope !== paramOwner) return;
    syncComponentControls(outputs, { wholeSource, pinDefaults });
    updateParameterStatus();
    if (activeAudio && activeAudio === audioBands) {
      // Disjoint cues can commit after a newer cue updates the editor status.
      if (state.runtime.s[0].src !== activeAudio.canvas) activeAudio.setAvailable(false);
      else if (attempt > audioErrorInvocation) activeAudio.setAvailable(true);
    }
    hasWorkingOutput = true;
    hideFallback();
    if (attempt !== invocation) return;
    if (privateSnapshot && wholeSource && sourceRevision === revision) {
      const displayed = state.runtime.isRenderingAll ? host.availableOutputs() : [state.runtime.output.label];
      if (displayed.length && displayed.every((output) => outputs.includes(output))) previewRun = revisionSnapshot();
    }
    setStatus("Scene committed (" + id + ")");
  } catch (error) {
    if (attempt === invocation) {
      report(error, range, source);
      if (!hasWorkingOutput) showFallback("Live preview unavailable.", true);
    }
    else if (activeAudio && activeAudio === audioBands) {
      const cancellation = lease?.signal.reason;
      if (!cancellation || (error !== cancellation && error?.cause !== cancellation)) {
        report(error, range, source, { updateStatus: false });
      }
    }
  } finally {
    retainedCues?.delete(lease);
    activeCues.delete(lease);
  }
}

function tick(now) {
  state.runtime.tick(previousFrame === undefined ? 16 : now - previousFrame);
  previousFrame = now;
  if (state.runtime.timeSinceLastUpdate === 0) previewCapture.frame();
}

async function shutdown() {
  if (stopping) return;
  stopping = true;
  rendererReady = false;
  invocation++;
  flushPendingDraft();
  listeners.abort();
  audioBands?.dispose();
  audioBands = undefined;
  disconnectMandelbrot?.();
  resizeObserver?.disconnect();
  clearTimeout(state.shareStatusTimeoutId);
  for (const control of els.main.querySelectorAll("button:not([data-playground-panel]), select, textarea, input")) {
    control.disabled = true;
  }
  await state.runtime?.renderer.setAnimationLoop(null);
  await host?.shutdown();
  clearError();
  setStatus("Shut down");
}

function applyPanel(panel) {
  els.main.dataset.panel = panel;
  const tabbed = compactView.matches && !els.main.hasAttribute("data-presentation");
  for (const button of panelButtons) {
    const active = button.dataset.playgroundPanel === panel;
    button.setAttribute("aria-selected", String(active));
    button.tabIndex = active ? 0 : -1;
    const region = document.getElementById(button.getAttribute("aria-controls"));
    region.inert = tabbed && !active;
    if (tabbed) {
      region.setAttribute("role", "tabpanel");
      region.setAttribute("aria-labelledby", button.id);
    } else {
      region.removeAttribute("role");
      region.removeAttribute("aria-labelledby");
    }
  }
}

const panelButtons = [...els.main.querySelectorAll("[data-playground-panel]")];
const editorPresentation = mountEditorPresentation(els.main, () => applyPanel(els.main.dataset.panel));
const { updateHighlight } = editorPresentation;
for (const [index, button] of panelButtons.entries()) {
  const select = (tab) => editorPresentation.preserveScroll(() => applyPanel(tab.dataset.playgroundPanel));
  button.addEventListener("click", () => select(button));
  button.addEventListener("keydown", (event) => {
    let target;
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") target = panelButtons[1 - index];
    else if (event.key === "Home") target = panelButtons[0];
    else if (event.key === "End") target = panelButtons.at(-1);
    else return;
    event.preventDefault();
    select(target);
    target.focus();
  });
}
for (const button of els.main.querySelectorAll("[data-playground-layout]")) {
  button.addEventListener("click", () => {
    editorPresentation.preserveScroll(() => { els.main.dataset.layout = button.dataset.playgroundLayout; });
    for (const option of els.main.querySelectorAll("[data-playground-layout]")) {
      option.setAttribute("aria-pressed", String(option === button));
    }
  });
}
compactView.addEventListener("change", () => {
  const editing = document.getElementById("playground-code").contains(document.activeElement);
  applyPanel(compactView.matches && editing ? "code" : els.main.dataset.panel);
});
applyPanel(els.main.dataset.panel);

async function initialize() {
  if (phaseTwo) els.copyLinkButton.hidden = true;
  if (privateOnEntry && els.glslArchiveLink) els.glslArchiveLink.hidden = true;
  if (directAppLink) {
    directAppLink.className = "playground-quiet";
    directAppLink.textContent = "Open in Triode";
    els.main.prepend(directAppLink);
  }
  els.exampleSelect.append(new Option(newSketch.label, newSketch.id));
  for (const [label, examples] of [
    ["Playground", editorExamples.filter(({ reference }) => !reference)],
    ["Three.js adaptations", editorExamples.filter(({ reference }) => reference)],
    ["Original sketches", archivedExamples],
  ]) {
    const group = document.createElement("optgroup");
    group.label = label;
    for (const example of examples) group.append(new Option(example.label, example.id));
    els.exampleSelect.append(group);
  }

  listen(window, "pagehide", (event) => {
    if (bridge) return void shutdown();
    if (state.locallyEdited || state.reviewBeforeRun) checkpointDraft();
    else flushPendingDraft();
    audioBands?.stop();
    if (!event.persisted) void shutdown();
  });
  document.addEventListener("click", (event) => {
    const link = event.target.closest("a[href]");
    if (!link || event.defaultPrevented || event.button !== 0 ||
      event.metaKey || event.ctrlKey || event.altKey || event.shiftKey ||
      (link.target && link.target !== "_self") || link.hasAttribute("download")) return;
    if (link.matches('.skip-link[href="#main-content"]')) {
      event.preventDefault();
      els.main.focus();
      return;
    }
    if (bridge && (link.origin !== location.origin ||
      link.getAttribute("href") === "../assets/licenses/threejs-r157.txt")) {
      event.preventDefault();
      bridge.showAttribution(link.href);
      return;
    }
    if (bridge && link.origin === location.origin) {
      event.preventDefault();
      frameNavigationFocus = link;
      if (link === els.legacyLink) {
        requestFrameNavigation(link, { kind: "original", preset: null, transfer: true });
      } else {
        bridge.openLink(new URL(link.href));
      }
      return;
    }
    if (state.locallyEdited || state.reviewBeforeRun) {
      if (!checkpointDraft()) event.preventDefault();
    } else {
      flushPendingDraft();
    }
  }, { capture: true, signal: listeners.signal });
  if (!bridge) listen(window, "popstate", restoreHistoryEntry);
  listen(els.exampleSelect, "change", choosePreset);
  listen(els.runButton, "click", (event) => runSketch("block", event));
  els.runWholeSketch.hidden = !privateOnEntry;
  listen(els.runWholeSketch, "click", (event) => runSketch("buffer", event));
  listen(els.resetButton, "click", resetPreset);
  listen(els.copyLinkButton, "click", copyShareLink);
  listen(els.copySourceButton, "click", copySource);
  listen(els.outputPicker, "change", () => inspectOutput(els.outputPicker.value));
  listen(els.returnOutput, "click", () => {
    inspectOutput("");
    els.outputPicker.focus({ preventScroll: true });
  });
  listen(els.jumpToCue, "click", () => {
    const producer = inspectedOutput && host?.outputProducer(inspectedOutput, els.code.value);
    if (!producer) return;
    applyPanel("code");
    editorPresentation.revealRange(producer.range);
  });
  listen(els.playPreview, "click", (event) => {
    const fullscreen = els.main.querySelector("[data-enter-presentation]");
    fullscreen.focus({ preventScroll: true });
    void runSketch("buffer", event);
  });
  listen(els.code, "input", () => {
    if (!rendererReady && els.code.value !== state.selectedExample.code.trimStart()) autoRunOnReady = false;
    revision++;
    state.locallyEdited = true;
    state.explicitCode ||= state.selectedExample === newSketch;
    state.rawCode = null;
    state.legacyDraft = Boolean(state.selectedExample.usesLegacyControls?.(els.code.value));
    queueShareSync();
    refreshInspection();
    if (rendererUnavailable) showFallback("Live preview unavailable.", true);
    else if (!hasWorkingOutput) {
      state.waitingForPlay = false;
      els.playPreview.hidden = true;
      showInitialPreview(editorExamples.includes(state.selectedExample), true);
    }
  });
  listen(els.code, "keydown", (event) => {
    if (event.key !== "Enter") return;
    const gesture = event.altKey ? "block" : event.ctrlKey ? (event.shiftKey ? "buffer" : "line") : null;
    if (!gesture) return;
    event.preventDefault();
    runSketch(gesture, event);
  });
  listen(els.clearButton, "click", async () => {
    if (!rendererReady || state.runtime._lost) return;
    previewRun = undefined;
    const output = document.querySelector("#scene-output").value;
    const entry = draftEntry;
    const attempt = ++invocation;
    try {
      const id = await host.clear(state.runtime.synth[output]);
      if (!rendererReady) return;
      refreshInspection();
      if (entry !== draftEntry) return;
      hasWorkingOutput = host.availableOutputs().length > 0;
      if (attempt === invocation) {
        clearError();
        setStatus("Scene cleared (" + id + ")");
      }
      syncComponentControls([output]);
      updateParameterStatus();
    } catch (error) {
      if (attempt === invocation) report(error);
    }
  });
  listen(document.querySelector("#shutdown-btn"), "click", shutdown);
  listen(els.retryButton, "click", () => {
    if (bridge) {
      requestFrameNavigation(els.retryButton, { kind: "retry" });
      return;
    }
    if ((state.locallyEdited || state.reviewBeforeRun) && !checkpointDraft()) return;
    window.location.reload();
  });
  listen(els.still, "error", () => {
    els.still.hidden = true;
    els.fallbackLabel.textContent = "Still image unavailable.";
  });

  if (bridge) {
    draftEntry = newDraftEntry();
    const seed = privateOnEntry ? { exampleId: null, neutral: true } : readUrlState();
    loadExample(seed.exampleId, { ...seed, syncShare: false, reviewBeforeRun: privateOnEntry || reviewOnEntry || !phaseTwoEntry });
  } else {
    restoreDraft();
  }
  const recover = (error) => {
    if (stopping) return;
    invocation++;
    rendererReady = false;
    rendererUnavailable = true;
    updateParameterStatus();
    void state.runtime?.renderer.setAnimationLoop(null);
    els.retryButton.hidden = false;
    els.runButton.disabled = true;
    els.runWholeSketch.disabled = true;
    els.clearButton.disabled = true;
    els.playPreview.hidden = true;
    showFallback("Live preview unavailable.", true);
    refreshInspection();
    report(error);
  };

  try {
    const [width, height] = canvasSize();
    Object.assign(els.canvas, { width, height });
    const forceWebGL = new URLSearchParams(location.search).get("backend") === "webgl2";
    const runtime = await Triode.create({
      canvas: els.canvas, width, height, detectAudio: false, makeGlobal: false, autoLoop: false, forceWebGL,
      onError: (error) => error.stage === "Device" ? recover(error) : report(error),
    });
    if (stopping) {
      runtime.dispose();
      return;
    }
    state.runtime = runtime;
    if (rendererUnavailable) {
      runtime.dispose();
      return;
    }

    const sceneHost = await createSceneHost(runtime, report);
    if (stopping || rendererUnavailable) {
      await sceneHost.shutdown();
      return;
    }
    host = sceneHost;
    resizeObserver = new ResizeObserver(() => host.resize(...canvasSize()));
    resizeObserver.observe(document.querySelector("#stage-frame"));
    listen(window, "resize", () => host.resize(...canvasSize()));
    window.observeTriodePlayground?.(runtime, host, () => runtime.renderer.getAnimationLoop(), { DataUtils, Mesh });
    await runtime.renderer.setAnimationLoop(tick);
    if (stopping || rendererUnavailable) return;

    rendererReady = true;
    els.runButton.disabled = false;
    els.runWholeSketch.disabled = false;
    els.clearButton.disabled = false;
    els.playPreview.disabled = false;
    refreshInspection();
    const runnable = editorExamples.includes(state.selectedExample);
    if (autoRunOnReady) runSketch("buffer");
    else if (state.waitingForPlay || state.explicitCode || state.reviewBeforeRun || !runnable) {
      showLoadedStatus(state.explicitCode || (runnable && state.reviewBeforeRun));
    } else {
      setStatus("Draft ready. Run to apply it.");
    }
  } catch (error) {
    recover(cueError(error, "Startup"));
    resizeObserver?.disconnect();
    if (host) await host.shutdown();
    else state.runtime?.dispose();
  }
}

initialize().catch(report);

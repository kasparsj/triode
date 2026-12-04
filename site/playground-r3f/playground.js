import { DataUtils, Mesh } from 'three';
import { playgroundExamples as legacyExamples } from "../playground/examples.js";
import Triode from "../../src/triode-synth.js";
import { createSceneHost } from "./scene-host.jsx";
import { cueDestinations, cueLocation, cueParameterFootprints, cueRange } from "./cue-source.js";
import { runCue } from "./cue-runner.js";
import { editorExamples } from "./example-ports.js";
import { audioBandHistory, createAudioBandControls } from "./audio-band-history.js";
import { cueError } from "./cue-bindings.js";
import { readComponentOverrides } from "./cue-parameters.js";
import { mountEditorPresentation } from "./editor-presentation.js";
import {
  configureMandelbrotZoom, connectMandelbrotNavigation, createMandelbrotLandmarks,
} from "./mandelbrot-navigation.js";
import { threejsExampleSource } from "./threejs-source.js";

const defaultExample = editorExamples.find(({ id }) => id === "textured-box-jsx");
const terrainPilotId = "terrain-component-pilot-jsx";
const trailHistoryExamples = new Set(["line-loop-thread-jsx", "dots-storm-jsx", "points-trail-jsx", terrainPilotId]);
const retainedCueExamples = new Set([terrainPilotId, "column-field-rehearsal-jsx", audioBandHistory.id]);
const archivedExamples = legacyExamples.filter((example) => !editorExamples.includes(example));
const playgroundExamples = [...editorExamples, ...archivedExamples];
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
let parameterScope;
let disconnectMandelbrot;
let audioBands;
let audioErrorInvocation = 0;
const controlSetters = new Map();

const URL_KEYS = Object.freeze({
  example: "example",
  code: "code",
  params: "params",
});
const FLOAT_EPSILON = 1e-9;
const DRAFT_ENTRY = "triodeDraftEntry";
const DRAFT_REVIEW = "triodeDraftReview";
const DRAFT_STORAGE_PREFIX = "triode:playground-draft:";
const draftBackups = new Map();
let draftEntry;
let shareDebounceId;
const compactView = window.matchMedia("(max-width: 720px)");

const els = {
  main: document.querySelector(".playground-page"),
  exampleDetails: document.getElementById("example-details"),
  exampleSelect: document.getElementById("example-select"),
  exampleAttribution: document.getElementById("example-attribution"),
  exampleCredit: document.getElementById("example-credit"),
  exampleUpstream: document.getElementById("example-upstream"),
  runButton: document.getElementById("run-btn"),
  resetButton: document.getElementById("reset-btn"),
  copyLinkButton: document.getElementById("copy-link-btn"),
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
  error: document.getElementById("error"),
  errorHint: document.getElementById("cue-feedback-hint"),
  editorOutput: document.getElementById("editor-output-label"),
  stageOutput: document.getElementById("stage-output-label"),
};
const parameterStatus = document.createElement("p");
parameterStatus.id = "parameter-status";
parameterStatus.setAttribute("role", "status");
els.controls.after(parameterStatus);

const archiveUrl = new URL(els.legacyLink.href);
const glslArchiveUrl = els.glslArchiveLink ? new URL(els.glslArchiveLink.href) : null;

const state = {
  runtime: null,
  rawCode: null,
  selectedExample: defaultExample,
  values: {},
  componentControls: [],
  legacyControls: [],
  legacyDraft: false,
  shareStatusTimeoutId: null,
  explicitCode: false,
  reviewBeforeRun: false,
  rawParams: null,
};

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
    els.stageOutput.textContent = label ? "Output " + label : "";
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

const readUrlState = (search = window.location.search) => {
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
    if (!(param.name in overrides)) {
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
  const nextUrl = new URL(window.location.href);
  const query = new URLSearchParams(nextUrl.search);
  const codeValue = els.code.value;
  const defaultCode = state.selectedExample.code.trimStart();
  const paramOverrides = collectParamOverrides();

  query.set(URL_KEYS.example, state.selectedExample.id);
  if (state.explicitCode || codeValue !== defaultCode) {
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

function newDraftEntry() {
  return window.crypto.getRandomValues(new Uint32Array(4)).join("-");
}

function selectDraftEntry() {
  draftEntry = history.state?.[DRAFT_ENTRY];
  if (!draftEntry) {
    draftEntry = newDraftEntry();
    history.replaceState({ ...history.state, [DRAFT_ENTRY]: draftEntry }, "");
  }
}

function rememberDraft(url) {
  draftBackups.set(draftEntry, url.href);
  try {
    sessionStorage.setItem(DRAFT_STORAGE_PREFIX + draftEntry, url.href);
  } catch {
    // When storage is blocked, same-document history can still restore the in-memory backup.
  }
}

function forgetDraft() {
  draftBackups.delete(draftEntry);
  try {
    sessionStorage.removeItem(DRAFT_STORAGE_PREFIX + draftEntry);
  } catch {
    // Storage is optional for normal URL synchronization.
  }
}

function replaceDraftUrl(url, reviewBeforeRun = false) {
  try {
    if (url.href !== location.href || reviewBeforeRun) {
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
    replaceDraftUrl(new URL(pending));
  }
}

function restoreDraft() {
  window.clearTimeout(shareDebounceId);
  selectDraftEntry();
  let saved = draftBackups.get(draftEntry);
  if (!saved) {
    try {
      saved = sessionStorage.getItem(DRAFT_STORAGE_PREFIX + draftEntry);
    } catch {
      // The URL remains the authoritative share format.
    }
  }
  let url = new URL(location.href);
  if (saved) {
    try {
      const candidate = new URL(saved);
      if (candidate.origin === url.origin && candidate.pathname === url.pathname) {
        url = candidate;
        draftBackups.set(draftEntry, url.href);
        replaceDraftUrl(url);
      } else {
        forgetDraft();
      }
    } catch {
      forgetDraft();
    }
  }
  const seed = readUrlState(url.search);
  loadExample(seed.exampleId, {
    ...seed,
    syncShare: false,
    reviewBeforeRun: history.state?.[DRAFT_REVIEW] === true,
  });
}

function hasDraftChanges() {
  return state.explicitCode || state.rawParams !== null
    || els.code.value !== state.selectedExample.code.trimStart()
    || Object.keys(collectParamOverrides()).length > 0;
}

function openPreset(id, preserveDraft) {
  if (preserveDraft) {
    window.clearTimeout(shareDebounceId);
    const current = buildShareUrl();
    rememberDraft(current);
    if (!replaceDraftUrl(current, true)) {
      setShareStatus("Could not save this draft in history. Try again.", true);
      return false;
    }
  } else {
    flushPendingDraft();
  }

  const url = new URL(location.href);
  url.searchParams.delete(URL_KEYS.code);
  url.searchParams.delete(URL_KEYS.params);
  url.searchParams.set(URL_KEYS.example, id);
  const nextEntry = newDraftEntry();
  try {
    history.pushState({ [DRAFT_ENTRY]: nextEntry }, "", url);
    if (history.state?.[DRAFT_ENTRY] !== nextEntry) throw new Error("History entry unavailable");
  } catch {
    setShareStatus("Could not open a new history entry. Your draft is still here.", true);
    return false;
  }
  draftEntry = nextEntry;
  setShareStatus("");
  loadExample(id, { syncShare: false });
  return true;
}

function choosePreset(event) {
  const id = event.target.value;
  const previous = state.selectedExample.id;
  if (id === previous) return;
  const preserveDraft = hasDraftChanges();
  if (preserveDraft && !window.confirm("Switch sketches? You can return to this draft with Back.")) {
    els.exampleSelect.value = previous;
    return;
  }
  if (!openPreset(id, preserveDraft)) els.exampleSelect.value = previous;
}

function resetPreset() {
  const id = state.selectedExample.id;
  if (hasDraftChanges()) openPreset(id, true);
  else loadExample(id);
}

const syncArchiveLink = (shareUrl = buildShareUrl()) => {
  archiveUrl.search = shareUrl.search;
  els.legacyLink.href = archiveUrl.href;
  if (glslArchiveUrl) {
    glslArchiveUrl.search = shareUrl.search;
    els.glslArchiveLink.href = glslArchiveUrl.href;
  }
};

const queueShareSync = () => {
  const shareUrl = buildShareUrl();
  syncArchiveLink(shareUrl);
  rememberDraft(shareUrl);
  window.clearTimeout(shareDebounceId);
  shareDebounceId = window.setTimeout(flushPendingDraft, 160);
};

const copyShareLink = async () => {
  const shareUrl = buildShareUrl();
  rememberDraft(shareUrl);
  flushPendingDraft();
  try {
    if (
      !navigator.clipboard ||
      typeof navigator.clipboard.writeText !== "function"
    ) {
      throw new Error("Clipboard API unavailable");
    }
    await navigator.clipboard.writeText(shareUrl.href);
    setShareStatus("Link copied.");
  } catch (_error) {
    setShareStatus("Clipboard blocked. Copy from the address bar.", true);
  }
};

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
  [...state.selectedExample.params, ...state.legacyControls].forEach((param) => {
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
};

function setMandelbrotView(view) {
  for (const [name, value] of Object.entries(view)) controlSetters.get(name)(value);
}

function syncComponentControls() {
  const next = host.componentControls(parameterScope);
  const legacy = state.selectedExample.legacyParams?.filter(({ name, componentAlias }) =>
    host.parameterStatus(parameterScope, name) ||
    (state.legacyDraft && !next.some((control) => control.name === componentAlias))) ?? [];
  const legacyChanged = legacy.length !== state.legacyControls.length
    || legacy.some((param, i) => param !== state.legacyControls[i]);
  const previous = state.componentControls;
  const changed = next.length !== previous.length || next.some((param, i) => param.name !== previous[i].name);
  const previousDefaults = new Map(previous.map(({ name, value }) => [name, value]));
  const defaultsChanged = next.some(({ name, value }) =>
    previousDefaults.has(name) && !isSameNumber(value, previousDefaults.get(name)));
  const overrideCount = parameterScope.componentOverrides.size;
  const consumedOverrides = overrideCount !== parameterScope.componentOverrideCount;
  if (consumedOverrides) parameterScope.componentOverrideCount = overrideCount;
  if (consumedOverrides || defaultsChanged) state.rawParams = null;
  state.componentControls = next;
  state.legacyControls = legacy;
  if (changed) {
    const names = new Set(next.map(param => param.name));
    for (const { name } of previous) if (!names.has(name)) delete state.values[name];
    for (const { name, selectedValue } of next) state.values[name] ??= selectedValue;
  }
  if (changed || legacyChanged) renderControls();
  if (changed || legacyChanged || consumedOverrides || defaultsChanged) queueShareSync();
}

const loadExample = (exampleId, options = {}) => {
  const {
    hasCodeOverride = false,
    codeOverride = "",
    paramOverrides = null,
    rawParams = null,
    reviewBeforeRun = false,
    syncShare = true,
  } = options;
  const requestedExample = playgroundExamples.find((example) => example.id === exampleId);
  // The original editor used its first preset as the parameter schema for code-only links.
  const nextExample = requestedExample ?? (hasCodeOverride ? legacyExamples[0] : defaultExample);
  for (const lease of parameterScope?.retainedCues ?? []) lease.cancel();
  if (audioBands) {
    audioBands.dispose();
    host?.retirePreset(audioBandHistory, state.runtime.s[0], audioBands.canvas);
  }
  audioBands = nextExample === audioBandHistory ? createAudioBandControls("playground-quiet") : undefined;
  if (audioBands) els.stageCaption.append(audioBands.controls);
  revision++;
  state.explicitCode = hasCodeOverride;
  state.reviewBeforeRun = reviewBeforeRun;
  state.rawCode = hasCodeOverride ? codeOverride : null;
  state.rawParams = rawParams;
  state.selectedExample = nextExample;
  state.values = toParamState(nextExample);
  state.componentControls = [];
  state.legacyDraft = hasCodeOverride && Boolean(nextExample.usesLegacyControls?.(codeOverride));
  state.legacyControls = state.legacyDraft ? nextExample.legacyParams : [];
  const overrides = nextExample.normalizeSavedControls?.(paramOverrides, state.legacyDraft) ?? paramOverrides;
  applyParamOverrides(overrides);
  const componentOverrides = readComponentOverrides(overrides);
  const retainedCues = retainedCueExamples.has(nextExample.id) ? new Set() : undefined;
  parameterScope = { values: state.values, initial: currentParams(), retainedCues,
    componentOverrides, componentOverrideCount: componentOverrides.size };
  els.code.value = hasCodeOverride
    ? codeOverride
    : nextExample.code.trimStart();
  updateHighlight();
  els.exampleSelect.value = nextExample.id;
  els.exampleDetails.href = editorExamples.includes(nextExample)
    ? "../examples/index.html?example=" + encodeURIComponent(nextExample.id)
    : "../legacy-playground/examples/index.html";
  els.exampleAttribution.hidden = !nextExample.reference;
  if (nextExample.reference) {
    els.exampleUpstream.href = threejsExampleSource(nextExample.reference);
  } else {
    els.exampleUpstream.removeAttribute("href");
  }
  els.exampleCredit.textContent = nextExample.referenceCredit
    ? " · Original example by " + nextExample.referenceCredit
    : "";
  renderControls();
  disconnectMandelbrot?.();
  disconnectMandelbrot = nextExample.id === "mandelbrot"
    ? connectMandelbrotNavigation(els.canvas, nextExample.params, () => {
      const runtime = state.runtime;
      if (rendererReady && !runtime._lost && !runtime.isRenderingAll && runtime.output === runtime.o[0] &&
        host.parameterStatus(parameterScope, "zoom") === "live") return state.values;
    }, setMandelbrotView) : undefined;
  document.getElementById("mandelbrot-gestures").hidden = !disconnectMandelbrot;
  updateParameterStatus();
  els.legacyLink.hidden = !archivedExamples.includes(nextExample) &&
    !(hasCodeOverride && legacyExamples.includes(nextExample));
  if (syncShare) {
    queueShareSync();
  } else {
    syncArchiveLink();
  }
  const runnable = editorExamples.includes(nextExample);
  const draft = hasCodeOverride || (reviewBeforeRun && runnable);
  const autoRun = runnable && !draft;
  if (rendererReady) {
    if (autoRun) runSketch("buffer");
    else showLoadedStatus(draft);
  } else {
    autoRunOnReady = autoRun;
  }
};

function showLoadedStatus(draft) {
  invocation++;
  clearError();
  setStatus(draft ? "Shared sketch loaded. Run to apply it."
    : "Original sketch loaded. Open the legacy Playground to run it.");
}

function report(cause, range, source, initiatingRevision, { updateStatus = true } = {}) {
  audioErrorInvocation = invocation;
  audioBands?.setAvailable(false);
  const error = cueError(cause, "Evaluation");
  if (updateStatus) setStatus(error.stage + ": " + error.message, true);
  const location = range ? cueLocation(source, range[0]) + " · Draft " + initiatingRevision + "\n" : "";
  showError(location + error.message);
  if (error.stage === "Deformation") updateParameterStatus();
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

async function runSketch(gesture) {
  if (!rendererReady || state.runtime._lost) return;
  const source = els.code.value;
  const range = cueRange(source, els.code.selectionStart, els.code.selectionEnd, gesture);
  if (!range || !source.slice(...range).trim()) return;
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
    const id = await runCue(host, {
      source, range, gesture,
      prepare(destinations, admitted) {
        lease = admitted;
        retainedCues?.add(lease);
        const parameterPlan = cueParameterFootprints(source, range, destinations);
        return {
          parameterPlan,
          bindings: {
            params: values, [parameterPlan.recorder]: recordKey,
            ...(activeAudio && { audioBandCanvas: activeAudio.canvas }),
          },
          options: {
            preset, presetDestinations: isPreset ? [...destinations] : presetDestinations,
            replacePreset: isPreset, keepPreset: Boolean(retainedCues), params, paramScope: paramOwner,
            paramFootprints: parameterPlan.footprints, paramReads: reads, computedParamReads, draftEntry: entry,
            resetTrailHistory: isPreset && trailHistoryExamples.has(example.id),
          },
        };
      },
    });
    syncComponentControls();
    updateParameterStatus();
    if (activeAudio && activeAudio === audioBands) {
      // Disjoint cues can commit after a newer cue updates the editor status.
      if (state.runtime.s[0].src !== activeAudio.canvas) activeAudio.setAvailable(false);
      else if (attempt > audioErrorInvocation) activeAudio.setAvailable(true);
    }
    if (attempt !== invocation) return;
    hasWorkingOutput = true;
    setStatus("Scene committed (" + id + ")");
  } catch (error) {
    if (attempt === invocation) report(error, range, source, sourceRevision);
    else if (activeAudio && activeAudio === audioBands) {
      const cancellation = lease?.signal.reason;
      if (!cancellation || (error !== cancellation && error?.cause !== cancellation)) {
        report(error, range, source, sourceRevision, { updateStatus: false });
      }
    }
  } finally {
    retainedCues?.delete(lease);
  }
}

function tick(now) {
  state.runtime.tick(previousFrame === undefined ? 16 : now - previousFrame);
  previousFrame = now;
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
  for (const button of els.main.querySelectorAll("[data-playground-panel]")) {
    button.setAttribute("aria-pressed", String(button.dataset.playgroundPanel === panel));
  }
  const hideInactive = compactView.matches && !els.main.hasAttribute("data-presentation");
  document.getElementById("playground-code").inert = hideInactive && panel !== "code";
  document.getElementById("playground-preview").inert = hideInactive && panel !== "preview";
}

for (const button of els.main.querySelectorAll("[data-playground-panel]")) {
  button.addEventListener("click", () => applyPanel(button.dataset.playgroundPanel));
}
compactView.addEventListener("change", () => applyPanel(els.main.dataset.panel));
const updateHighlight = mountEditorPresentation(els.main, () => applyPanel(els.main.dataset.panel));
applyPanel(els.main.dataset.panel);

async function initialize() {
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
    flushPendingDraft();
    audioBands?.stop();
    if (!event.persisted) void shutdown();
  });
  document.addEventListener("click", (event) => {
    if (event.target.closest("a[href]")) flushPendingDraft();
  }, { capture: true, signal: listeners.signal });
  listen(window, "popstate", () => {
    if (history.state?.[DRAFT_ENTRY] !== draftEntry) restoreDraft();
  });
  listen(els.exampleSelect, "change", choosePreset);
  listen(els.runButton, "click", () => runSketch("block"));
  listen(els.resetButton, "click", resetPreset);
  listen(els.copyLinkButton, "click", copyShareLink);
  listen(els.code, "input", () => {
    if (!rendererReady && els.code.value !== state.selectedExample.code.trimStart()) autoRunOnReady = false;
    revision++;
    state.explicitCode = false;
    state.rawCode = null;
    state.legacyDraft = Boolean(state.selectedExample.usesLegacyControls?.(els.code.value));
    queueShareSync();
  });
  listen(els.code, "keydown", (event) => {
    if (event.key !== "Enter") return;
    const gesture = event.altKey ? "block" : event.ctrlKey ? (event.shiftKey ? "buffer" : "line") : null;
    if (!gesture) return;
    event.preventDefault();
    runSketch(gesture);
  });
  listen(els.clearButton, "click", async () => {
    if (!rendererReady || state.runtime._lost) return;
    const output = document.querySelector("#scene-output").value;
    const attempt = ++invocation;
    try {
      const id = await host.clear(state.runtime.synth[output]);
      if (attempt === invocation) {
        clearError();
        setStatus("Scene cleared (" + id + ")");
      }
      syncComponentControls();
      updateParameterStatus();
    } catch (error) {
      if (attempt === invocation) report(error);
    }
  });
  listen(document.querySelector("#shutdown-btn"), "click", shutdown);
  listen(els.retryButton, "click", () => {
    rememberDraft(buildShareUrl());
    flushPendingDraft();
    window.location.reload();
  });

  restoreDraft();
  const recover = (error) => {
    if (stopping) return;
    invocation++;
    rendererReady = false;
    rendererUnavailable = true;
    updateParameterStatus();
    void state.runtime?.renderer.setAnimationLoop(null);
    els.retryButton.hidden = false;
    els.runButton.disabled = true;
    els.clearButton.disabled = true;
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
    els.clearButton.disabled = false;
    const runnable = editorExamples.includes(state.selectedExample);
    if (autoRunOnReady) runSketch("buffer");
    else if (state.explicitCode || state.reviewBeforeRun || !runnable) {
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

import { DataUtils, Mesh } from 'three';
import { playgroundExamples as legacyExamples } from "../playground/examples.js";
import Triode from "../../src/triode-synth.js";
import { createSceneHost } from "./scene-host.jsx";
import { compileCue, cueDestinations, cueLocation, cueRange } from "./cue-source.js";
import { editorExamples } from "./example-ports.js";
import { cueError } from "./cue-bindings.js";
import { mixedSketch } from "./mixed-sketch.js";
import { mountEditorPresentation } from "./editor-presentation.js";

const runnableExamples = [mixedSketch, ...editorExamples];
// Review each shipped cue's effects before adding it here. A destination footprint alone is not safe to replay.
const reviewedParameterPresets = new Map([
  ["scene-texture-bridge-jsx", null],
  ["line-loop-thread-jsx", null],
  ["terrain-displacement-jsx", null],
  ["orbit-cluster-jsx", "preset-motion"],
  ["instanced-columns-jsx", null],
  ["noise-lines-jsx", null],
  ["kaleid-plane-jsx", null],
  ["world-fog-lattice-jsx", "preset-motion"],
  ["dots-storm-jsx", null],
  ["repeat-plane-jsx", null],
  ["feedback-kaleid", null],
  ["afterimage-jsx", null],
  ["render-to-texture-jsx", null],
  ["geometry-colors-jsx", null],
  ["morph-targets-jsx", null],
  ["dashed-lines-jsx", null],
  ["dynamic-instancing-jsx", null],
  ["dynamic-water-geometry-jsx", null],
  ["draw-range-jsx", "particle-links"],
  ["spline-extrusion-jsx", null],
]);
const PARAMETER_UPDATE_INTERVAL = 80;
const archivedExamples = legacyExamples.filter((example) => !editorExamples.includes(example));
const playgroundExamples = [...runnableExamples, ...archivedExamples];
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const evaluate = new AsyncFunction("scope", "source", "with (scope) { return eval(source); }");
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
let parameterError = false;
let replayTarget, replayTimer, replayLease;
let appliedParams = {};
let parameterScope;
const pendingRegistryCues = new Set();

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
  selectedExample: playgroundExamples[0],
  values: {},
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
  parameterError = false;
  els.error.textContent = "";
  els.error.hidden = true;
  els.error.parentElement.hidden = true;
};

const showError = (message, parameterUpdate = false) => {
  parameterError = parameterUpdate;
  els.error.textContent = (rendererUnavailable ? "Renderer unavailable · " : "Cue failed · ") + message;
  let hint = "Fix the cue, then Run again.";
  if (rendererUnavailable) {
    hint = "Your draft is still available. Reload the renderer to continue.";
  } else if (hasWorkingOutput) {
    hint = parameterUpdate
      ? "Last working output retained. Change a parameter to retry."
      : "Last working output retained. Fix the cue, then Run again.";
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

const toParamState = (example) => {
  return example.params.reduce((acc, param) => {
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

  state.selectedExample.params.forEach((param) => {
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
  const overrides = {};
  state.selectedExample.params.forEach((param) => {
    const value = asNumber(state.values[param.name]);
    if (!isSameNumber(value, param.value)) {
      overrides[param.name] = value;
    }
  });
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

  const label = document.createElement("label");
  label.textContent = param.label;
  label.htmlFor = `param-${param.name}`;

  const setValue = (value) => {
    if (!Number.isFinite(value) || value < param.min || value > param.max ||
      isSameNumber(value, state.values[param.name])) return;
    if (!rendererReady) autoRunOnReady = false;
    revision++;
    state.rawParams = null;
    state.values[param.name] = value;
    const live = rendererReady && host?.updateLiveParam(parameterScope, param.name, value);
    if (live) {
      appliedParams = { ...appliedParams, [param.name]: value };
      if (els.status.dataset.state !== "error" && !els.status.textContent.startsWith("Preparing cue")) {
        setStatus("Parameters applied (live)");
      }
    }
    if (parameterError && !hasParamChanges()) {
      clearError();
      setStatus("Parameters match current output");
    }
    queueShareSync();
    updateParameterStatus();
    queueParameterReplay();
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
  slider.value = String(state.values[param.name]);

  const number = document.createElement("input");
  number.type = "number";
  number.setAttribute("aria-label", param.label + " value");
  number.min = String(param.min);
  number.max = String(param.max);
  number.step = String(param.step);
  number.value = String(state.values[param.name]);

  const updateTrack = () => {
    const progress = (Number(slider.value) - param.min) / Math.max(param.max - param.min, FLOAT_EPSILON);
    slider.style.setProperty("--progress", (100 * progress) + "%");
  };
  updateTrack();

  slider.addEventListener("input", () => {
    setValue(slider.valueAsNumber);
    number.value = slider.value;
    updateTrack();
  });

  number.addEventListener("input", () => {
    if (!number.validity.valid) return;
    setValue(number.valueAsNumber);
    slider.value = String(state.values[param.name]);
    updateTrack();
  });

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
  state.selectedExample.params.forEach((param) => {
    els.controls.appendChild(createControl(param));
  });
};

const loadExample = (exampleId, options = {}) => {
  const {
    hasCodeOverride = false,
    codeOverride = "",
    paramOverrides = null,
    rawParams = null,
    reviewBeforeRun = false,
    syncShare = true,
  } = options;
  cancelParameterReplay();
  const requestedExample = playgroundExamples.find((example) => example.id === exampleId);
  // The original editor used its first preset as the parameter schema for code-only links.
  const nextExample = requestedExample ?? (hasCodeOverride ? legacyExamples[0] : mixedSketch);
  revision++;
  state.explicitCode = hasCodeOverride;
  state.reviewBeforeRun = reviewBeforeRun;
  state.rawCode = hasCodeOverride ? codeOverride : null;
  state.rawParams = rawParams;
  state.selectedExample = nextExample;
  state.values = toParamState(nextExample);
  applyParamOverrides(paramOverrides);
  parameterScope = { values: state.values };
  appliedParams = currentParams();
  els.code.value = hasCodeOverride
    ? codeOverride
    : nextExample.code.trimStart();
  updateHighlight();
  els.exampleSelect.value = nextExample.id;
  els.exampleDetails.href = runnableExamples.includes(nextExample)
    ? "../examples/index.html?example=" + encodeURIComponent(nextExample.id)
    : "../legacy-playground/examples/index.html";
  renderControls();
  updateParameterStatus();
  els.legacyLink.hidden = !archivedExamples.includes(nextExample) &&
    !(hasCodeOverride && legacyExamples.includes(nextExample));
  if (syncShare) {
    queueShareSync();
  } else {
    syncArchiveLink();
  }
  const runnable = runnableExamples.includes(nextExample);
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

function report(cause, range, source, initiatingRevision, parameterUpdate = false) {
  const error = cueError(cause, "Evaluation");
  setStatus(error.stage + ": " + error.message, true);
  const location = range ? cueLocation(source, range[0]) + " · Draft " + initiatingRevision + "\n" : "";
  showError(location + error.message, parameterUpdate);
}

function currentParams() {
  return Object.freeze({ ...state.values });
}

function hasParamChanges(from = appliedParams) {
  return Object.entries(state.values).some(([key, value]) => !isSameNumber(value, from[key]));
}

function updateParameterStatus() {
  const pending = [];
  for (const row of els.controls.querySelectorAll("[data-parameter]")) {
    const name = row.dataset.parameter;
    const live = rendererReady && host?.hasLiveParam(parameterScope, name);
    const waitsForRun = !live && !replayTarget && !isSameNumber(appliedParams[name], state.values[name]);
    row.dataset.parameterState = waitsForRun ? "pending" : live ? "live" : "applied";
    if (waitsForRun) pending.push(row.querySelector("label").textContent);
  }
  parameterStatus.textContent = pending.length ? `Parameters pending. Run to apply ${pending.join(", ")}.` : "";
}

function cancelParameterReplay() {
  clearTimeout(replayTimer);
  replayTimer = undefined;
  replayTarget = null;
  replayLease?.cancel();
  replayLease = null;
}

function queueParameterReplay() {
  if (!replayTarget || replayLease || replayTimer !== undefined || !hasParamChanges()) return;
  replayTimer = setTimeout(replayParameters, PARAMETER_UPDATE_INTERVAL);
}

function prepareCue(status, range, sourceRevision) {
  clearError();
  setStatus(status);
  els.status.dataset.sourceRevision = sourceRevision;
  els.status.dataset.range = range.join(":");
}

function runCompiledCue(lease, compiled, params, options, reads) {
  const values = reads ? new Proxy(params, {
    get(target, name) {
      if (Object.hasOwn(target, name)) reads.add(name);
      return target[name];
    },
  }) : params;
  return host.run(lease, (scope) =>
    evaluate(Object.assign(scope, { params: values }), "(async () => {\n" + compiled + "\n})()"),
  { ...options, params, paramScope: parameterScope });
}

function commitCue(id, status) {
  hasWorkingOutput = true;
  updateParameterStatus();
  setStatus(status + " (" + id + ")");
}

async function replayParameters() {
  replayTimer = undefined;
  const target = replayTarget;
  if (!target || target.owner !== host || target.entry !== draftEntry || target.example !== state.selectedExample ||
    !rendererReady || state.runtime._lost || !hasParamChanges()) return;
  const params = currentParams();
  const attempt = ++invocation;
  const { range, source, sourceRevision, compiled, destinations, preserveGroupRotation } = target;
  prepareCue("Applying parameters", range, sourceRevision);
  let lease = null;
  try {
    replayLease = lease = host.admit(destinations);
    const id = await runCompiledCue(lease, compiled, params, {
      preserveMeshRotation: true,
      preserveGroupRotation,
      preset: target.example,
      presetDestinations: destinations,
    });
    if (attempt === invocation) {
      appliedParams = params;
      commitCue(id, "Parameters applied");
    }
  } catch (error) {
    if (attempt === invocation) report(error, range, source, sourceRevision, true);
  } finally {
    if (replayLease === lease) {
      replayLease = null;
      if (hasParamChanges(params)) queueParameterReplay();
    }
  }
}

async function runSketch(gesture) {
  if (!rendererReady || state.runtime._lost) return;
  const source = els.code.value;
  const range = cueRange(source, els.code.selectionStart, els.code.selectionEnd, gesture);
  if (!range || !source.slice(...range).trim()) return;
  cancelParameterReplay();
  updateParameterStatus();
  const params = currentParams();
  const paramOwner = parameterScope;
  const reads = new Set();
  const sourceRevision = revision;
  const attempt = ++invocation;
  const example = state.selectedExample;
  const preset = runnableExamples.includes(example) ? example : undefined;
  const wholeSource = range[0] === 0 && range[1] === source.length;
  const isPreset = preset && wholeSource && source === preset.code.trimStart();
  const eligible = isPreset && gesture === "buffer"
    && reviewedParameterPresets.has(example.id) && example.params.length > 0;
  prepareCue("Preparing cue", range, sourceRevision);
  let lease;
  try {
    const destinations = cueDestinations(source, range, gesture);
    let presetDestinations = [];
    if (isPreset) presetDestinations = [...destinations];
    else if (preset && wholeSource) {
      // An edited full cue can own the preset's outputs. Extra outputs remain independent.
      const stockSource = preset.code.trimStart();
      presetDestinations = [...cueDestinations(stockSource, [0, stockSource.length], "buffer")];
    }
    lease = host.admit(destinations);
    if (destinations.has("registry")) pendingRegistryCues.add(lease);
    const compiled = compileCue(source, range, gesture);
    const id = await runCompiledCue(lease, compiled, params, {
      preset, presetDestinations, replacePreset: isPreset,
    }, reads);
    pendingRegistryCues.delete(lease);
    if (parameterScope === paramOwner) {
      const applied = { ...appliedParams };
      for (const name of reads) applied[name] = params[name];
      appliedParams = applied;
      updateParameterStatus();
    }
    if (attempt !== invocation) return;
    // A previous disjoint cue may still replace a stock transform after this cue commits.
    if (eligible && pendingRegistryCues.size === 0 && host.hasStockTransforms()) {
      replayTarget = Object.freeze({
        source, sourceRevision, range: Object.freeze(range), destinations: Object.freeze([...destinations]),
        compiled, example, entry: draftEntry, owner: host,
        preserveGroupRotation: reviewedParameterPresets.get(example.id),
      });
    }
    commitCue(id, "Scene committed");
    queueParameterReplay();
  } catch (error) {
    if (attempt === invocation) report(error, range, source, sourceRevision);
  } finally {
    pendingRegistryCues.delete(lease);
  }
}

function tick(now) {
  state.runtime.tick(previousFrame === undefined ? 16 : now - previousFrame);
  previousFrame = now;
}

async function shutdown() {
  if (stopping) return;
  stopping = true;
  cancelParameterReplay();
  rendererReady = false;
  invocation++;
  flushPendingDraft();
  listeners.abort();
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
    ["Playground", runnableExamples], ["Original sketches", archivedExamples],
  ]) {
    const group = document.createElement("optgroup");
    group.label = label;
    for (const example of examples) group.append(new Option(example.label, example.id));
    els.exampleSelect.append(group);
  }

  listen(window, "pagehide", (event) => {
    flushPendingDraft();
    if (!event.persisted) void shutdown();
    else if (replayTarget) {
      const wasApplying = replayLease !== null;
      cancelParameterReplay();
      invocation++;
      updateParameterStatus();
      if (wasApplying) setStatus("Parameter update canceled");
    }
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
    cancelParameterReplay();
    updateParameterStatus();
    const output = document.querySelector("#scene-output").value;
    const attempt = ++invocation;
    try {
      const id = await host.clear(state.runtime.synth[output]);
      if (attempt === invocation) {
        clearError();
        setStatus("Scene cleared (" + id + ")");
      }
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
    cancelParameterReplay();
    updateParameterStatus();
    invocation++;
    rendererReady = false;
    rendererUnavailable = true;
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
    const runnable = runnableExamples.includes(state.selectedExample);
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

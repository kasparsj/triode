import { DataUtils, Mesh } from 'three';
import { playgroundExamples as legacyExamples } from "../playground/examples.js";
import Triode from "../../src/triode-synth.js";
import { createSceneHost } from "./scene-host.jsx";
import { compileCue, cueDestinations, cueLocation, cueRange } from "./cue-source.js";
import { editorExamples } from "./example-ports.js";
import { cueError } from "./cue-bindings.js";
import { mixedSketch } from "./mixed-sketch.js";

const runnableExamples = [mixedSketch, ...editorExamples];
const archivedExamples = legacyExamples.filter((example) => !editorExamples.includes(example));
const playgroundExamples = [...runnableExamples, ...archivedExamples];
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const evaluate = new AsyncFunction("scope", "source", "with (scope) { return eval(source); }");
const listeners = new AbortController();
const listen = (target, type, handler) =>
  target.addEventListener(type, handler, { signal: listeners.signal });
let host, previousFrame, resizeObserver;
let revision = 0;
let invocation = 0;
let stopping = false;

const URL_KEYS = Object.freeze({
  example: "example",
  code: "code",
  params: "params",
});
const FLOAT_EPSILON = 1e-9;

const els = {
  exampleSelect: document.getElementById("example-select"),
  runButton: document.getElementById("run-btn"),
  resetButton: document.getElementById("reset-btn"),
  copyLinkButton: document.getElementById("copy-link-btn"),
  legacyLink: document.getElementById("legacy-link"),
  glslArchiveLink: document.getElementById("glsl-archive-link"),
  retryButton: document.getElementById("retry-renderer-btn"),
  status: document.getElementById("status"),
  shareStatus: document.getElementById("share-status"),
  controls: document.getElementById("controls"),
  code: document.getElementById("code-editor"),
  canvas: document.getElementById("playground-canvas"),
  error: document.getElementById("error"),
};
const archiveUrl = new URL(els.legacyLink.href);
const glslArchiveUrl = new URL(els.glslArchiveLink.href);

const state = {
  runtime: null,
  rawCode: null,
  selectedExample: playgroundExamples[0],
  values: {},
  shareDebounceId: null,
  shareStatusTimeoutId: null,
  explicitCode: false,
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
};

const clearError = () => {
  els.error.textContent = "";
  els.error.hidden = true;
};

const showError = (error) => {
  const message = error && error.stack ? error.stack : String(error);
  els.error.textContent = message;
  els.error.hidden = false;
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

const readUrlState = () => {
  const query = new URLSearchParams(window.location.search);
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
    state.values[param.name] = clamp(parsed, param.min, param.max);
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

const syncShareUrl = ({ replace = true } = {}) => {
  const nextUrl = buildShareUrl();
  if (
    nextUrl.pathname === window.location.pathname &&
    nextUrl.search === window.location.search &&
    nextUrl.hash === window.location.hash
  ) {
    return;
  }

  const method = replace ? "replaceState" : "pushState";
  window.history[method](null, "", nextUrl.toString());
};

const syncArchiveLink = () => {
  const { search } = buildShareUrl();
  archiveUrl.search = glslArchiveUrl.search = search;
  els.legacyLink.href = archiveUrl.href;
  els.glslArchiveLink.href = glslArchiveUrl.href;
};

const queueShareSync = () => {
  syncArchiveLink();
  window.clearTimeout(state.shareDebounceId);
  state.shareDebounceId = window.setTimeout(() => {
    syncShareUrl({ replace: true });
  }, 160);
};

const copyShareLink = async () => {
  const shareUrl = buildShareUrl().toString();

  syncShareUrl();
  try {
    if (
      !navigator.clipboard ||
      typeof navigator.clipboard.writeText !== "function"
    ) {
      throw new Error("Clipboard API unavailable");
    }
    await navigator.clipboard.writeText(shareUrl);
    setShareStatus("Link copied.");
  } catch (_error) {
    setShareStatus("Clipboard blocked. Copy from the address bar.", true);
  }
};

const createControl = (param) => {
  const wrapper = document.createElement("div");
  wrapper.className = "param-row";

  const label = document.createElement("label");
  label.textContent = param.label;
  label.htmlFor = `param-${param.name}`;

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

  const setValue = (value) => {
    const parsed = asNumber(value);
    const clamped = clamp(parsed, param.min, param.max);
    state.rawParams = null;
    state.values[param.name] = clamped;
    slider.value = String(clamped);
    number.value = String(clamped);
    queueShareSync();
  };

  slider.addEventListener("input", (event) => {
    setValue(event.target.value);
  });

  number.addEventListener("input", (event) => {
    setValue(event.target.value);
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
    run = true,
    syncShare = true,
  } = options;
  const requestedExample = playgroundExamples.find((example) => example.id === exampleId);
  // The original editor used its first preset as the parameter schema for code-only links.
  const nextExample = requestedExample ?? (hasCodeOverride ? legacyExamples[0] : mixedSketch);
  revision++;
  state.explicitCode = hasCodeOverride;
  state.rawCode = hasCodeOverride ? codeOverride : null;
  state.rawParams = rawParams;
  state.selectedExample = nextExample;
  state.values = toParamState(nextExample);
  applyParamOverrides(paramOverrides);
  els.code.value = hasCodeOverride
    ? codeOverride
    : nextExample.code.trimStart();
  els.exampleSelect.value = nextExample.id;
  renderControls();
  els.legacyLink.hidden = !archivedExamples.includes(nextExample) &&
    !(hasCodeOverride && legacyExamples.includes(nextExample));
  if (syncShare) {
    queueShareSync();
  } else {
    syncArchiveLink();
  }
  if (run && runnableExamples.includes(nextExample) && !hasCodeOverride) {
    runSketch("buffer");
  } else if (run) {
    invocation++;
    clearError();
    setStatus(hasCodeOverride ? "Shared sketch loaded. Run to apply it."
      : "Original sketch loaded. Open the legacy Playground to run it.");
  }
};

function report(cause, range, source, initiatingRevision) {
  const error = cueError(cause, "Evaluation");
  setStatus(error.stage + ": " + error.message, true);
  const location = range ? cueLocation(source, range[0]) + " · Draft " + initiatingRevision + "\n" : "";
  showError(location + error.message);
}

async function runSketch(gesture) {
  if (!host || state.runtime._lost) return;
  const source = els.code.value;
  const range = cueRange(source, els.code.selectionStart, els.code.selectionEnd, gesture);
  if (!range || !source.slice(...range).trim()) return;
  const params = Object.freeze({ ...state.values });
  const initiatingRevision = revision;
  const attempt = ++invocation;
  clearError();
  setStatus("Preparing cue");
  els.status.dataset.sourceRevision = initiatingRevision;
  els.status.dataset.range = range.join(":");
  try {
    const lease = host.admit(cueDestinations(source, range, gesture));
    const compiled = compileCue(source, range, gesture);
    const id = await host.run(lease, (scope) =>
      evaluate(Object.assign(scope, { params }), "(async () => {\n" + compiled + "\n})()"));
    if (attempt === invocation) setStatus("Scene committed (" + id + ")");
  } catch (error) {
    if (attempt === invocation) report(error, range, source, initiatingRevision);
  }
}

function tick(now) {
  state.runtime.tick(previousFrame === undefined ? 16 : now - previousFrame);
  previousFrame = now;
}

async function shutdown() {
  if (stopping) return;
  stopping = true;
  invocation++;
  listeners.abort();
  resizeObserver?.disconnect();
  clearTimeout(state.shareDebounceId);
  clearTimeout(state.shareStatusTimeoutId);
  await state.runtime?.renderer.setAnimationLoop(null);
  for (const control of document.querySelectorAll("button, select, textarea, #controls input")) {
    control.disabled = true;
  }
  await host?.shutdown();
  setStatus("Shut down");
}

async function initialize() {
  for (const [label, examples] of [
    ["Playground", runnableExamples], ["Original sketches", archivedExamples],
  ]) {
    const group = document.createElement("optgroup");
    group.label = label;
    for (const example of examples) group.append(new Option(example.label, example.id));
    els.exampleSelect.append(group);
  }

  listen(window, "pagehide", (event) => { if (!event.persisted) void shutdown(); });
  listen(els.exampleSelect, "change", (event) => loadExample(event.target.value));
  listen(els.runButton, "click", () => runSketch("block"));
  listen(els.resetButton, "click", () => loadExample(state.selectedExample.id));
  listen(els.copyLinkButton, "click", copyShareLink);
  listen(els.code, "input", () => {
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
  listen(document.querySelector("#clear-scene-btn"), "click", async () => {
    if (!host || state.runtime._lost) return;
    const output = document.querySelector("#scene-output").value;
    const attempt = ++invocation;
    try {
      const id = await host.clear(state.runtime.synth[output]);
      if (attempt === invocation) {
        clearError();
        setStatus("Scene cleared (" + id + ")");
      }
    } catch (error) {
      if (attempt === invocation) report(error);
    }
  });
  listen(document.querySelector("#shutdown-btn"), "click", shutdown);
  listen(els.retryButton, "click", () => {
    syncShareUrl();
    window.location.reload();
  });
  const seed = readUrlState();
  loadExample(seed.exampleId, { ...seed, syncShare: false, run: false });
  const recover = (error) => {
    if (stopping) return;
    void state.runtime?.renderer.setAnimationLoop(null);
    els.retryButton.hidden = false;
    els.runButton.disabled = true;
    report(error);
  };
  try {
    const [width, height] = canvasSize();
    Object.assign(els.canvas, { width, height });
    const forceWebGL = new URLSearchParams(location.search).get('backend') === 'webgl2';
    const runtime = await Triode.create({
      canvas: els.canvas, width, height, detectAudio: false, makeGlobal: false, autoLoop: false, forceWebGL,
      onError: error => error.stage === 'Device' ? recover(error) : report(error),
    });
    if (stopping) {
      runtime.dispose();
      return;
    }
    state.runtime = runtime;
    const sceneHost = await createSceneHost(runtime, report);
    if (stopping) {
      await sceneHost.shutdown();
      return;
    }
    host = sceneHost;
    resizeObserver = new ResizeObserver(() => host.resize(...canvasSize()));
    resizeObserver.observe(document.querySelector("#stage-frame"));
    listen(window, "resize", () => host.resize(...canvasSize()));
    window.observeTriodePlayground?.(state.runtime, host, () => state.runtime.renderer.getAnimationLoop(), { DataUtils, Mesh });
    await state.runtime.renderer.setAnimationLoop(tick);
    if (stopping) return;
    loadExample(seed.exampleId, { ...seed, syncShare: false });
  } catch (error) {
    state.runtime?.dispose();
    recover(cueError(error, 'Startup'));
  }
}

initialize().catch(report);

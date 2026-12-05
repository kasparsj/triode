import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const pinnedFiles = {
  "playground/index.html":
    "78a259e9cf826087dfb2950b6347a24da31c7215729003a79389ff38e18ef079",
  "playground/playground.js":
    "1ce10d5089a2451007cf32ed3bbfb78dd928a06e9b871447623a51bcb9784651",
  "playground/examples.js":
    "1957f3b9f628b5848c8dc99c1c95b7ea1619e398f7ce09cf1be3011eb11d866f",
};

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

function replaceExact(source, original, derived) {
  const index = source.indexOf(original);
  if (index === -1 || index !== source.lastIndexOf(original)) {
    throw new Error(
      `Unexpected original Playground bootstrap near ${original}`,
    );
  }
  return (
    source.slice(0, index) + derived + source.slice(index + original.length)
  );
}

function replaceBlock(source, first, next, derived) {
  const start = source.indexOf(first);
  const end = source.indexOf(next, start + first.length);
  if (start === -1 || end === -1) {
    throw new Error(`Unexpected original Playground bootstrap near ${first}`);
  }
  return replaceExact(source, source.slice(start, end), derived);
}

function deriveHtml(source) {
  let html = replaceExact(
    source,
    '<button id="copy-link-btn" type="button">Copy Link</button>',
    '<a id="open-app-link" hidden>Open in Triode</a>',
  );
  html = replaceExact(
    html,
    '<span id="status">Idle</span>\n              <span id="share-status" aria-live="polite"></span>',
    '<span id="status" role="status">Idle</span>',
  );
  html = replaceBlock(
    html,
    "      #share-status {",
    '      #status[data-state="error"] {',
    "",
  );
  html = replaceExact(html, '<textarea id="code-editor"', '<textarea id="code-editor" readonly');
  return replaceExact(
    html,
    "Edit code, tweak parameters, and re-render instantly. This runs\n            triode in-browser with either continuous live mode or full\n            restart mode.",
    "Edit code and adjust parameters. Press Run to apply your sketch.",
  );
}

function deriveEditor(source) {
  let editor = replaceExact(
    source,
    'import { playgroundExamples } from "./examples.js";',
    `import { playgroundExamples } from "./examples.js";
import { canonicalAppUrl, createPreviewCapture, createRendererBridge, draftKey, packDraftUrl, privateOnEntry, reviewOnEntry, sameRevisionSnapshot, unpackDraftUrl } from "/phase-two-bridge.js";
const seededUrl = unpackDraftUrl(window.location.href);`,
  );
  editor = replaceExact(editor, "const FLOAT_EPSILON = 1e-9;\n", "");
  editor = replaceExact(
    editor,
    "const query = new URLSearchParams(window.location.search);",
    "const query = seededUrl?.searchParams ?? new URLSearchParams(window.location.search);",
  );
  editor = replaceExact(
    editor,
    'copyLinkButton: document.getElementById("copy-link-btn"),',
    'appLink: document.getElementById("open-app-link"),',
  );
  editor = replaceExact(
    editor,
    '  shareStatus: document.getElementById("share-status"),\n',
    "",
  );
  editor = replaceExact(
    editor,
    "  shareDebounceId: null,\n  shareStatusTimeoutId: null,",
    `  rawParams: null,
  paramOverrides: null,
  privateLoaded: false,
  rawCode: null,
  dirty: false,
  review: true,
  source: null,
  sourceRevision: 0,
  grantedRevision: null,
  workRevision: 0,
  runViewport: null,`,
  );
  editor = replaceExact(
    editor,
    "const isSameNumber = (left, right) => Math.abs(left - right) <= FLOAT_EPSILON;\n\n",
    "",
  );
  editor = replaceBlock(
    editor,
    "const queueResizeRefresh",
    "const setStatus",
    `const cancelQueuedWork = () => {
  state.workRevision++;
  window.clearTimeout(state.debounceId);
  window.cancelAnimationFrame(state.resizeFrameId);
  state.debounceId = null;
  state.resizeFrameId = null;
};

const viewportSize = () => [window.innerWidth, window.innerHeight, window.devicePixelRatio].join(":");

const queueResizeRefresh = () => {
  if (state.resizeFrameId !== null) return;
  const revision = state.sourceRevision;
  const work = state.workRevision;
  state.resizeFrameId = window.requestAnimationFrame(() => {
    if (revision !== state.sourceRevision || work !== state.workRevision) return;
    state.resizeFrameId = null;
    const resized = syncCanvasResolution();
    // Runtime/CSS changes may resize the canvas during Run. Re-run only if
    // the actual viewport changed, so the observer cannot replay the click.
    if (resized && state.runViewport !== viewportSize()) queueRun();
  });
};

`,
  );
  editor = replaceBlock(
    editor,
    "const setShareStatus",
    "const disposeRuntime",
    "",
  );
  editor = replaceExact(
    editor,
    "    paramOverrides,\n  };",
    `    paramOverrides,
    rawParams: query.get(URL_KEYS.params),
    hasUnknownInput: (query.has(URL_KEYS.mode) && mode === null) ||
      [...query.keys()].some((key) =>
      ![...Object.values(URL_KEYS), "_triode_frame", "_triode_review"].includes(key)
      ),
  };`,
  );
  editor = replaceExact(
    editor,
    "if (!(param.name in overrides))",
    "if (!Object.hasOwn(overrides, param.name))",
  );
  editor = replaceBlock(
    editor,
    "const collectParamOverrides",
    "const createControl",
    `const snapshot = () => ({
  preset: state.selectedExample.id || null,
  code: privateOnEntry ? null : state.rawCode ?? (state.review && state.dirty ? els.code.value : null),
  params: privateOnEntry ? null : state.rawParams,
  mode: state.runtimeMode,
  hash: privateOnEntry ? "" : seededUrl?.hash ?? "",
  review: state.review,
  dirty: state.dirty,
});

const savedRevision = () => ({
    source: state.rawCode ?? els.code.value,
    parameterDefaults: state.selectedExample.params,
    parameterValues: Object.fromEntries([
      ...Object.entries(state.paramOverrides ?? {}).filter(([, value]) => Number.isFinite(value)),
      ...Object.entries(state.values),
    ]),
    preset: state.selectedExample.id,
    mode: state.runtimeMode,
});
let previewRun;
let previewFailed = false;
const previewCapture = createPreviewCapture(els.canvas);
const previewLoop = (tick) => {
  let frameId;
  let previous;
  const frame = (now) => {
    frameId = window.requestAnimationFrame(frame);
    tick(previous === undefined ? 16 : now - previous);
    previous = now;
    if (state.runtime?.timeSinceLastUpdate === 0) previewCapture.frame();
  };
  return {
    start: () => { frameId = window.requestAnimationFrame(frame); },
    stop: () => window.cancelAnimationFrame(frameId),
  };
};
let navigationControl;
const bridge = createRendererBridge({
  snapshot,
  savedRevision,
  capturePreview: (saved) => previewCapture.request(() => state.runtime && state.debounceId === null &&
    sameRevisionSnapshot(previewRun, saved) && sameRevisionSnapshot(savedRevision(), saved)),
  applySnapshot(saved) {
    state.privateLoaded = true;
    state.runtimeMode = saved.mode === "restart" ? "restart" : "continuous";
    if (els.runtimeMode) els.runtimeMode.value = state.runtimeMode;
    loadExample(saved.preset, { hasCodeOverride: true, codeOverride: saved.source, saved });
  },
  restoreFocus: () => navigationControl?.focus(),
});

const buildShareUrl = () => {
  const nextUrl = canonicalAppUrl();
  if (!nextUrl || privateOnEntry) return null;
  nextUrl.searchParams.delete(draftKey);
  const { preset, mode, code: override, params, hash, review } = snapshot();
  const code = review && params === null ? override ?? els.code.value : override;
  for (const [key, value] of Object.entries({ example: preset, mode, code, params })) {
    if (value === null) nextUrl.searchParams.delete(key);
    else nextUrl.searchParams.set(key, value);
  }
  nextUrl.hash = hash;
  return packDraftUrl(nextUrl);
};

const syncShareUrl = () => {
  if (bridge) {
    bridge.publish();
    return;
  }
  const nextUrl = buildShareUrl();
  if (nextUrl) {
    els.appLink.href = nextUrl.href;
    els.appLink.hidden = false;
  }
};

const requestPreset = (preset, control) => {
  navigationControl = control;
  bridge.navigate({ kind: "original", preset, transfer: false });
};

const loadSourceRevision = () => {
  cancelQueuedWork();
  previewRun = undefined;
  state.sourceRevision++;
  state.grantedRevision = null;
  state.source = els.code.value;
  disposeRuntime();
  clearError();
  setStatus("Review the sketch, then press Run.");
};

`,
  );
  editor = replaceExact(
    editor,
    "    state.values[param.name] = clamped;\n    slider.value = String(clamped);\n    number.value = String(clamped);",
    `    slider.value = String(clamped);
    number.value = String(clamped);
    if (state.values[param.name] === clamped) return;
    state.values[param.name] = clamped;
    state.paramOverrides = { ...state.paramOverrides, [param.name]: clamped };
    state.rawParams = JSON.stringify(state.paramOverrides);
    state.dirty = true;
    state.review = true;`,
  );
  editor = replaceExact(
    editor,
    "    paramOverrides = null,\n    run = true,\n    syncShare = true,",
    `    paramOverrides = null,
    rawParams = null,
    startup = false,
    dirty = false,
    saved = null,`,
  );
  editor = replaceExact(
    editor,
    `  const nextExample =
    playgroundExamples.find((example) => example.id === exampleId) ||
    playgroundExamples[0];`,
    `  const nextExample = saved ? { id: saved.preset, params: saved.parameterDefaults } :
    playgroundExamples.find((example) => example.id === exampleId) || playgroundExamples[0];`,
  );
  editor = replaceExact(
    editor,
    "  state.selectedExample = nextExample;\n  state.values",
    `  state.selectedExample = nextExample;
  state.rawParams = rawParams;
  state.paramOverrides = paramOverrides;
  state.rawCode = hasCodeOverride ? codeOverride : null;
  state.dirty = dirty;
  state.review = !startup;
  state.values`,
  );
  editor = replaceExact(
    editor,
    "  state.values = toParamState(nextExample);\n  applyParamOverrides(paramOverrides);",
    "  state.values = saved ? { ...saved.parameterValues } : toParamState(nextExample);\n  if (!saved) applyParamOverrides(paramOverrides);",
  );
  editor = replaceExact(
    editor,
    "  els.exampleSelect.value = nextExample.id;",
    "  els.code.readOnly = privateOnEntry && !state.privateLoaded;\n  els.exampleSelect.value = nextExample.id;",
  );
  editor = replaceBlock(
    editor,
    "  if (syncShare) {",
    '  clearError();\n  setStatus("Running");',
    `  loadSourceRevision();
  syncShareUrl();
  if (startup) {
    state.grantedRevision = state.sourceRevision;
    runSketch();
  }
};

const queueRun = () => {
  window.clearTimeout(state.debounceId);
  const revision = state.sourceRevision;
  if (revision !== state.grantedRevision) return;
  const work = state.workRevision;
  state.debounceId = window.setTimeout(() => {
    if (work !== state.workRevision) return;
    state.debounceId = null;
    runSketch(revision);
  }, 180);
};

const runSketch = (revision = state.sourceRevision) => {
  if (revision !== state.sourceRevision || revision !== state.grantedRevision ||
      els.code.value !== state.source) return;
  previewRun = undefined;
  previewFailed = false;
  state.runViewport = viewportSize();
`,
  );
  editor = replaceExact(
    editor,
    "        autoLoop: true,\n        liveMode: state.runtimeMode,",
    `        autoLoop: true,
        liveMode: state.runtimeMode,
        ...(privateOnEntry && {
          adapters: { createLoop: previewLoop },
          onError: () => {
            previewFailed = true;
            previewRun = undefined;
          },
        }),`,
  );
  editor = replaceExact(
    editor,
    "    triode.eval(script);",
    `    triode.eval(script);
    if (privateOnEntry && !previewFailed) previewRun = savedRevision();`,
  );
  editor = replaceExact(
    editor,
    "    loadExample(event.target.value);",
    `    const preset = event.target.value;
    els.exampleSelect.value = state.selectedExample.id;
    if (preset === state.selectedExample.id) return;
    if (bridge) requestPreset(preset, els.exampleSelect);`,
  );
  editor = replaceExact(
    editor,
    "      state.runtimeMode = mode;\n      disposeRuntime();",
    `      state.runtimeMode = mode;
      state.dirty = true;
      state.review = true;
      cancelQueuedWork();
      disposeRuntime();`,
  );
  editor = replaceExact(
    editor,
    '  els.runButton.addEventListener("click", () => {\n    runSketch();\n  });',
    `  els.runButton.addEventListener("click", (event) => {
    if (!event.isTrusted || (privateOnEntry && !state.privateLoaded)) return;
    if (state.source !== els.code.value) {
      state.rawCode = els.code.value;
      state.dirty = true;
      state.review = true;
      loadSourceRevision();
      syncShareUrl();
    }
    cancelQueuedWork();
    state.grantedRevision = state.sourceRevision;
    runSketch();
  });`,
  );
  editor = replaceExact(
    editor,
    "    loadExample(state.selectedExample.id);",
    `    if (bridge) requestPreset(state.selectedExample.id, els.resetButton);
    else loadExample(state.selectedExample.id, { dirty: true });`,
  );
  editor = replaceExact(
    editor,
    '      clearError();\n      setStatus("Resetting runtime");',
    `      cancelQueuedWork();
      if (state.grantedRevision !== state.sourceRevision) return;
      clearError();
      setStatus("Resetting runtime");`,
  );
  editor = replaceBlock(
    editor,
    '  els.code.addEventListener("input"',
    '  window.addEventListener("resize"',
    `  els.code.addEventListener("input", () => {
    if (state.source === els.code.value) return;
    state.rawCode = els.code.value;
    state.dirty = true;
    state.review = true;
    loadSourceRevision();
    syncShareUrl();
  });

  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    state.review = true;
    loadSourceRevision();
    syncShareUrl();
  });

`,
  );
  editor = replaceExact(
    editor,
    "    paramOverrides: seed.paramOverrides,\n    syncShare: false,\n  });\n  syncShareUrl({ replace: true });",
    `    paramOverrides: seed.paramOverrides,
    rawParams: seed.rawParams,
    dirty: seed.hasCodeOverride || seed.rawParams !== null,
    startup: !privateOnEntry && seededUrl !== null && !reviewOnEntry && !seed.hasCodeOverride && seed.rawParams === null &&
      !seed.hasUnknownInput &&
      (seed.exampleId === null || playgroundExamples.some(({ id }) => id === seed.exampleId)) &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  });
  els.exampleSelect.disabled = !bridge;`,
  );
  editor = replaceExact(
    editor,
    "const initialize = () => {",
    `const initialize = () => {
  const app = canonicalAppUrl();
  for (const link of document.querySelectorAll("header a[href], .footer-note a[href]")) {
    const url = new URL(link.href);
    if (bridge) {
      link.addEventListener("click", (event) => {
        event.preventDefault();
        navigationControl = link;
        bridge.openLink(url);
      });
    } else if (app && url.origin === window.location.origin) {
      link.href = new URL(url.pathname + url.search + url.hash, app.origin).href;
    }
  }
`,
  );
  // Publish immediately so the app has the latest draft on the next gesture.
  return editor.replaceAll("queueShareSync();", "syncShareUrl();");
}

export async function guardOriginalEditor(legacyDir) {
  const sources = {};
  for (const [name, digest] of Object.entries(pinnedFiles)) {
    const bytes = await readFile(path.join(legacyDir, name));
    if (sha256(bytes) !== digest) {
      throw new Error(
        `Pinned original Playground checksum mismatch for ${name}`,
      );
    }
    sources[name] = bytes.toString("utf8");
  }

  const html = "playground/index.html";
  const editor = "playground/playground.js";
  const derived = {
    [html]: deriveHtml(sources[html]),
    [editor]: deriveEditor(sources[editor]),
  };
  await Promise.all(
    Object.entries(derived).map(([name, value]) =>
      writeFile(path.join(legacyDir, name), value),
    ),
  );
  return Object.fromEntries(
    Object.entries(pinnedFiles).map(([name, input]) => [
      name,
      { input, output: name in derived ? sha256(derived[name]) : input },
    ]),
  );
}

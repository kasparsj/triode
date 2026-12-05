const protocol = "triode:renderer:v1";
export const frameKey = "_triode_frame";
export const reviewKey = "_triode_review";
export const draftKey = "_triode_draft";
export const privateKey = "_triode_private";
export const archiveAttributionMessage = "triode:archive-attribution";
const limit = { code: 128 * 1024, params: 64 * 1024, preset: 128, mode: 64, hash: 8 * 1024 };
const draftFragment = "#triode-draft-v1=";
const requestTargetLimit = 8192;
const generationPattern = /^[a-f0-9-]{36}$/;
const tokenPattern = /^[a-z0-9][a-z0-9._/-]*$/i;
const draftFields = Object.keys(limit).concat("dirty", "review");

function optionalString(value, maximum) {
  return value === null || (typeof value === "string" && value.length <= maximum);
}

export function validDraft(value) {
  return Boolean(value && typeof value === "object" && Object.keys(value).length === draftFields.length &&
    draftFields.every((field) => Object.hasOwn(value, field)) &&
    ["code", "params", "preset", "mode"].every((key) => optionalString(value[key], limit[key])) &&
    (value.preset === null || tokenPattern.test(value.preset)) &&
    typeof value.hash === "string" && value.hash.length <= limit.hash &&
    (value.hash === "" || value.hash.startsWith("#")) &&
    typeof value.dirty === "boolean" && typeof value.review === "boolean");
}

export function validRevisionSnapshot(value) {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 5) return false;
  const { source, parameterDefaults, parameterValues, preset, mode } = value;
  const valid = typeof source === "string" && source.length <= limit.code &&
    typeof preset === "string" && preset.length <= limit.preset && (!preset || tokenPattern.test(preset)) &&
    (mode === null || mode === "continuous" || mode === "restart") &&
    Array.isArray(parameterDefaults) && parameterDefaults.length <= 1024 && parameterDefaults.every((field) =>
      field && typeof field.name === "string" && typeof field.label === "string" &&
      [field.value, field.min, field.max, field.step].every(Number.isFinite) && field.min <= field.max && field.step > 0 &&
      (field.authoredDefault === undefined || typeof field.authoredDefault === "boolean")) &&
    parameterValues && typeof parameterValues === "object" && !Array.isArray(parameterValues) &&
    Object.keys(parameterValues).length <= 1024 && Object.values(parameterValues).every(Number.isFinite);
  try {
    return Boolean(valid && JSON.stringify(value).length <= 1024 * 1024);
  } catch {
    return false;
  }
}

export function validPreviewImage(value) {
  return typeof value === "string" && value.length <= 128 * 1024 &&
    (value.length - "data:image/jpeg;base64,".length) % 4 === 0 &&
    /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(value);
}

export function sameRevisionSnapshot(left, right) {
  if (!validRevisionSnapshot(left) || !validRevisionSnapshot(right)) return false;
  const sorted = (_key, value) => value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]))
    : value;
  return JSON.stringify(left, sorted) === JSON.stringify(right, sorted);
}

// Read the canvas in the render loop, before the browser clears its drawing buffer.
export function createPreviewCapture(canvas) {
  let pending;
  return {
    request(matches) {
      if (pending || !matches()) return Promise.resolve(null);
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          pending = undefined;
          resolve(null);
        }, 1200);
        pending = { matches, resolve, timer };
      });
    },
    frame() {
      if (!pending) return;
      const { matches, resolve, timer } = pending;
      pending = undefined;
      clearTimeout(timer);
      let preview = null;
      try {
        if (matches() && canvas.width && canvas.height) {
          const image = document.createElement("canvas");
          const scale = Math.min(1, 480 / Math.max(canvas.width, canvas.height));
          image.width = Math.max(1, Math.round(canvas.width * scale));
          image.height = Math.max(1, Math.round(canvas.height * scale));
          image.getContext("2d").drawImage(canvas, 0, 0, image.width, image.height);
          for (const quality of [0.8, 0.6, 0.4]) {
            const data = image.toDataURL("image/jpeg", quality);
            if (validPreviewImage(data)) {
              preview = data;
              break;
            }
          }
        }
      } catch {
        // A missing or unreadable frame must not be published.
      }
      resolve(preview);
    },
  };
}

export function validNavigation(value) {
  if (!value || typeof value !== "object") return false;
  const fields = Object.keys(value).length;
  if (value.kind === "retry") return fields === 1;
  if (value.kind === "link") {
    return fields === 4 && typeof value.path === "string" && value.path.length <= 2048 && value.path.startsWith("/") &&
      typeof value.search === "string" && value.search.length <= 8192 &&
      (value.search === "" || value.search.startsWith("?")) &&
      typeof value.hash === "string" && value.hash.length <= limit.hash &&
      (value.hash === "" || value.hash.startsWith("#"));
  }
  return fields === 3 && (value.kind === "current" || value.kind === "original") && typeof value.transfer === "boolean" &&
    optionalString(value.preset, limit.preset) && (value.preset === null || tokenPattern.test(value.preset));
}

export function packDraftUrl(input) {
  const url = new URL(input);
  if (url.pathname.length + url.search.length <= requestTargetLimit ||
    (!url.searchParams.has("code") && !url.searchParams.has("params"))) return url;
  const packed = {
    code: url.searchParams.get("code"),
    params: url.searchParams.get("params"),
    hash: url.hash,
  };
  url.searchParams.delete("code");
  url.searchParams.delete("params");
  url.searchParams.set(draftKey, "1");
  url.hash = draftFragment + encodeURIComponent(JSON.stringify(packed));
  return url;
}

export function unpackDraftUrl(input) {
  const url = new URL(input);
  const values = url.searchParams.getAll(draftKey);
  if (!values.length) return url;
  if (values.length !== 1 || values[0] !== "1" || !url.hash.startsWith(draftFragment) ||
    url.searchParams.has("code") || url.searchParams.has("params") ||
    url.hash.length > 12 * (limit.code + limit.params + limit.hash)) return null;
  try {
    const packed = JSON.parse(decodeURIComponent(url.hash.slice(draftFragment.length)));
    if (!packed || Object.keys(packed).length !== 3 ||
      !optionalString(packed.code, limit.code) || !optionalString(packed.params, limit.params) ||
      typeof packed.hash !== "string" || packed.hash.length > limit.hash ||
      (packed.hash && !packed.hash.startsWith("#"))) return null;
    url.searchParams.delete(draftKey);
    for (const key of ["code", "params"]) {
      if (packed[key] !== null) url.searchParams.set(key, packed[key]);
    }
    url.hash = packed.hash;
    return url;
  } catch {
    return null;
  }
}

export function writeDraft(input, draft) {
  const url = unpackDraftUrl(input) ?? new URL(input);
  url.searchParams.delete(draftKey);
  for (const key of ["code", "params", "mode"]) {
    const value = draft[key];
    if (value === null) url.searchParams.delete(key);
    else url.searchParams.set(key, value);
  }
  url.hash = draft.hash;
  return packDraftUrl(url);
}

export function acceptBridgeMessage(event, source, origin, generation) {
  const data = event.data;
  return event.source === source && event.origin === origin && data && data.protocol === protocol &&
    data.generation === generation ? data : null;
}

export function postBridgeMessage(target, origin, generation, message) {
  target.postMessage({ ...message, protocol, generation }, origin);
}

function documentAppOrigin() {
  return document.querySelector('meta[name="triode-app-origin"]')?.content;
}

export function canonicalAppUrl() {
  const origin = documentAppOrigin();
  const path = document.querySelector('meta[name="triode-app-path"]')?.content;
  if (!origin || !path) return null;
  const app = new URL(path, origin);
  app.search = location.search;
  app.searchParams.delete(frameKey);
  app.searchParams.delete(reviewKey);
  app.searchParams.delete(privateKey);
  app.hash = location.hash;
  return app;
}

export const reviewOnEntry = typeof location !== "undefined" && new URLSearchParams(location.search).get(reviewKey) === "1";

export const privateOnEntry = typeof location !== "undefined" &&
  new URLSearchParams(location.search).get(privateKey) === "1";

export function createRendererBridge({ snapshot: draftSnapshot, savedRevision, applySnapshot, capturePreview, restoreFocus }) {
  const origin = documentAppOrigin();
  const generation = new URLSearchParams(location.search).get(frameKey);
  if (!origin || window.parent === window || !generationPattern.test(generation ?? "")) return null;
  let revision = 0;
  let previous;
  let nextRequest = 0;
  let navigation;
  let flush;
  let ready = false;
  const send = (message) => postBridgeMessage(window.parent, origin, generation, message);

  function publish() {
    if (!draftSnapshot) return { draft: null, revision };
    const draft = draftSnapshot();
    if (!draft) return { draft: null, revision };
    const complete = savedRevision?.();
    const snapshot = validRevisionSnapshot(complete) ? complete : undefined;
    const serialized = JSON.stringify({ draft, snapshot });
    if (serialized !== previous) {
      previous = serialized;
      revision++;
    }
    if (!validDraft(draft)) {
      if (ready) send({ type: "draft-unavailable", revision });
      return { draft: null, revision };
    }
    if (ready) send({ type: "draft", draft, snapshot, revision });
    return { draft, snapshot, revision };
  }

  window.addEventListener("message", (event) => {
    const message = acceptBridgeMessage(event, window.parent, origin, generation);
    if (!message) return;
    if (message.type === "init") {
      // The parent reconnects only after the iframe has finished loading.
      if (privateOnEntry && !ready) {
        if (!applySnapshot || !validRevisionSnapshot(message.snapshot)) return;
        applySnapshot(message.snapshot);
      }
      ready = true;
      publish();
    } else if (message.type === "flush" && Number.isSafeInteger(message.request)) {
      const current = publish();
      if (!current.draft) return;
      flush = { request: message.request, revision: current.revision };
      send({ type: "flushed", ...flush, draft: current.draft, snapshot: current.snapshot });
    } else if (message.type === "ack" && flush?.request === message.request && flush.revision === message.revision) {
      const current = publish();
      send({ type: "acknowledged", request: flush.request, revision: current.revision });
      flush = undefined;
    } else if (message.type === "capture-preview" && ready && privateOnEntry && capturePreview &&
      Number.isSafeInteger(message.request) && validRevisionSnapshot(message.snapshot)) {
      const finish = (preview) => send({
        type: "preview-captured", request: message.request, preview: validPreviewImage(preview) ? preview : null,
      });
      void Promise.resolve().then(() => capturePreview(message.snapshot)).then(finish, () => finish(null));
    } else if (message.type === "stay" && navigation === message.request) {
      navigation = undefined;
      restoreFocus?.();
    }
  });

  const bridge = {
    publish,
    navigate(destination) {
      if (!ready || !validNavigation(destination) || navigation !== undefined) return;
      const current = publish();
      if (draftSnapshot && !current.draft) return;
      navigation = ++nextRequest;
      send({ type: "navigate", request: navigation, revision: current.revision, destination });
    },
    openLink(url) {
      if (url.origin === location.origin || url.origin === origin) {
        bridge.navigate({ kind: "link", path: url.pathname, search: url.search, hash: url.hash });
      } else {
        bridge.showAttribution(url.href);
      }
    },
    showAttribution(href) {
      if (ready) send({ type: "attribution", href });
    },
  };
  return bridge;
}

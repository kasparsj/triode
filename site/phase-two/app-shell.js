import {
  acceptBridgeMessage,
  draftKey,
  frameKey,
  privateKey,
  postBridgeMessage,
  reviewKey,
  sameRevisionSnapshot,
  unpackDraftUrl,
  validDraft,
  validNavigation,
  validPreviewImage,
  validRevisionSnapshot,
  writeDraft,
} from "/phase-two-bridge.js";
import "/phase-two-account-return.js";

const config = JSON.parse(document.getElementById("app-config").textContent);
const { routes, rendererOrigin, catalog = {}, revisionIds = {}, publication } = config;
const defaultCurrentExample = "textured-box-jsx";
const entryKey = "triodeAppEntry";
const storagePrefix = "triode:app-draft:";
const main = document.querySelector("#app-main");
const gallery = document.querySelector("#app-gallery");
const copy = document.querySelector("#app-copy-link");
const status = document.querySelector("#app-status");
const share = document.querySelector("#app-share-link");
const dialog = document.querySelector("#app-switch");
const switchMessage = document.querySelector("#app-switch-message");
const attributionDialog = document.querySelector("#app-attribution");
const attributionLink = document.querySelector("#app-attribution-link");
const attributionUrls = new Set(config.attribution);
let entry;
let frame;
let generation;
let revision = 0;
let canonical;
let draft;
let durable = true;
let draftUnavailable = false;
let saveTimer;
let request = 0;
let pendingFlush;
let pendingPreview;
let navigating = false;
let undoing = false;
let privateId = null;
let privateSavedSnapshot;
let sketchSnapshot;

const routeFor = (path) => Object.hasOwn(routes, path) ? routes[path] : null;
const routeIsEditor = (route) => route.kind === "current" || route.kind === "original";
const rendererEntry = () => routeFor(canonical.pathname) ?? config.route;
const say = (text) => { status.textContent = text; };

function freshEntry(position = 0) {
  return { id: crypto.randomUUID(), position, review: false, draftVersion: 0 };
}

function catalogFor(url) {
  const route = routeFor(url.pathname);
  if (route?.catalogId && Object.hasOwn(catalog, route.catalogId)) return route.catalogId;
  if (route?.kind !== "current" || url.searchParams.get("new") === "1") return null;
  const example = url.searchParams.get("example");
  return example && Object.hasOwn(catalog, example) && catalog[example].detail.startsWith("playground/")
    ? example : null;
}

export function getAccountCatalogId() {
  return publication?.id ?? (privateId !== null ? null : entry.catalogId);
}

export function getPrivateSketchId() {
  return privateId;
}

function readPrivateId(url) {
  return publication ? null : url.searchParams.get("sketch");
}

function editableSnapshot(snapshot) {
  if (!snapshot) return null;
  const { source, parameterDefaults, parameterValues, preset, mode } = snapshot;
  const editable = { source, parameterDefaults, parameterValues, preset: preset ?? "", mode };
  return validRevisionSnapshot(editable) ? editable : null;
}

function parameterFingerprint({ parameterDefaults, parameterValues }) {
  return JSON.stringify([parameterDefaults, parameterValues], (_key, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]))
      : value);
}

function rememberSavedSnapshot(snapshot) {
  const { source, preset, mode } = snapshot;
  privateSavedSnapshot = { source, preset, mode, parameters: parameterFingerprint(snapshot) };
}

function privateDraftChanged() {
  if (!sketchSnapshot || !privateSavedSnapshot) return false;
  const { source, preset, mode, parameters } = privateSavedSnapshot;
  return sketchSnapshot.source !== source || sketchSnapshot.preset !== preset || sketchSnapshot.mode !== mode ||
    parameterFingerprint(sketchSnapshot) !== parameters;
}

export function setPrivateSketchStatus(text) {
  if (privateId !== null) say(text);
}

function prettyPreset(preset) {
  const title = preset.replace(/[-_]/g, " ");
  return title.charAt(0).toUpperCase() + title.slice(1);
}

export function sketchContext() {
  const route = rendererEntry();
  const editorRevisionId = revisionIds[route.kind]?.[""]?.revisionId;
  if (privateId !== null) return { kind: "private", id: privateId, editorRevisionId };
  if (publication) {
    return sketchSnapshot && {
      kind: "fork", baseRevisionId: publication.baseRevisionId, exampleId: publication.id,
      publicationId: publication.id, title: publication.title,
    };
  }
  if (!routeIsEditor(route)) {
    const revision = revisionIds.archive?.[route.catalogId];
    return revision && {
      kind: "fork", baseRevisionId: revision.revisionId, exampleId: revision.exampleId,
      title: catalog[revision.exampleId]?.label, archive: true,
    };
  }
  if (!sketchSnapshot) return null;
  const preset = sketchSnapshot.preset;
  const revision = revisionIds[route.kind]?.[preset];
  if (revision?.exampleId) {
    return {
      kind: "fork", baseRevisionId: revision.revisionId, exampleId: revision.exampleId,
      title: catalog[revision.exampleId]?.label ?? prettyPreset(preset),
    };
  }
  return editorRevisionId && { kind: "new", baseRevisionId: editorRevisionId };
}

export async function captureSketch() {
  const active = frame;
  if (!frame || navigating || !await flushDraft() || active !== frame) return null;
  const context = sketchContext();
  if (!context || (!context.archive && !sketchSnapshot)) return null;
  return { ...context, snapshot: sketchSnapshot };
}

export async function capturePrivatePreview(revisionSnapshot) {
  const active = frame;
  const seed = editableSnapshot(revisionSnapshot);
  if (!seed || privateId === null || !active || navigating || pendingPreview ||
    !await flushDraft() || active !== frame || privateDraftChanged() || pendingPreview) return null;
  return new Promise((resolve) => {
    const token = ++request;
    pendingPreview = { token, resolve, timer: setTimeout(() => finishPreview(null), 3000) };
    postBridgeMessage(active.contentWindow, rendererOrigin, generation, {
      type: "capture-preview", request: token, snapshot: seed,
    });
  });
}

function finishPreview(preview) {
  if (!pendingPreview) return;
  const { resolve, timer } = pendingPreview;
  pendingPreview = undefined;
  clearTimeout(timer);
  resolve(preview);
}

export function clearPrivateSketch() {
  if (privateId === null) return;
  invalidateFlush();
  finishPreview(null);
  frame?.remove();
  frame = undefined;
  draft = undefined;
  privateSavedSnapshot = undefined;
  sketchSnapshot = undefined;
  say("");
}

export function showPrivateSketch(sketch) {
  const seed = editableSnapshot(sketch.snapshot);
  if (!seed || sketch.id !== privateId || sketch.snapshot.rendererPath !== rendererEntry().rendererPath) return false;
  rememberSavedSnapshot(seed);
  showFrame(canonical, true, seed);
  return true;
}

export function markPrivateSketchSaved(sketch) {
  const saved = editableSnapshot(sketch.snapshot);
  if (!saved || sketch.id !== privateId) return;
  rememberSavedSnapshot(saved);
  if (draft) draft.dirty = privateDraftChanged();
}

export async function checkpointForAccount() {
  if (navigating) return null;
  const active = frame;
  if ((privateId === null || active) && (!await flushDraft() || active !== frame)) return null;
  saveDraft();
  if (!durable) return null;
  return {
    href: canonical.href,
    entry: { ...entry },
    catalogId: getAccountCatalogId(),
    ...(publication && { publicationId: publication.id }),
    sketch: sketchContext(),
    snapshot: sketchSnapshot,
  };
}

function clearTransport(url) {
  url.searchParams.delete(frameKey);
  url.searchParams.delete(reviewKey);
  url.searchParams.delete(privateKey);
  return url;
}

function selectInitialPreset(url) {
  const query = url.searchParams;
  if (publication) {
    clearDraftKeys(url);
    query.delete("sketch");
    url.hash = "";
    return url;
  }
  if (readPrivateId(url) !== null) {
    clearDraftKeys(url);
    url.hash = "";
    return url;
  }
  const draftQuery = unpackDraftUrl(url)?.searchParams;
  if (routeFor(url.pathname)?.kind === "current" && !query.has("example") && draftQuery && !draftQuery.has("code") &&
    query.get("new") !== "1" && Object.hasOwn(catalog, defaultCurrentExample)) {
    query.set("example", defaultCurrentExample);
  }
  return url;
}

function readCheckpoint(entry, url) {
  if (readPrivateId(url) !== null) return null;
  try {
    const saved = JSON.parse(sessionStorage.getItem(storagePrefix + entry.id));
    if (typeof saved?.href === "string" && (saved.draftVersion ?? 0) >= (entry.draftVersion ?? 0) &&
      new URL(saved.href).origin === url.origin &&
      new URL(saved.href).pathname === url.pathname &&
      (!publication || saved.publicationRevision === publication.revisionId)) return saved;
  } catch {
    // When storage is unavailable, the current entry URL is the recovery record.
  }
  return null;
}

function writeHistory() {
  clearTimeout(saveTimer);
  const review = Boolean(entry.review || draft?.review);
  try {
    if (location.href !== canonical.href || history.state?.[entryKey]?.review !== review ||
      history.state?.[entryKey]?.draftVersion !== entry.draftVersion) {
      history.replaceState({ ...history.state, [entryKey]: { ...entry, review } }, "", canonical);
    }
    return location.href === canonical.href && history.state?.[entryKey]?.review === review &&
      history.state?.[entryKey]?.draftVersion === entry.draftVersion;
  } catch {
    return false;
  }
}

function saveDraft() {
  if (privateId !== null) return;
  const review = Boolean(entry.review || draft?.review);
  let stored = false;
  try {
    sessionStorage.setItem(storagePrefix + entry.id,
      JSON.stringify({
        href: canonical.href, review, draftVersion: entry.draftVersion,
        ...(publication && { publicationRevision: publication.revisionId, snapshot: sketchSnapshot }),
      }));
    stored = true;
  } catch {
    // The full canonical URL can carry the draft when session storage is unavailable.
  }
  clearTimeout(saveTimer);
  durable = stored || (!publication && writeHistory()) || Boolean(publication && !draft?.dirty);
  if (stored) saveTimer = setTimeout(writeHistory, 200);
  if (!durable) say("Could not save this draft. Keep this editor open and try again.");
}

function updateGalleryLink() {
  const url = new URL((publication ? "" : config.route.mount) + "/index.html", location.origin);
  const browse = /^index\.html(?:\?([^#]*))?$/.exec(canonical.searchParams.get("return") ?? "")?.[1];
  const params = new URLSearchParams(browse);
  for (const key of ["q", "technique", "backend"]) {
    const value = (key === "backend" && canonical.searchParams.get(key)) || params.get(key);
    if (value) url.searchParams.set(key, value);
  }
  gallery.href = url.href;
}

function invalidateFlush() {
  if (!pendingFlush) return;
  clearTimeout(pendingFlush.timer);
  const resolve = pendingFlush.resolve;
  pendingFlush = undefined;
  resolve(false);
}

function showFrame(url, review, seed) {
  clearTimeout(saveTimer);
  invalidateFlush();
  finishPreview(null);
  draft = undefined;
  sketchSnapshot = undefined;
  revision = 0;
  durable = true;
  draftUnavailable = false;
  canonical = url;
  privateId = readPrivateId(url);
  if (privateId === null) privateSavedSnapshot = undefined;
  updateGalleryLink();
  if (privateId !== null && !seed) {
    clearPrivateSketch();
    copy.hidden = true;
    share.hidden = true;
    return;
  }

  const route = rendererEntry();
  if (!route.rendererPath) return;
  generation = crypto.randomUUID();
  copy.hidden = Boolean(seed && !publication);
  copy.disabled = !publication && routeIsEditor(route);
  share.hidden = true;

  const source = new URL(route.rendererPath, rendererOrigin);
  if (publication) {
    const backend = canonical.searchParams.get("backend");
    if (backend) source.searchParams.set("backend", backend);
  } else {
    source.search = canonical.search;
    source.searchParams.delete("sketch");
    source.hash = canonical.hash;
  }
  if (seed) source.searchParams.set(privateKey, "1");
  source.searchParams.set(frameKey, generation);
  if (review) source.searchParams.set(reviewKey, "1");
  const next = document.createElement("iframe");
  next.title = main.getAttribute("aria-label");
  next.referrerPolicy = "no-referrer";
  next.setAttribute("sandbox", "allow-scripts allow-same-origin");
  next.allow = routeIsEditor(route)
    ? "camera; microphone; display-capture; autoplay; fullscreen"
    : "fullscreen";
  next.src = source.href;
  next.addEventListener("load", () => {
    if (frame !== next) return;
    postBridgeMessage(next.contentWindow, rendererOrigin, generation, { type: "init", ...(seed && { snapshot: seed }) });
  });
  if (frame) frame.replaceWith(next);
  else main.append(next);
  frame = next;
}

function receiveDraft(message) {
  const { revision: nextRevision, draft: snapshot } = message;
  if (!routeIsEditor(rendererEntry()) || !Number.isSafeInteger(nextRevision) ||
    nextRevision <= revision || !validDraft(snapshot)) return false;
  const firstDraft = !draft;
  sketchSnapshot = editableSnapshot(message.snapshot);
  entry.draftVersion = (entry.draftVersion ?? 0) + 1;
  revision = nextRevision;
  const edited = publication
    ? !sameRevisionSnapshot(sketchSnapshot, publishedSeed)
    : snapshot.code !== null || snapshot.params !== null || (!firstDraft && draft.mode !== snapshot.mode);
  draft = {
    ...snapshot,
    dirty: Boolean(draft?.dirty || snapshot.dirty || edited),
    review: Boolean(draft?.review || snapshot.review || edited),
  };
  const recovered = draftUnavailable;
  draftUnavailable = false;
  if (recovered) say("");
  if (privateId !== null) {
    draft.dirty = privateDraftChanged();
  } else {
    if (!publication) canonical = writeDraft(new URL(canonical), draft);
    saveDraft();
    copy.disabled = false;
  }
  if (!share.hidden) share.value = publication ? publishedLink : canonical.href;
  if (firstDraft) window.dispatchEvent(new Event("triode:app-draft"));
  return true;
}

function flushDraft() {
  if (pendingFlush) return pendingFlush.promise;
  if (!routeIsEditor(rendererEntry())) return Promise.resolve(true);
  if (!draft || draftUnavailable || !frame?.contentWindow) return Promise.resolve(false);
  const flush = { token: ++request, timer: setTimeout(invalidateFlush, 1800) };
  flush.promise = new Promise((resolve) => {
    flush.resolve = resolve;
  });
  pendingFlush = flush;
  postBridgeMessage(frame.contentWindow, rendererOrigin, generation, { type: "flush", request: flush.token });
  return flush.promise;
}

function clearDraftKeys(url) {
  for (const key of ["example", "new", "code", "params", "mode", draftKey]) url.searchParams.delete(key);
}

function navigationUrl(destination) {
  if (!validNavigation(destination)) return null;
  if (destination.kind === "retry") return canonical;
  if ((privateId !== null || publication) && destination.transfer) return null;
  if (destination.kind === "link") {
    const match = routeFor(destination.path);
    if (!match) return null;
    const url = new URL(match.path, location.origin);
    url.search = destination.search;
    url.hash = destination.hash;
    url.searchParams.delete("auth");
    url.searchParams.delete("flow");
    url.searchParams.delete("sketch");
    if (privateId !== null || publication) {
      clearDraftKeys(url);
      url.hash = "";
    }
    return clearTransport(url);
  }
  const suffix = destination.kind === "current" ? "/playground/index.html" : "/legacy-playground/playground/index.html";
  const route = routeFor(config.route.mount + suffix);
  if (!route) return null;
  const url = new URL(route.path, location.origin);
  const previous = destination.transfer ? canonical : unpackDraftUrl(canonical) ?? new URL(canonical);
  url.search = previous.search;
  url.hash = previous.hash;
  if (!destination.transfer) clearDraftKeys(url);
  url.searchParams.delete("sketch");
  if (destination.preset !== null) url.searchParams.set("example", destination.preset);
  else if (!destination.transfer && destination.kind === "current") url.searchParams.set("new", "1");
  return url;
}

function confirmSwitch() {
  switchMessage.textContent = privateId === null ? "Use Back to return to this draft." :
    "Switching will discard unsaved changes. You can reopen the saved draft in My Sketches.";
  dialog.returnValue = "";
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "accept"), { once: true });
  });
}

async function navigate(destination, rendererRequest) {
  if (navigating) {
    if (rendererRequest) stay(rendererRequest);
    return;
  }
  const initialDestination = navigationUrl(destination);
  if (!initialDestination) {
    if (rendererRequest) stay(rendererRequest);
    return;
  }

  const originalFrame = frame;
  navigating = true;
  copy.disabled = true;
  if (originalFrame) originalFrame.inert = true;
  try {
    const leaveFailedRenderer = destination.kind === "link" && routeFor(initialDestination.pathname)?.kind === "gallery" &&
      !draft && !draftUnavailable;
    if (frame && !leaveFailedRenderer && !await flushDraft()) {
      say("The editor could not confirm the latest draft. Try again.");
      return;
    }
    if (frame !== originalFrame) return;
    if (!durable) {
      saveDraft();
      if (!durable) return;
    }
    if (draft?.dirty && destination.kind !== "retry") {
      const confirmedRevision = revision;
      if (!await confirmSwitch()) return;
      if (frame !== originalFrame || !await flushDraft() || revision !== confirmedRevision) {
        say("The draft changed. Try switching again.");
        return;
      }
    }
    if (!durable) return;
    if (frame !== originalFrame) return;
    const next = navigationUrl(destination);
    const route = next && routeFor(next.pathname);
    if (!route && !(publication && destination.kind === "retry")) return;
    if (destination.kind === "retry") {
      showFrame(next, true, privateId !== null || publication ? sketchSnapshot : undefined);
      return;
    }
    if (!route.rendererPath || publication) {
      location.assign(next);
      return;
    }
    const nextEntry = {
      ...freshEntry(entry.position + 1),
      review: Boolean(destination.transfer),
      catalogId: destination.transfer ? entry.catalogId : catalogFor(next),
    };
    try {
      history.pushState({ [entryKey]: nextEntry }, "", next);
    } catch {
      say("Could not open the next sketch. Your draft is still here.");
      return;
    }
    entry = nextEntry;
    say("");
    showFrame(next, nextEntry.review);
    window.dispatchEvent(new Event("triode:app-entry"));
  } finally {
    if (originalFrame) originalFrame.inert = false;
    navigating = false;
    if (frame === originalFrame) {
      copy.disabled = !publication && routeIsEditor(rendererEntry()) && (!draft || draftUnavailable);
      if (rendererRequest) stay(rendererRequest);
    }
  }
}

function stay(rendererRequest) {
  postBridgeMessage(frame.contentWindow, rendererOrigin, generation, { type: "stay", request: rendererRequest });
}

function showAttribution(href) {
  const route = rendererEntry();
  if (!route?.rendererPath || document.querySelector("dialog[open]")) return;
  const license = route.mount + "/assets/licenses/threejs-r157.txt";
  const destination = route.kind === "current" && href === rendererOrigin + license
    ? new URL(license, location.origin).href
    : attributionUrls.has(href) ? href : null;
  if (!destination) return;
  attributionLink.href = destination;
  attributionLink.textContent = destination;
  attributionDialog.showModal();
  attributionLink.focus();
}

window.addEventListener("message", (event) => {
  const message = acceptBridgeMessage(event, frame?.contentWindow, rendererOrigin, generation);
  if (!message) return;
  if (message.type === "preview-captured" && pendingPreview?.token === message.request) {
    finishPreview(!privateDraftChanged() && validPreviewImage(message.preview) ? message.preview : null);
  } else if (message.type === "attribution") showAttribution(message.href);
  else if (message.type === "draft") receiveDraft(message);
  else if (message.type === "draft-unavailable" && routeIsEditor(rendererEntry()) &&
    Number.isSafeInteger(message.revision) && message.revision > revision) {
    revision = message.revision;
    draftUnavailable = true;
    durable = false;
    clearTimeout(saveTimer);
    invalidateFlush();
    copy.disabled = !publication;
    share.hidden = true;
    say("This draft cannot fit in a share link. Shorten it before switching sketches.");
  } else if (message.type === "flushed" && pendingFlush && message.request === pendingFlush.token &&
    validDraft(message.draft)) {
    receiveDraft(message);
    if (message.revision !== revision) return invalidateFlush();
    pendingFlush.revision = revision;
    postBridgeMessage(frame.contentWindow, rendererOrigin, generation,
      { type: "ack", request: message.request, revision });
  } else if (message.type === "acknowledged" && pendingFlush && message.request === pendingFlush.token) {
    const { resolve, timer, revision: acknowledged } = pendingFlush;
    pendingFlush = undefined;
    clearTimeout(timer);
    resolve(acknowledged === revision && message.revision === revision &&
      (privateId === null || Boolean(sketchSnapshot)));
  } else if (message.type === "navigate" && Number.isSafeInteger(message.request) &&
    message.revision === revision && validNavigation(message.destination)) {
    void navigate(message.destination, message.request);
  }
});

window.addEventListener("popstate", () => {
  const next = history.state?.[entryKey];
  if (undoing && next?.id === entry.id) {
    undoing = false;
    return;
  }
  if (next?.id === entry.id) return;
  if (!durable && Number.isInteger(next?.position)) {
    undoing = true;
    history.go(entry.position - next.position);
    say("Could not save this draft. Keep this editor open and try again.");
    return;
  }
  if (dialog.open) dialog.close();
  const url = selectInitialPreset(clearTransport(new URL(location.href)));
  entry = next ?? { ...freshEntry(), catalogId: catalogFor(url) };
  const saved = readCheckpoint(entry, url);
  if (saved) entry.draftVersion = saved.draftVersion ?? entry.draftVersion;
  showFrame(saved ? new URL(saved.href) : url, true);
  writeHistory();
  window.dispatchEvent(new Event("triode:app-entry"));
});

window.addEventListener("pageshow", ({ persisted }) => {
  if (persisted && publication) location.reload();
  else if (persisted && privateId === null) showFrame(canonical, true);
});

window.addEventListener("beforeunload", (event) => {
  if (durable) return;
  event.preventDefault();
  event.returnValue = true;
});

function clipboardFallback() {
  share.value = publication ? publishedLink : canonical.href;
  share.hidden = false;
  share.select();
  share.focus();
  say("Clipboard blocked. Copy the selected link.");
}

copy.addEventListener("click", async (event) => {
  if (!event.isTrusted || navigating || privateId !== null) return;
  const currentFrame = frame;
  const acknowledgedLink = publication ? Promise.resolve(publishedLink) : flushDraft().then((acknowledged) => {
    if (!acknowledged || frame !== currentFrame) throw new Error("Editor did not confirm the link");
    return canonical.href;
  });
  try {
    if (navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
      // Start the clipboard operation during the trusted click. Its contents can follow the draft acknowledgement.
      await navigator.clipboard.write([new ClipboardItem({
        "text/plain": acknowledgedLink.then((href) => new Blob([href], { type: "text/plain" })),
      })]);
    } else {
      await navigator.clipboard.writeText(await acknowledgedLink);
    }
    if (frame !== currentFrame) return;
    writeHistory();
    share.hidden = true;
    say("Link copied.");
  } catch {
    try {
      await acknowledgedLink;
      if (frame === currentFrame) clipboardFallback();
    } catch {
      say("The editor could not confirm the latest link. Try again.");
    }
  }
});

gallery.addEventListener("click", (event) => {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
  event.preventDefault();
  const url = new URL(gallery.href);
  void navigate({ kind: "link", path: url.pathname, search: url.search, hash: url.hash });
});

const publishedSeed = editableSnapshot(publication?.snapshot);
const publishedLink = publication && new URL("/s/" + publication.id, location.origin).href;
const url = selectInitialPreset(clearTransport(new URL(location.href)));
entry = history.state?.[entryKey] ?? { ...freshEntry(), catalogId: catalogFor(url) };
try {
  history.replaceState({ ...history.state, [entryKey]: entry }, "");
} catch {
  // The frame can still hold the editor while storage recovers.
}
const saved = readCheckpoint(entry, url);
if (saved) entry.draftVersion = saved.draftVersion ?? entry.draftVersion;
showFrame(saved ? new URL(saved.href) : url, Boolean(publication || saved?.review || entry.review),
  publication && (editableSnapshot(saved?.snapshot) ?? publishedSeed));
if (privateId !== null) writeHistory();

import { accountReturn, finishAccountReturn, saveAccountReturn } from "/phase-two-account-return.js";
import { unpackDraftUrl } from "/phase-two-bridge.js";
import { mountSketches } from "/phase-three-sketches.js";
import { mountModeration } from "/phase-four-moderation.js";

const gallery = document.querySelector("#sketch-library");
const appShell = document.querySelector("#app-main") ? await import("/phase-two-app-shell.js") : null;
const detailConfig = appShell ? JSON.parse(document.querySelector("#app-config").textContent) : null;
const publication = detailConfig?.publication;
const communityGallery = gallery && ["/", "/index.html"].includes(location.pathname);
const publicationGrid = communityGallery ? gallery.querySelector(".examples-grid") : null;
const publicationStatus = publicationGrid && document.createElement("p");
if (publicationStatus) {
  publicationStatus.setAttribute("role", "status");
  publicationStatus.hidden = true;
  publicationGrid.before(publicationStatus);
}
const publicationPath = "/api/publications";
const isPublication = (id) => typeof id === "string" && /^p-[a-f0-9]{16}$/.test(id);
let galleryLoad = 0;
const providerNames = { github: "GitHub", google: "Google" };
const hearts = new Map();
const busy = new Set();
const buttons = new Map();
let account;
let detailHeart;
let pendingIntent = null;
let initialLoad;
let authorizedReturn = accountReturn?.outcome === "success" ? accountReturn : null;
let resuming = false;
let startAttempt = 0;
let sessionRevision = 0;
let accountLoad = 0;
let heartRevision = 0;
let signingOut = false;
const sessionUpdates = typeof BroadcastChannel === "function" ? new BroadcastChannel("triode:session") : null;

const toolbar = document.createElement("section");
toolbar.id = "account-toolbar";
toolbar.setAttribute("aria-label", "Account");
toolbar.hidden = true;
const accountButton = document.createElement("button");
accountButton.type = "button";
const accountStatus = document.createElement("span");
accountStatus.setAttribute("role", "status");
const retry = document.createElement("button");
retry.type = "button";
retry.textContent = "Retry";
retry.hidden = true;
toolbar.append(accountButton, accountStatus, retry);
if (gallery) gallery.querySelector(".gallery-heading").after(toolbar);
else document.querySelector(".app-toolbar")?.append(toolbar);

const dialog = document.createElement("dialog");
dialog.id = "account-dialog";
dialog.setAttribute("aria-labelledby", "account-title");
document.body.append(dialog);
const sketches = mountSketches({
  toolbar, appShell, api, signIn: openAccount, say,
  hasPendingFork: () => authorizedReturn?.intent?.kind === "fork", refreshSession: reloadSession,
});
const syncModeration = mountModeration({ toolbar, publication, api });

function say(text, allowRetry = false) {
  accountStatus.textContent = text;
  retry.hidden = !allowRetry;
}

async function api(path, { method = "GET", data, csrf } = {}) {
  const headers = {};
  if (data !== undefined) headers["Content-Type"] = "application/json";
  if (csrf) headers["X-CSRF-Token"] = csrf;
  const response = await fetch(path, {
    method, headers, cache: "no-store",
    ...(data !== undefined && { body: JSON.stringify(data) }),
  });
  if (!response.ok) {
    const error = new Error("Account request failed");
    error.status = response.status;
    throw error;
  }
  return response.status === 204 ? null : response.json();
}

function caption(action, options = {}) {
  const button = document.createElement("button");
  button.type = options.type ?? "button";
  button.textContent = action;
  if (options.action) button.addEventListener("click", options.action);
  return button;
}

function renderHeart(button, id) {
  const membership = hearts.get(id);
  const count = membership?.count ?? (publication && publication.id === id ? publication.heart.count : undefined);
  const selected = membership?.selected === true;
  button.textContent = (selected ? "♥" : "♡") + (count === undefined ? "" : " " + count);
  button.setAttribute("aria-pressed", String(selected));
  button.disabled = signingOut || busy.has(id) || pendingHeart(id) || Boolean(account?.profile && !membership);
}

function pendingHeart(id) {
  return authorizedReturn?.intent?.kind === "heart" && authorizedReturn.intent.id === id;
}

function clearAuthorizedReturn() {
  const id = authorizedReturn?.intent?.id;
  authorizedReturn = null;
  finishAccountReturn();
  sketches.render();
  if (id) updateHeart(id);
}

function heartButton(id, label) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "account-heart";
  button.setAttribute("aria-label", "Heart " + label);
  renderHeart(button, id);
  button.addEventListener("click", (event) => {
    if (!event.isTrusted) return;
    if (!account?.profile) {
      openAccount({ kind: "heart", id, selected: true });
    } else {
      void setHeart(id, hearts.get(id)?.selected !== true);
    }
  });
  return button;
}

function updateHeart(id) {
  const galleryHeart = buttons.get(id);
  if (galleryHeart) renderHeart(galleryHeart, id);
  if (detailHeart && appShell.getAccountCatalogId() === id) renderHeart(detailHeart, id);
}

function syncDetail() {
  if (!appShell) return;
  detailHeart?.remove();
  detailHeart = undefined;
  const id = appShell.getAccountCatalogId();
  if (account?.enabled && id && (publication || Object.hasOwn(detailConfig.catalog, id))) {
    detailHeart = heartButton(id, publication?.title ?? detailConfig.catalog[id].label);
    toolbar.prepend(detailHeart);
  }
}

function syncAccount() {
  sketches.sync(signingOut ? undefined : account);
  syncModeration(signingOut ? undefined : account);
  toolbar.hidden = !account?.enabled;
  if (!account?.enabled) {
    for (const button of buttons.values()) button.remove();
    buttons.clear();
    syncDetail();
    return;
  }
  accountButton.textContent = account.profile ? "Profile" : "Sign in";
  if (gallery && !buttons.size) {
    for (const card of gallery.querySelectorAll("article[data-sketch]:not([data-publication])")) {
      const id = card.dataset.sketch;
      const button = heartButton(id, card.querySelector("h2").textContent);
      buttons.set(id, button);
      card.append(button);
    }
  }
  for (const id of buttons.keys()) updateHeart(id);
  syncDetail();
}

function publicationCard(item) {
  const card = document.createElement("article");
  card.className = "sketch-card";
  card.dataset.sketch = item.id;
  card.dataset.publication = "";
  const link = document.createElement("a");
  link.href = "/s/" + item.id;
  link.setAttribute("aria-labelledby", "sketch-title-" + item.id);
  const img = document.createElement("img");
  img.src = item.previewUrl;
  img.alt = "";
  img.width = 480;
  img.height = 270;
  img.loading = "lazy";
  const heading = document.createElement("h2");
  heading.id = "sketch-title-" + item.id;
  heading.textContent = item.title;
  const author = document.createElement("p");
  author.className = "sketch-tags";
  author.textContent = "By " + item.author;
  link.append(img, heading, author);
  hearts.set(item.id, item.heart);
  const button = heartButton(item.id, item.title);
  button.disabled ||= !account?.enabled;
  buttons.set(item.id, button);
  card.append(link, button);
  return card;
}

function replacePublications(publications, failure = "") {
  for (const card of publicationGrid.querySelectorAll("[data-publication]")) {
    buttons.delete(card.dataset.sketch);
    hearts.delete(card.dataset.sketch);
    card.remove();
  }
  publicationGrid.prepend(...publications.map(publicationCard));
  publicationStatus.textContent = failure;
  publicationStatus.hidden = !failure;
  gallery.dispatchEvent(new Event("triode:publications"));
}

async function loadPublicationGallery() {
  if (!publicationGrid) return;
  const load = ++galleryLoad;
  const session = sessionRevision;
  const current = () => load === galleryLoad && session === sessionRevision;
  try {
    const { publications } = await api(publicationPath);
    if (current()) replacePublications(publications);
  } catch {
    if (current()) replacePublications([], "Published sketches are unavailable. Reload to try again.");
  }
}

function clearHeartState() {
  sessionRevision++;
  hearts.clear();
  busy.clear();
  for (const id of buttons.keys()) updateHeart(id);
  if (appShell) syncDetail();
}

async function loadAccount() {
  const load = ++accountLoad;
  let session = sessionRevision;
  try {
    const current = await api("/api/me");
    if (load !== accountLoad || session !== sessionRevision) return;
    if (current.csrf !== account?.csrf) {
      clearHeartState();
      session = sessionRevision;
    }
    account = current;
    syncAccount();
  } catch {
    return;
  }
  await loadPublicationGallery();
  if (load !== accountLoad || session !== sessionRevision || !account?.enabled) return;
  const membershipRevision = heartRevision;
  try {
    const data = await api("/api/hearts");
    if (load !== accountLoad || session !== sessionRevision || membershipRevision !== heartRevision) return;
    for (const [id, membership] of Object.entries(data.hearts)) {
      hearts.set(id, membership);
      updateHeart(id);
    }
    if (publication) {
      const membership = await api(publicationPath + "/" + publication.id + "/heart");
      if (load === accountLoad && session === sessionRevision && membershipRevision === heartRevision) {
        hearts.set(publication.id, membership);
        updateHeart(publication.id);
      }
    }
  } catch {
    if (load === accountLoad && session === sessionRevision) say("Heart counts are unavailable.");
  }
}

async function setHeart(id, selected) {
  if (signingOut || busy.has(id) || pendingHeart(id)) return;
  const session = sessionRevision;
  heartRevision++;
  busy.add(id);
  updateHeart(id);
  const route = isPublication(id) ? publicationPath + "/" + id + "/heart" : "/api/hearts/" + encodeURIComponent(id);
  const options = { method: selected ? "PUT" : "DELETE", csrf: account.csrf };
  try {
    let membership;
    try {
      membership = await api(route, options);
    } catch {
      if (session !== sessionRevision) return;
      const observed = await api(route);
      if (session !== sessionRevision) return;
      membership = observed.selected === selected ? observed : await api(route, options);
    }
    if (session === sessionRevision) {
      hearts.set(id, membership);
      say("");
    }
  } catch {
    if (session === sessionRevision) say("Could not save your heart. Try again.");
  } finally {
    if (session === sessionRevision) {
      busy.delete(id);
      updateHeart(id);
    }
  }
}

function galleryCheckpoint() {
  const url = new URL(location.href);
  const search = gallery.querySelector(".sketch-search").elements.q.value.trim();
  const technique = gallery.querySelector("[data-filter][aria-pressed=true]")?.dataset.filter?.toLowerCase();
  if (search) url.searchParams.set("q", search);
  else url.searchParams.delete("q");
  if (technique) url.searchParams.set("technique", technique);
  else url.searchParams.delete("technique");
  return { href: url.href, scroll: scrollY };
}

async function start(provider, menu) {
  const attempt = ++startAttempt;
  const selectedAction = pendingIntent;
  for (const button of menu.querySelectorAll("[data-provider]")) button.disabled = true;
  try {
    const checkpoint = appShell ? await appShell.checkpointForAccount() : galleryCheckpoint();
    const forking = selectedAction?.kind === "fork";
    const fork = forking && checkpoint?.sketch?.kind === "fork" && checkpoint.sketch.baseRevisionId === selectedAction.revisionId
      ? { ...checkpoint.sketch, snapshot: checkpoint.snapshot, requestId: crypto.randomUUID() } : undefined;
    if (!checkpoint || (appShell && selectedAction?.kind === "heart" && checkpoint.catalogId !== selectedAction.id) ||
      (forking && (!fork || (!fork.archive && !fork.snapshot)))) {
      say("The editor could not save the latest draft. Try again.");
      dialog.close();
      return;
    }
    if (!dialog.open || attempt !== startAttempt) return;
    const target = new URL(checkpoint.href);
    const result = await api("/api/auth/start/" + provider, {
      method: "POST",
      data: { returnPath: target.pathname, ...(selectedAction && { intent: selectedAction }) },
    });
    if (!dialog.open || attempt !== startAttempt) return;
    const destination = new URL(result.authorizationUrl);
    const expected = { github: "https://github.com", google: "https://accounts.google.com" };
    if (destination.origin !== expected[provider] && destination.origin !== location.origin) {
      throw new Error("Unexpected sign-in destination");
    }
    const fingerprint = checkpoint.publicationId ? await draftFingerprint(checkpoint.snapshot) : undefined;
    if (!dialog.open || attempt !== startAttempt) return;
    if (!saveAccountReturn(result.state, { ...checkpoint, intent: selectedAction, fork, fingerprint })) {
      say("Sign-in needs storage to return to this page. Your draft is still here.");
      dialog.close();
      return;
    }
    location.assign(destination);
  } catch {
    if (attempt === startAttempt) {
      say("Could not start sign-in. Try again.");
      dialog.close();
    }
  } finally {
    for (const button of menu.querySelectorAll("[data-provider]")) button.disabled = false;
  }
}

async function draftFingerprint(snapshot) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(snapshot)));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function openAccount(intent = null) {
  if (!account?.enabled || dialog.open) return;
  pendingIntent = intent;
  const form = document.createElement("form");
  form.method = "dialog";
  const title = document.createElement("h2");
  title.id = "account-title";
  form.append(title);
  const menu = document.createElement("menu");
  if (account.profile) {
    title.textContent = "Profile";
    const label = document.createElement("label");
    label.textContent = "Display name";
    const name = document.createElement("input");
    name.name = "displayName";
    name.required = true;
    name.maxLength = 80;
    name.value = account.profile.displayName;
    label.append(name);
    form.append(label);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const save = event.submitter;
      const session = sessionRevision;
      save.disabled = true;
      try {
        const current = await api("/api/me", { method: "PATCH", data: { displayName: name.value }, csrf: account.csrf });
        if (session !== sessionRevision) return;
        account = current;
        dialog.close();
        syncAccount();
        say("Profile saved.");
      } catch {
        if (session === sessionRevision) {
          say("Could not save your profile. Try again.");
          dialog.close();
        }
      } finally {
        save.disabled = false;
      }
    });
    menu.append(caption("Save", { type: "submit" }), caption("Sign out", { action: async () => {
      if (signingOut) return;
      signingOut = true;
      const csrf = account.csrf;
      clearHeartState();
      try {
        await api("/api/auth/sign-out", { method: "POST", csrf });
        clearAuthorizedReturn();
        // Clear personalized controls before waiting for a fresh read.
        account = { ...account, profile: null, csrf: null };
        sessionUpdates?.postMessage("refresh");
        dialog.close();
        signingOut = false;
        syncAccount();
        say("Signed out.");
      } catch {
        signingOut = false;
        dialog.close();
        say("Could not sign out. Try again.");
      } finally {
        await loadAccount();
      }
    } }));
  } else {
    title.textContent = {
      heart: "Sign in to heart this sketch",
      fork: "Sign in to fork this sketch",
    }[intent?.kind] ?? "Sign in";
    for (const [provider, name] of Object.entries(providerNames)) {
      if (!account.providers.includes(provider)) continue;
      const button = caption("Continue with " + name, { action: () => void start(provider, menu) });
      button.dataset.provider = provider;
      menu.append(button);
    }
  }
  menu.append(caption("Cancel", { action: () => dialog.close() }));
  form.append(menu);
  dialog.replaceChildren(form);
  dialog.showModal();
}

async function resume() {
  await initialLoad;
  const record = authorizedReturn;
  if (!record || resuming) return;
  if (!account?.enabled || !account.profile) {
    if (account) clearAuthorizedReturn();
    return;
  }
  if (!record.intent) {
    clearAuthorizedReturn();
    say("Signed in.");
    return;
  }
  resuming = true;
  retry.disabled = true;
  const session = sessionRevision;
  const csrf = account.csrf;
  try {
    if (appShell) {
      const checkpoint = await appShell.checkpointForAccount();
      if (!checkpoint) {
        if (session === sessionRevision) say("Signed in. The editor could not confirm your draft.", true);
        return;
      }
      const expected = unpackDraftUrl(record.href);
      const actual = unpackDraftUrl(checkpoint.href);
      const unchanged = actual && expected && actual.hash === expected.hash &&
        ["code", "params", "mode"].every((key) => actual.searchParams.get(key) === expected.searchParams.get(key)) &&
        (!checkpoint.publicationId || record.fingerprint === await draftFingerprint(checkpoint.snapshot));
      if (checkpoint.entry.id !== record.entry.id ||
        (record.intent.kind === "heart" && checkpoint.catalogId !== record.intent.id) || !unchanged) {
        clearAuthorizedReturn();
        say("Your draft changed during sign-in. Review it before trying again.");
        return;
      }
    }
    if (session !== sessionRevision) return;
    const result = await api("/api/auth/resume", { method: "POST", data: { state: record.state }, csrf });
    if (session !== sessionRevision) return;
    const intent = result.intent;
    if (intent?.kind === "heart" && intent.id === record.intent.id) {
      hearts.set(intent.id, { count: intent.count, selected: intent.selected });
      updateHeart(intent.id);
    }
    if (record.intent.kind === "fork") {
      if (!record.fork || intent?.kind !== "fork" || intent.revisionId !== record.fork.baseRevisionId) {
        clearAuthorizedReturn();
        say("Signed in. Try forking this sketch again.");
        return;
      }
      const result = await sketches.createSketch(record.fork, { flow: record.state, requestId: record.fork.requestId });
      if (!result || session !== sessionRevision) return;
      clearAuthorizedReturn();
      sketches.open(result);
      return;
    }
    clearAuthorizedReturn();
    say("Signed in.");
  } catch {
    if (session === sessionRevision) {
      say(record.intent.kind === "fork" ? "Signed in. Your fork could not be saved." :
        "Signed in. Your heart could not be saved.", true);
    }
  } finally {
    resuming = false;
    retry.disabled = false;
  }
}

accountButton.addEventListener("click", () => openAccount());
retry.addEventListener("click", () => void resume());
dialog.addEventListener("close", () => {
  pendingIntent = null;
  startAttempt++;
});
window.addEventListener("triode:app-entry", () => {
  syncDetail();
  sketches.sync(account);
});
window.addEventListener("triode:app-draft", () => void resume());
function reloadSession() {
  account = undefined;
  clearHeartState();
  syncAccount();
  void loadAccount();
}

sessionUpdates?.addEventListener("message", (event) => {
  if (event.data === "refresh" && !signingOut) reloadSession();
});
window.addEventListener("pageshow", ({ persisted }) => {
  if (persisted) reloadSession();
});
window.addEventListener("triode:publication-removed", () => void loadPublicationGallery());
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && appShell?.getPrivateSketchId() && !signingOut) void loadAccount();
});

if (gallery || appShell) {
  initialLoad = loadAccount();
  await initialLoad;
  if (accountReturn?.outcome === "success" && account?.profile) sessionUpdates?.postMessage("refresh");
  if (accountReturn && Number.isFinite(accountReturn.scroll)) {
    const heart = buttons.get(accountReturn.intentId);
    requestAnimationFrame(() => {
      heart?.focus({ preventScroll: true });
      scrollTo(0, accountReturn.scroll);
    });
  }
  if (accountReturn?.outcome === "cancel") say("Sign-in canceled.");
  if (accountReturn?.outcome === "failed") say("Sign-in failed. Try again.");
  if (accountReturn?.outcome === "expired") say("This sign-in attempt expired. Try again.");
  await resume();
}

window.addEventListener("triode:auth-canceled", ({ detail }) => {
  if (gallery && Number.isFinite(detail.scroll)) {
    buttons.get(detail.intentId)?.focus({ preventScroll: true });
    scrollTo(0, detail.scroll);
  }
  say("Sign-in canceled.");
});

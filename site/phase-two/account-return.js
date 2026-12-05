const pendingKey = "triode:account-action";
const recoveryKey = "triode:account-checkpoint";
const entryKey = "triodeAppEntry";
const statePattern = /^[A-Za-z0-9_-]{43}$/;
const ttl = 10 * 60 * 1000;

function sameEntry(left, right) {
  const index = (url) => url.pathname.endsWith("/") ? url.pathname + "index.html" : url.pathname;
  return left.origin === right.origin && index(left) === index(right);
}

function readRecord(key) {
  try {
    return JSON.parse(sessionStorage.getItem(key));
  } catch {
    return null;
  }
}

function removeRecord(key) {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // The pending action also expires.
  }
}

export function saveAccountReturn(state, { href, entry, scroll, intent, fork, fingerprint }) {
  if (!statePattern.test(state) || new URL(href).origin !== location.origin) return false;
  try {
    sessionStorage.setItem(recoveryKey, JSON.stringify({ state, href, entry, scroll, intentId: intent?.id }));
    sessionStorage.setItem(pendingKey, JSON.stringify({ state, intent, fork, fingerprint, expiresAt: Date.now() + ttl, resumed: false }));
    return true;
  } catch {
    removeRecord(pendingKey);
    return false;
  }
}

export function finishAccountReturn() {
  removeRecord(pendingKey);
  removeRecord(recoveryKey);
}

function restoreUrl(recovery) {
  const entry = recovery.entry ? { ...recovery.entry, review: true } : undefined;
  history.replaceState(entry ? { ...history.state, [entryKey]: entry } : history.state, "", recovery.href);
}

function restoreAccountReturn({ fromBack = false } = {}) {
  const url = new URL(location.href);
  const auth = url.searchParams.get("auth");
  const flow = url.searchParams.get("flow");
  const callback = ["success", "cancel", "failed"].includes(auth);
  const recovery = readRecord(recoveryKey);
  const checkpoint = recovery && typeof recovery.href === "string" ? new URL(recovery.href) : null;

  if (!checkpoint || checkpoint.origin !== location.origin) {
    if (!callback) return null;
    url.searchParams.delete("auth");
    url.searchParams.delete("flow");
    history.replaceState(history.state, "", url);
    return { outcome: "expired" };
  }

  const pending = readRecord(pendingKey);
  const active = pending?.state === recovery.state && statePattern.test(recovery.state) &&
    Number.isFinite(pending.expiresAt) && pending.expiresAt > Date.now();
  const matches = sameEntry(url, checkpoint);
  if (!callback && !matches) return null;

  if (callback && !matches) {
    // A provider error can return to the generic landing page. Load the owning
    // app document before restoring its query, history entry, and draft.
    removeRecord(pendingKey);
    checkpoint.searchParams.set("auth", auth === "failed" ? "failed" : "cancel");
    checkpoint.searchParams.set("flow", recovery.state);
    location.replace(checkpoint.href);
    return null;
  }

  const resumed = active && !fromBack && ((callback && auth === "success" && flow === recovery.state) ||
    (!callback && pending.resumed));
  const canceled = fromBack || !callback || auth === "cancel";
  try {
    restoreUrl(recovery);
    if (resumed) {
      sessionStorage.setItem(pendingKey, JSON.stringify({ ...pending, resumed: true }));
      return { ...recovery, intent: pending.intent, fork: pending.fork, fingerprint: pending.fingerprint, outcome: "success" };
    }
  } catch {
    removeRecord(pendingKey);
    return { ...recovery, outcome: "expired" };
  }

  finishAccountReturn();
  return { ...recovery, outcome: canceled ? "cancel" : auth === "failed" ? "failed" : "expired" };
}

export const accountReturn = restoreAccountReturn();

window.addEventListener("pageshow", ({ persisted }) => {
  if (!persisted || !readRecord(pendingKey) || readRecord(pendingKey).resumed) return;
  const restored = restoreAccountReturn({ fromBack: true });
  if (restored) window.dispatchEvent(new CustomEvent("triode:auth-canceled", { detail: restored }));
});

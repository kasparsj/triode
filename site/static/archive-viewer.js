import { galleryReturn } from "./gallery-navigation.js";
import { archiveAttributionMessage, canonicalAppUrl, createRendererBridge } from "./phase-two-bridge.js";

const stage = document.querySelector(".sketch-stage");
const still = stage.querySelector("img");
const status = document.querySelector(".sketch-preview-status");
const action = document.querySelector("[data-preview-action]");
const original = document.querySelector("#archive-original");
const gallery = document.querySelector("#archive-gallery");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const startupTimeout = 8000;
let frame;
let checkTimer;

const galleryTarget = galleryReturn(gallery.href, new URLSearchParams(location.search)).href;
const nav = document.querySelector('.nav a[href="../../index.html"]');
if (nav) nav.href = galleryTarget;
gallery.href = galleryTarget;
let linkFocus;
const bridge = createRendererBridge({ restoreFocus: () => linkFocus?.focus() });
const appUrl = canonicalAppUrl();
if (bridge) {
  document.addEventListener("click", (event) => {
    const link = event.target.closest("a[href]");
    if (!link || event.button !== 0 ||
      event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    linkFocus = link;
    bridge.openLink(new URL(link.href));
  });
  window.addEventListener("message", (event) => {
    if (event.origin === location.origin && event.source === frame?.contentWindow &&
      event.data?.type === archiveAttributionMessage && typeof event.data.href === "string") {
      bridge.showAttribution(event.data.href);
    }
  });
} else if (appUrl) {
  const browse = new URL(galleryTarget);
  gallery.href = new URL(browse.pathname + browse.search, appUrl).href;
  if (nav) nav.href = gallery.href;
  const openApp = document.createElement("a");
  openApp.className = "gallery-secondary";
  openApp.textContent = "Open in Triode";
  openApp.href = appUrl.href;
  gallery.after(openApp);
}

function showState(state, message, button) {
  stage.dataset.previewState = state;
  still.hidden = state === "playing";
  status.textContent = message;
  action.hidden = !button;
  if (button) action.textContent = button;
}

function stop() {
  clearTimeout(checkTimer);
  frame?.remove();
  frame = undefined;
}

function failed(message) {
  stop();
  showState("failed", message + " Showing a captured frame.", "Retry");
}

function play() {
  stop();
  showState("loading", "Starting the archived preview…");
  const current = document.createElement("iframe");
  current.title = document.querySelector("h1").textContent + " original demo";
  current.src = original.href;
  frame = current;
  const started = performance.now();
  let loaded = false;
  current.addEventListener("load", () => { loaded = true; });
  current.addEventListener("error", () => {
    if (frame === current) failed("The original page could not be loaded.");
  });
  stage.append(current);

  function inspect() {
    if (frame !== current) return;

    try {
      const view = current.contentWindow;
      const doc = current.contentDocument;
      const banner = doc?.getElementById("error-banner");
      const canvas = doc?.querySelector("canvas#hydra-canvas");
      // The pinned document's empty banner can be visible until its CSS loads.
      const problem = banner?.textContent.trim().split("\n")[0];
      if (problem && banner.getClientRects().length && view.getComputedStyle(banner).visibility !== "hidden") {
        failed("The archived preview reported an error. " + problem);
        return;
      }
      if (loaded && (view.location.href !== current.src || !canvas)) {
        failed("The original sketch is unavailable.");
        return;
      }
      if (loaded && view.triodeSynth && canvas.width && canvas.height && stage.dataset.previewState !== "playing") {
        showState("playing", "Playing the original demo.");
        const scroll = doc.scrollingElement;
        scroll.scrollTop += canvas.getBoundingClientRect().top;
        canvas.addEventListener("webglcontextlost", () => {
          if (frame === current) failed("The archived renderer lost its graphics context.");
        }, { once: true });
      }
    } catch {
      failed("The original page could not be read.");
      return;
    }

    if (stage.dataset.previewState !== "playing" && performance.now() - started >= startupTimeout) {
      failed("The archived renderer did not start in time.");
      return;
    }
    checkTimer = setTimeout(inspect, stage.dataset.previewState === "playing" ? 350 : 100);
  }

  inspect();
}

function followMotionPreference() {
  if (reducedMotion.matches) {
    stop();
    showState("still", "Captured frame. Play the original demo when ready.", "Play preview");
  } else {
    play();
  }
}

action.addEventListener("click", play);
reducedMotion.addEventListener("change", followMotionPreference);
followMotionPreference();

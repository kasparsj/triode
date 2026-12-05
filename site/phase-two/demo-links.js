import { archiveAttributionMessage, canonicalAppUrl, createRendererBridge } from "/phase-two-bridge.js";

const bridge = createRendererBridge({});
const nested = window.parent !== window.top;
if (bridge || nested) {
  document.addEventListener("click", (event) => {
    const link = event.target.closest("a[href]");
    if (
      !link || event.defaultPrevented || event.button !== 0 ||
      event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || link.target || link.download
    ) return;
    const url = new URL(link.href);
    if (!bridge && url.origin === location.origin) return;
    event.preventDefault();
    if (bridge) bridge.openLink(url);
    else window.parent.postMessage({ type: archiveAttributionMessage, href: url.href }, location.origin);
  });
} else if (window.parent === window) {
  const app = canonicalAppUrl();
  const link = document.createElement("a");
  link.href = app.href;
  link.textContent = "Open in Triode";
  const navigation = document.querySelector(".nav") || document.body;
  navigation.prepend(link);
}

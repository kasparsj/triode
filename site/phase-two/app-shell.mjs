const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[character]);

export function renderAppShell({ appOrigin, rendererOrigin, route, routes, catalog, revisionIds, attribution = [] }) {
  const title = catalog?.[route.catalogId]?.label ??
    ({ current: "Playground", original: "Original Playground", viewer: "Archived sketch", demo: "Original demo" })[route.kind];
  const localRoutes = Object.fromEntries(Object.entries(routes).filter(([, entry]) => entry.mount === route.mount));
  const config = JSON.stringify({ appOrigin, rendererOrigin, route, routes: localRoutes, catalog, revisionIds, attribution })
    .replaceAll("<", "\\u003c");
  const gallery = (route.mount || "") + "/index.html";
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)} | Triode</title>
  <link rel="stylesheet" href="/phase-two-app-shell.css">
  <link rel="stylesheet" href="/phase-two-accounts.css">
</head>
<body>
  <header class="app-toolbar" aria-label="Sketch actions">
    <a id="app-gallery" href="${escapeHtml(gallery)}">← Gallery</a>
    <button id="app-copy-link" type="button" disabled>Copy link</button>
    <span id="app-status" role="status"></span>
  </header>
  <main id="app-main" aria-label="${escapeHtml(title)}">
    <input id="app-share-link" aria-label="Sketch link" type="url" readonly hidden>
  </main>
  <dialog id="app-switch" aria-labelledby="app-switch-title" aria-describedby="app-switch-message">
    <form method="dialog">
      <h2 id="app-switch-title">Switch sketches?</h2>
      <p id="app-switch-message"></p>
      <button value="cancel" autofocus>Cancel</button>
      <button value="accept">Switch</button>
    </form>
  </dialog>
  <dialog id="app-attribution" aria-labelledby="app-attribution-title">
    <h2 id="app-attribution-title">Open source or license</h2>
    <p><a id="app-attribution-link" target="_blank" rel="noopener noreferrer"></a></p>
    <form method="dialog">
      <button>Close</button>
    </form>
  </dialog>
  <script type="application/json" id="app-config">${config}</script>
  <script type="module" src="/phase-two-app-shell.js"></script>
  <script type="module" src="/phase-two-accounts-client.js"></script>
</body>
</html>`;
}

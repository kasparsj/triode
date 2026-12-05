const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[character]);

function creditLink(text, href) {
  try {
    const url = new URL(href, "https://triode.live");
    if (url.protocol === "https:" && (href.startsWith("https://") || /^\/(?!\/)/.test(href))) {
      return `<a href="${escapeHtml(href)}">${escapeHtml(text)}</a>`;
    }
  } catch {
    // Keep the credit visible even when there is no link.
  }
  return escapeHtml(text);
}

function renderPublication(publication) {
  const { title, author, previewUrl, license, attribution } = publication;
  const credits = [];
  for (let source = attribution; source; source = source.sourceAttribution) {
    const revision = source.revisionId;
    credits.push([
      creditLink(source.title, source.sourceUrl) + (source.author ? " by " + escapeHtml(source.author) : ""),
      creditLink(source.license.name, source.license.url),
      source.upstreamCredit && creditLink(source.upstreamCredit, source.upstreamUrl),
      source.upstreamLicense && creditLink(source.upstreamLicense.name, source.upstreamLicense.url),
      revision && `<code title="${escapeHtml(revision)}">${escapeHtml(revision.slice(0, 12))}</code>`,
    ].filter(Boolean).join(" · "));
  }
  return `<section class="app-publication" aria-label="Published sketch">
    <img src="${escapeHtml(previewUrl)}" alt="Captured preview" width="160" height="90">
    <div class="app-publication-credits">
      <h1>${escapeHtml(title)}</h1>
      <p>By ${escapeHtml(author)} · ${creditLink(license.name, license.url)}</p>
      ${credits.length ? `<p>Source: ${credits[0]}</p>` : ""}
      ${credits.length > 1 ? `<details class="app-source-history">
        <summary>Earlier source credits and licenses</summary>
        <div class="app-source-history-list" role="region" aria-label="Earlier source credits and licenses" tabindex="0">
          ${credits.slice(1).map((credit) => `<p>Source: ${credit}</p>`).join("")}
        </div>
      </details>` : ""}
    </div>
  </section>`;
}

export function renderUnavailableSketch() {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sketch unavailable | Triode</title><link rel="stylesheet" href="/phase-two-app-shell.css"></head>
<body><header class="app-toolbar"><a href="/">← Gallery</a></header>
<main class="app-unavailable"><h1>This sketch is unavailable</h1><p>It may have been unpublished or removed.</p></main>
</body></html>`;
}

export function renderAppShell({ appOrigin, rendererOrigin, route, routes, catalog, revisionIds, attribution = [], publication }) {
  const title = publication?.title ?? catalog?.[route.catalogId]?.label ??
    ({ current: "Playground", original: "Original Playground", viewer: "Archived sketch", demo: "Original demo" })[route.kind];
  const localRoutes = Object.fromEntries(Object.entries(routes).filter(([path, entry]) =>
    entry.mount === route.mount || (publication && path === "/index.html")));
  const config = JSON.stringify({ appOrigin, rendererOrigin, route, routes: localRoutes, catalog, revisionIds, attribution, publication })
    .replaceAll("<", "\\u003c");
  const gallery = publication ? "/index.html" : (route.mount || "") + "/index.html";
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
    ${publication ? renderPublication(publication) : ""}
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

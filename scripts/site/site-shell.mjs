const navigation = [
  ["examples", "Examples", "examples/index.html"],
  ["playground", "Playground", "playground/index.html"],
  ["docs", "Docs", "docs/getting-started/quickstart.html"],
];

export const renderSiteHead = ({ base }) => `
    <script src="${base}assets/theme.js"></script>
    <link rel="stylesheet" href="${base}assets/site.css" />
    <link rel="icon" type="image/png" sizes="16x16" href="${base}assets/brand/triode-front-16.png" />
    <link rel="icon" type="image/png" sizes="32x32" href="${base}assets/brand/triode-front-32.png" />
    <link rel="icon" type="image/png" sizes="16x16" media="(prefers-color-scheme: dark)" href="${base}assets/brand/triode-front-16-dark.png" />
    <link rel="icon" type="image/png" sizes="32x32" media="(prefers-color-scheme: dark)" href="${base}assets/brand/triode-front-32-dark.png" />`;

export const renderSiteHeader = ({ base, active }) => `
      <a class="skip-link" href="#main-content">Skip to content</a>
      <header class="topbar">
        <a class="brand" href="${base}index.html"${active === "home" ? ' aria-current="page"' : ""}>
          <span class="brand-mark" aria-hidden="true"></span>
          <span>triode</span>
        </a>
        <nav class="nav" aria-label="Main navigation">
          ${navigation.map(([key, label, route]) =>
            `<a href="${base}${route}"${active === key ? ' aria-current="page"' : ""}>${label}</a>`
          ).join("\n          ")}
          <a class="nav-repo" href="https://github.com/kasparsj/triode">GitHub</a>
        </nav>
        <div class="theme-control" role="group" aria-label="Theme" hidden>
          <span class="theme-caption" aria-hidden="true">Theme <span data-theme-label>System</span></span>
          <div class="theme-options">
            <button type="button" data-theme-option="system" aria-pressed="true">System</button>
            <button type="button" data-theme-option="light" aria-pressed="false">Light</button>
            <button type="button" data-theme-option="dark" aria-pressed="false">Dark</button>
          </div>
        </div>
      </header>`;

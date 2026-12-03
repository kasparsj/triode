import fs from "node:fs/promises";
import fssync from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { build as buildBundle } from "vite";
import { execFileSync, execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { exampleCatalog, renderExampleCards, renderExamples, sketchSourceAssets } from "./examples.mjs";
import { renderSiteHead, renderSiteHeader } from "./site-shell.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..", "..");
const outDir = path.resolve(rootDir, process.env.SITE_OUT_DIR || "site-dist");
const githubRepoUrl = "https://github.com/kasparsj/triode";
const glslArchive = {
  revision: "9c9603c79159d315a487dbcfda5f6b5a09d194e4",
  playground: "playground/index.html",
  sha256: {
    "dist/triode.js": "5fa95c83d100ea82006d7a3d92ba9116e07b62edd4bbdc23f2d5536407654dbc",
    "playground/index.html": "b0aec6dac3fcaa31096385d1a707cdc0ec6637e4deade9fe79cb4c92d241a55e",
    "playground/assets/index-BQsy6b9s.css": "3d3b48cf1b823788f81805e35e089f13964034b8fbabc9cdd32dd25526d03b2e",
    "playground/assets/index-DUAtpNpm.js": "d8b54ea3620b3cd0374680bff3c60e500c667d6dab8e9b3c6263ac6ea3453089",
  },
};

const readPackageVersion = () => {
  try {
    const packageJson = JSON.parse(
      fssync.readFileSync(path.join(rootDir, "package.json"), "utf8"),
    );
    return typeof packageJson.version === "string"
      ? packageJson.version.trim()
      : "0.0.0";
  } catch (_error) {
    return "0.0.0";
  }
};

const resolveGitSha = () => {
  const fromEnv = (
    process.env.TRIODE_GIT_SHA ||
    process.env.GIT_SHA ||
    process.env.GITHUB_SHA ||
    ""
  ).trim();
  if (fromEnv) {
    return fromEnv;
  }
  try {
    return execSync("git rev-parse HEAD", {
      cwd: rootDir,
      stdio: ["ignore", "pipe", "ignore"],
    })
      .toString()
      .trim();
  } catch (_error) {
    return "";
  }
};

const buildMetadata = (() => {
  const version = (process.env.TRIODE_VERSION || readPackageVersion()).trim();
  const gitSha = resolveGitSha();
  const shortSha = gitSha ? gitSha.slice(0, 12) : "main";
  const sourceTreeUrl = gitSha ? `${githubRepoUrl}/tree/${gitSha}` : githubRepoUrl;
  const displayLabel = `v${version} (${shortSha})`;
  return {
    version,
    gitSha,
    shortSha,
    sourceTreeUrl,
    displayLabel,
  };
})();

const quickstartOutput = "docs/getting-started/quickstart.html";
const searchOutput = "docs/search.html";
const publishedPlayground = "https://kasparsj.github.io/triode/playground/index.html";

const docGroupLabels = {
  "getting-started": "Getting Started",
  concepts: "Core Concepts",
  api: "API Reference",
  recipes: "Cookbook",
  workflow: "Livecoding",
  interop: "Hydra Interop",
  support: "Support",
  reference: "Reference",
  project: "Project",
};

const docPages = [
  {
    source: "docs/index.md",
    output: "index.html",
    label: "Home",
    group: "home",
  },

  {
    source: "docs/getting-started/index.md",
    output: "docs/getting-started/index.html",
    label: "Getting Started",
    group: "getting-started",
  },
  {
    source: "docs/getting-started/installation.md",
    output: "docs/getting-started/installation.html",
    label: "Installation",
    group: "getting-started",
  },
  {
    source: "docs/getting-started/quickstart.md",
    output: quickstartOutput,
    label: "Quickstart",
    group: "getting-started",
  },
  {
    source: "docs/getting-started/first-patch.md",
    output: "docs/getting-started/first-patch.html",
    label: "First Patch",
    group: "getting-started",
  },
  {
    source: "docs/getting-started.md",
    output: "docs/getting-started.html",
    label: "Legacy Getting Started",
    group: "getting-started",
    sidebar: false,
  },

  {
    source: "docs/concepts/index.md",
    output: "docs/concepts/index.html",
    label: "Concepts Overview",
    group: "concepts",
  },
  {
    source: "docs/concepts/hydra-to-3d-mental-model.md",
    output: "docs/concepts/hydra-to-3d-mental-model.html",
    label: "Hydra to 3D Mental Model",
    group: "concepts",
  },
  {
    source: "docs/concepts/evaluation-model.md",
    output: "docs/concepts/evaluation-model.html",
    label: "Evaluation Model",
    group: "concepts",
  },
  {
    source: "docs/concepts/timing-state.md",
    output: "docs/concepts/timing-state.html",
    label: "Timing and State",
    group: "concepts",
  },
  {
    source: "docs/concepts/scene-graph.md",
    output: "docs/concepts/scene-graph.html",
    label: "Scene Graph",
    group: "concepts",
  },
  {
    source: "docs/concepts/rendering-pipeline.md",
    output: "docs/concepts/rendering-pipeline.html",
    label: "Rendering Pipeline",
    group: "concepts",
  },
  {
    source: "docs/concepts/chaining-composition.md",
    output: "docs/concepts/chaining-composition.html",
    label: "Chaining Patterns",
    group: "concepts",
  },

  {
    source: "docs/api/index.md",
    output: "docs/api/index.html",
    label: "API Overview",
    group: "api",
  },
  {
    source: "docs/api.md",
    output: "docs/api.html",
    label: "Generated API",
    group: "api",
  },
  {
    source: "docs/api/materials.md",
    output: "docs/api/materials.html",
    label: "Core Materials",
    group: "api",
  },
  {
    source: "docs/reference/parameter-reference.md",
    output: "docs/reference/parameter-reference.html",
    label: "Parameter Reference",
    group: "api",
  },
  {
    source: "docs/reference/semantic-clarifications.md",
    output: "docs/reference/semantic-clarifications.html",
    label: "Semantic Clarifications",
    group: "api",
  },

  {
    source: "docs/recipes/index.md",
    output: "docs/recipes/index.html",
    label: "Cookbook Overview",
    group: "recipes",
  },
  {
    source: "docs/recipes/common-recipes.md",
    output: "docs/recipes/common-recipes.html",
    label: "Common Recipes",
    group: "recipes",
  },

  {
    source: "docs/workflows/livecoding.md",
    output: "docs/workflows/livecoding.html",
    label: "Livecoding Workflow",
    group: "workflow",
  },
  {
    source: "docs/workflows/tsl-transforms.md",
    output: "docs/workflows/tsl-transforms.html",
    label: "Custom TSL transforms",
    group: "workflow",
  },
  {
    source: "docs/workflows/signal-graph.md",
    output: "docs/workflows/signal-graph.html",
    label: "2D signal graph",
    group: "workflow",
  },
  {
    source: "docs/playground.md",
    output: "docs/playground.html",
    label: "Playground Guide",
    group: "workflow",
  },

  {
    source: "docs/interop/hydra-in-triode.md",
    output: "docs/interop/hydra-in-triode.html",
    label: "Hydra in triode",
    group: "interop",
  },
  {
    source: "docs/interop/hydra-equivalents.md",
    output: "docs/interop/hydra-equivalents.html",
    label: "Hydra Equivalents",
    group: "interop",
  },
  {
    source: "docs/upstream-differences.md",
    output: "docs/upstream-differences.html",
    label: "Compatibility Differences",
    group: "interop",
  },

  {
    source: "docs/support/troubleshooting-faq.md",
    output: "docs/support/troubleshooting-faq.html",
    label: "Troubleshooting + FAQ",
    group: "support",
  },
  {
    source: "docs/support/glossary.md",
    output: "docs/support/glossary.html",
    label: "Glossary",
    group: "support",
  },

  {
    source: "docs/reference/index.md",
    output: "docs/reference/index.html",
    label: "Reference Index",
    group: "reference",
  },
  {
    source: "docs/reference/playground-components.md",
    output: "docs/reference/playground-components.html",
    label: "Playground Components",
    group: "reference",
  },
  {
    source: "docs/reference/examples-index.md",
    output: "docs/reference/examples-index.html",
    label: "Examples Index",
    group: "reference",
  },
  {
    source: "docs/reference/live-key-migration.md",
    output: "docs/reference/live-key-migration.html",
    label: "Live-Key Migration",
    group: "reference",
  },
  {
    source: "docs/performance/advanced-performance.md",
    output: "docs/performance/advanced-performance.html",
    label: "Performance Notes",
    group: "reference",
  },
  {
    source: "docs/production-checklist.md",
    output: "docs/production-checklist.html",
    label: "Production Checklist",
    group: "reference",
  },
  {
    source: "docs/reference/release-notes.md",
    output: "docs/reference/release-notes.html",
    label: "Release Notes",
    group: "reference",
  },
  {
    source: "docs/release.md",
    output: "docs/release.html",
    label: "Release Process",
    group: "reference",
  },
  {
    source: "docs/reference/documentation-checklist.md",
    output: "docs/reference/documentation-checklist.html",
    label: "Documentation Checklist",
    group: "reference",
  },
  {
    source: "docs/reference/docs-audit.md",
    output: "docs/reference/docs-audit.html",
    label: "Documentation Audit",
    group: "reference",
  },
  {
    source: "docs/reference/information-architecture.md",
    output: "docs/reference/information-architecture.html",
    label: "Docs IA",
    group: "reference",
  },
  {
    source: "docs/search.md",
    output: searchOutput,
    label: "Search",
    group: "reference",
    sidebar: false,
  },

  {
    source: "examples/README.md",
    output: "docs/examples-source.html",
    label: "Examples Source Guide",
    group: "project",
  },
  {
    source: "CONTRIBUTING.md",
    output: "docs/contributing.html",
    label: "Contributing",
    group: "project",
  },
  {
    source: "SECURITY.md",
    output: "docs/security.html",
    label: "Security",
    group: "project",
  },
  {
    source: "CHANGELOG.md",
    output: "docs/changelog.html",
    label: "Changelog",
    group: "project",
  },
];

const normalize = (value) => value.split(path.sep).join("/");

const escapeHtml = (value) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const escapeAttr = (value) => escapeHtml(value);

const slugify = (value) =>
  value
    .toLowerCase()
    .replace(/[`*_~()[\]{}:;,.!?/\\|"'<>]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "") || "section";

const relativeHref = (fromOutput, toOutput) => {
  const fromDir = path.posix.dirname(fromOutput);
  const rel = path.posix.relative(fromDir, toOutput);
  if (!rel) return "./";
  return rel.startsWith(".") ? rel : `./${rel}`;
};

const appendHash = (href, hash) => (hash ? `${href}#${hash}` : href);

const readText = async (relativePath) =>
  fs.readFile(path.join(rootDir, relativePath), "utf8");

const writeText = async (relativePath, content) => {
  const target = path.join(outDir, relativePath);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, content, "utf8");
};

const docOutputBySource = new Map(
  docPages.map((page) => [normalize(page.source), normalize(page.output)]),
);

const parseLinkTarget = (href) => {
  const [base, ...rest] = href.split("#");
  return {
    base,
    hash: rest.length > 0 ? rest.join("#") : "",
  };
};

const resolveMarkdownHref = (
  href,
  sourcePath,
  outputPath,
  exampleOutputBySource,
) => {
  if (!href) return href;
  const publishedSuffix = href.startsWith(publishedPlayground)
    ? href.slice(publishedPlayground.length)
    : null;
  if (publishedSuffix !== null && (!publishedSuffix || /^[?#]/.test(publishedSuffix))) {
    return relativeHref(outputPath, "playground/index.html") + publishedSuffix;
  }
  if (/^(https?:|mailto:|tel:|#)/i.test(href)) return href;

  const { base, hash } = parseLinkTarget(href);
  const sourceDir = path.posix.dirname(normalize(sourcePath));
  const normalizedTarget = normalize(
    path.posix.normalize(path.posix.join(sourceDir, base)),
  );

  if (docOutputBySource.has(normalizedTarget)) {
    const toOutput = docOutputBySource.get(normalizedTarget);
    return appendHash(relativeHref(normalize(outputPath), toOutput), hash);
  }

  if (exampleOutputBySource.has(normalizedTarget)) {
    const toOutput = exampleOutputBySource.get(normalizedTarget);
    return appendHash(relativeHref(normalize(outputPath), toOutput), hash);
  }

  const absoluteTarget = path.join(rootDir, normalizedTarget);
  if (fssync.existsSync(absoluteTarget)) {
    const stat = fssync.statSync(absoluteTarget);
    const mode = stat.isDirectory() ? "tree" : "blob";
    return appendHash(
      `${githubRepoUrl}/${mode}/${buildMetadata.gitSha || "main"}/${normalizedTarget}`,
      hash,
    );
  }

  return href;
};

const formatInline = (line, context) => {
  const links = [];
  const codeTokens = [];

  let next = line;

  next = next.replace(/`([^`]+)`/g, (_match, code) => {
    const token = `@@CODE_${codeTokens.length}@@`;
    codeTokens.push(`<code>${escapeHtml(code)}</code>`);
    return token;
  });

  next = next.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_match, label, href) => {
    const token = `@@LINK_${links.length}@@`;
    const resolved = resolveMarkdownHref(
      href,
      context.sourcePath,
      context.outputPath,
      context.exampleOutputBySource,
    );
    links.push(`<a href="${escapeAttr(resolved)}">${escapeHtml(label)}</a>`);
    return token;
  });

  next = escapeHtml(next);
  next = next.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  next = next.replace(/\*([^*]+)\*/g, "<em>$1</em>");

  links.forEach((html, index) => {
    next = next.replace(`@@LINK_${index}@@`, html);
  });

  codeTokens.forEach((html, index) => {
    next = next.replace(`@@CODE_${index}@@`, html);
  });

  return next;
};

const parseTableCells = (line) =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());

const isTableSeparator = (line) => {
  const trimmed = line.trim();
  if (!trimmed.includes("|")) {
    return false;
  }
  const cells = trimmed
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim())
    .filter(Boolean);
  if (!cells.length) {
    return false;
  }
  return cells.every((cell) => /^:?-{3,}:?$/.test(cell));
};

const renderMarkdown = (markdown, context) => {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const html = [];
  const headingCount = new Map();
  const headings = [];
  let paragraph = [];
  let listType = null;
  let inCode = false;
  let codeLanguage = "";
  let codeBuffer = [];
  let table = null;

  const closeList = () => {
    if (listType) {
      html.push(`</${listType}>`);
      listType = null;
    }
  };

  const flushParagraph = () => {
    if (paragraph.length > 0) {
      html.push(`<p>${formatInline(paragraph.join(" "), context)}</p>`);
      paragraph = [];
    }
  };

  const flushCode = () => {
    const classAttr = codeLanguage
      ? ` class="language-${escapeAttr(codeLanguage)}"`
      : "";
    html.push(
      `<pre><code${classAttr}>${escapeHtml(codeBuffer.join("\n"))}</code></pre>`,
    );
    codeBuffer = [];
    codeLanguage = "";
  };

  const closeTable = () => {
    if (!table) {
      return;
    }
    const headRow = table.headers
      .map((cell) => `<th>${formatInline(cell, context)}</th>`)
      .join("");
    const bodyRows = table.rows
      .map(
        (row) =>
          `<tr>${row
            .map((cell) => `<td>${formatInline(cell, context)}</td>`)
            .join("")}</tr>`,
      )
      .join("\n");
    html.push(
      `<div class="doc-table" tabindex="0"><table><thead><tr>${headRow}</tr></thead><tbody>${bodyRows}</tbody></table></div>`,
    );
    table = null;
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];

    if (line.startsWith("```")) {
      if (inCode) {
        flushCode();
        inCode = false;
      } else {
        flushParagraph();
        closeList();
        closeTable();
        inCode = true;
        codeLanguage = line.replace(/^```/, "").trim();
      }
      continue;
    }

    if (inCode) {
      codeBuffer.push(line);
      continue;
    }

    if (table) {
      if (line.trim() && line.includes("|")) {
        table.rows.push(parseTableCells(line));
        continue;
      }
      closeTable();
    }

    if (/^\s*$/.test(line)) {
      flushParagraph();
      closeList();
      closeTable();
      continue;
    }

    const nextLine = lines[index + 1] || "";
    if (line.includes("|") && isTableSeparator(nextLine)) {
      flushParagraph();
      closeList();
      closeTable();
      table = {
        headers: parseTableCells(line),
        rows: [],
      };
      index += 1;
      continue;
    }

    const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      flushParagraph();
      closeList();
      closeTable();
      const level = headingMatch[1].length;
      const headingText = headingMatch[2].trim();
      const baseId = slugify(headingText);
      const count = headingCount.get(baseId) || 0;
      headingCount.set(baseId, count + 1);
      const headingId = count > 0 ? `${baseId}-${count + 1}` : baseId;
      headings.push({ id: headingId, text: stripMarkdownSyntax(headingText), level, line: index });
      const headingLevel = Math.min(6, level + (context.outputPath === "index.html" ? 1 : 0));
      html.push(
        `<h${headingLevel} id="${escapeAttr(headingId)}">${formatInline(headingText, context)}</h${headingLevel}>`,
      );
      continue;
    }

    if (/^>\s?/.test(line)) {
      flushParagraph();
      closeList();
      closeTable();
      const quoteText = line.replace(/^>\s?/, "");
      html.push(`<blockquote>${formatInline(quoteText, context)}</blockquote>`);
      continue;
    }

    if (/^[-*]\s+/.test(line)) {
      flushParagraph();
      closeTable();
      if (listType !== "ul") {
        closeList();
        listType = "ul";
        html.push("<ul>");
      }
      html.push(
        `<li>${formatInline(line.replace(/^[-*]\s+/, ""), context)}</li>`,
      );
      continue;
    }

    if (/^\d+\.\s+/.test(line)) {
      flushParagraph();
      closeTable();
      if (listType !== "ol") {
        closeList();
        listType = "ol";
        html.push("<ol>");
      }
      html.push(
        `<li>${formatInline(line.replace(/^\d+\.\s+/, ""), context)}</li>`,
      );
      continue;
    }

    paragraph.push(line.trim());
  }

  if (inCode) {
    flushCode();
  }

  closeTable();
  flushParagraph();
  closeList();
  return { body: html.join("\n"), headings };
};

const renderLayout = ({
  title,
  outputPath,
  activeKey,
  content,
  styles = "",
  scripts = "",
}) => {
  const relativeRoot = path.posix.relative(path.posix.dirname(normalize(outputPath)), ".");
  const base = `${relativeRoot || "."}/`;
  const sourceOffer = `<a href="${escapeAttr(buildMetadata.sourceTreeUrl)}">Source code</a> <span class="footer-meta">(AGPL-3.0-only, ${escapeHtml(buildMetadata.displayLabel)})</span>`;

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(title)} | triode</title>
    ${renderSiteHead({ base })}
    ${styles}
  </head>
  <body>
    <div class="site-shell">
      ${renderSiteHeader({ base, active: activeKey })}
      ${content}
      <footer class="footer-note">
        <span class="companion-mark" aria-hidden="true"></span>
        ${sourceOffer}
      </footer>
    </div>
    ${scripts}
  </body>
</html>
`;
};

const paginationPages = docPages.filter((page) => page.sidebar !== false);

const renderDocNavLink = (page, output, label) => {
  const href = relativeHref(page.output, output);
  const current = page.output === output ? ' aria-current="page"' : "";
  return `<a href="${escapeAttr(href)}"${current}>${escapeHtml(label)}</a>`;
};

const renderDocSidebar = (page) => {
  const link = (output, label) => renderDocNavLink(page, output, label);
  const groups = Object.entries(docGroupLabels).map(([group, label]) => {
    const links = docPages
      .filter((entry) => entry.sidebar !== false && entry.group === group)
      .map((entry) => link(entry.output, entry.label))
      .join("\n");
    return `<section class="doc-sidebar-group"><h3>${label}</h3>${links}</section>`;
  }).join("\n");

  return `
    <aside class="doc-sidebar">
      <form class="doc-search-form" role="search" aria-label="Documentation" action="${escapeAttr(relativeHref(page.output, searchOutput))}">
        <input type="search" name="q" aria-label="Search docs" placeholder="Search docs">
      </form>
      <details class="doc-navigation" open>
        <summary>Browse documentation</summary>
        <nav aria-label="Documentation">
          <section class="doc-sidebar-group">
            <h2>${link("docs/getting-started/index.html", "Getting Started")}</h2>
            ${link(quickstartOutput, "Quickstart")}
            ${link("docs/getting-started/installation.html", "Installation")}
            ${link("docs/getting-started/first-patch.html", "First Patch")}
          </section>
          <section class="doc-sidebar-group">
            <h2>Reference</h2>
            ${link("docs/concepts/index.html", "Core Concepts")}
            ${link("docs/api.html", "API Reference")}
            ${link("docs/playground.html", "Playground guide")}
          </section>
          <details class="doc-all-pages">
            <summary>All documentation</summary>
            ${groups}
          </details>
        </nav>
      </details>
    </aside>`;
};

const renderDocToc = (headings) => {
  const sections = headings.filter(({ level }) => level > 1);
  if (!sections.length) return "";

  return `
    <nav class="doc-toc" aria-labelledby="doc-toc-title">
      <h2 id="doc-toc-title">On this page</h2>
      <ul>${sections.map(({ id, text, level }) =>
        `<li class="doc-toc-level-${level}"><a href="#${escapeAttr(id)}">${escapeHtml(text)}</a></li>`
      ).join("")}</ul>
    </nav>`;
};

const stripMarkdownSyntax = (value) =>
  value
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1")
    .replace(/^>\s?/gm, "")
    .replace(/[|*_#]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const collectSearchEntries = (page, markdown, headings) => {
  const entries = [];
  const headingByLine = new Map(headings.map((heading) => [heading.line, heading]));
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let inCode = false;
  let current = {
    title: page.label,
    hash: "",
    text: [],
  };

  const flushEntry = () => {
    const excerpt = stripMarkdownSyntax(current.text.join(" ")).slice(0, 240);
    if (!current.title) {
      return;
    }
    const href = appendHash(
      relativeHref(searchOutput, page.output),
      current.hash,
    );
    entries.push({
      page: page.label,
      section: current.title,
      href,
      excerpt,
    });
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.startsWith("```")) {
      inCode = !inCode;
      continue;
    }
    if (inCode) {
      continue;
    }

    const heading = headingByLine.get(index);
    if (heading) {
      flushEntry();
      current = {
        title: heading.text || page.label,
        hash: heading.id,
        text: [],
      };
      continue;
    }

    if (!line.trim()) {
      continue;
    }

    current.text.push(line.trim());
  }

  flushEntry();

  return entries.filter((entry) => entry.section && entry.href);
};

const sourceHrefFor = (source) =>
  `${githubRepoUrl}/blob/${buildMetadata.gitSha || "main"}/${normalize(source)}`;

const renderHome = (body) => {
  const featuredIds = ["textured-box-jsx", "feedback-kaleid", "scene-texture-bridge-jsx"];
  const featured = featuredIds.map((id) => exampleCatalog.find((entry) => entry.id === id));
  return `
    <main class="home" id="main-content" tabindex="-1">
      <section class="home-hero" aria-labelledby="home-title">
        <div class="home-intro">
          <h1 id="home-title">Live-code<br>your visuals.</h1>
          <p>Run Hydra-style signals and JSX scenes on the same stage.</p>
          <div class="home-actions">
            <a class="btn primary" href="examples/index.html">Browse examples</a>
            <a class="btn quiet" href="${quickstartOutput}">Read the quickstart</a>
          </div>
        </div>
        <figure class="home-hero-visual">
          <img src="assets/examples/textured-box-hero.webp" alt="A cube wrapped in a blue and gold shader texture" width="543" height="411" fetchpriority="high">
          <figcaption>
            <a href="examples/index.html?example=textured-box-jsx">Textured Box</a>
            <span>Live shader texture on JSX geometry</span>
          </figcaption>
        </figure>
      </section>
      <section class="home-featured" aria-labelledby="featured-title">
        <div class="home-featured-heading">
          <h2 id="featured-title">Start with a sketch</h2>
          <a class="btn quiet" href="examples/index.html">All examples</a>
        </div>
        <div class="home-cards">${renderExampleCards({ entries: featured })}</div>
      </section>
      <section class="home-docs prose" aria-labelledby="triode-documentation">
        ${body}
        <p class="doc-meta"><a href="${escapeAttr(sourceHrefFor("docs/index.md"))}">View documentation source</a></p>
      </section>
    </main>`;
};

const renderDocPage = (page, body, headings) => {
  const pageIndex = paginationPages.indexOf(page);
  const adjacent = (direction, label, neighbor) => neighbor
    ? `<a class="doc-pagination-link ${direction}" href="${escapeAttr(relativeHref(page.output, neighbor.output))}"><span>${label}</span><strong>${escapeHtml(neighbor.label)}</strong></a>`
    : '<span aria-hidden="true"></span>';
  const pagination = pageIndex >= 0
    ? `<nav class="doc-pagination" aria-label="Adjacent pages">
        ${adjacent("prev", "Previous", paginationPages[pageIndex - 1])}
        ${adjacent("next", "Next", paginationPages[pageIndex + 1])}
      </nav>`
    : "";
  const searchPanel = page.output === searchOutput
    ? `<section class="search-panel" data-index-url="${escapeAttr(relativeHref(page.output, "docs/search-index.json"))}">
        <label for="search-query-input">Query</label>
        <input id="search-query-input" type="search" placeholder="Search docs">
        <p id="search-status" role="status"></p>
        <ul id="search-results"></ul>
      </section>`
    : "";
  const articleClass = page.output === quickstartOutput ? "prose doc-quickstart" : "prose";
  return `
    <main id="main-content" tabindex="-1" class="doc-grid">
      ${renderDocSidebar(page)}
      <div class="doc-main">
        <nav class="doc-crumbs" aria-label="Breadcrumb">
          <a href="${escapeAttr(relativeHref(page.output, "docs/getting-started/index.html"))}">Docs</a>
          <span aria-hidden="true">/</span>
          <span>${escapeHtml(docGroupLabels[page.group])}</span>
        </nav>
        <article class="${articleClass}">${body}${searchPanel}</article>
        <p class="doc-meta">Source <a href="${escapeAttr(sourceHrefFor(page.source))}">${escapeHtml(page.source)}</a></p>
        ${pagination}
      </div>
      ${renderDocToc(headings)}
    </main>`;
};

const buildDocPages = async (exampleOutputBySource) => {
  const searchEntries = [];

  for (const page of docPages) {
    const markdown = await readText(page.source);
    const { body, headings } = renderMarkdown(markdown, {
      sourcePath: page.source,
      outputPath: page.output,
      exampleOutputBySource,
    });
    searchEntries.push(...collectSearchEntries(page, markdown, headings));
    const isHome = page.output === "index.html";
    await writeText(page.output, renderLayout({
      title: page.label,
      outputPath: page.output,
      activeKey: isHome ? "home" : "docs",
      content: isHome ? renderHome(body) : renderDocPage(page, body, headings),
      styles: isHome ? '<link rel="stylesheet" href="assets/gallery.css">' : "",
      scripts: isHome ? "" : `<script type="module" src="${escapeAttr(relativeHref(page.output, "assets/docs.js"))}"></script>`,
    }));
  }

  return searchEntries;
};

const collectExampleSources = async () => {
  const root = path.join(rootDir, "examples");
  const queue = [root];
  const files = [];

  while (queue.length > 0) {
    const current = queue.shift();
    const entries = await fs.readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const absolute = path.join(current, entry.name);
      if (entry.isDirectory()) {
        queue.push(absolute);
        continue;
      }
      if (entry.isFile() && absolute.endsWith(".js")) {
        files.push(normalize(path.relative(rootDir, absolute)));
      }
    }
  }

  return files.sort();
};

const createExampleOutputMap = (exampleSources) => {
  const outputBySource = new Map();
  for (const source of exampleSources) {
    const output = normalize(
      source.replace(/^examples\//, "examples/").replace(/\.js$/, ".html"),
    );
    outputBySource.set(source, output);
  }
  return outputBySource;
};

const renderExamplesIndex = async () => {
  const outputPath = "examples/index.html";
  const { content, styles, scripts } = renderExamples({
    sourceTreeUrl: buildMetadata.sourceTreeUrl,
  });
  await writeText(outputPath, renderLayout({
    title: "Examples",
    outputPath,
    activeKey: "examples",
    content,
    styles,
    scripts,
  }));
};

const renderExamplePages = async (exampleSources, outputBySource) => {
  for (const source of exampleSources) {
    const outputPath = outputBySource.get(source);
    const href = relativeHref(outputPath, "legacy-playground/" + outputPath);
    const destination = escapeHtml(href);
    await writeText(outputPath, `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="refresh" content="0; url=${destination}" />
    <title>Archived Triode example</title>
  </head>
  <body><a href="${destination}">Open the original example in the d8a4d2c archive</a></body>
</html>
`);
  }
};

const copyStaticAssets = async (archive, glslSource) => {
  await fs.cp(path.join(rootDir, "site/static"), path.join(outDir, "assets"), { recursive: true });
  await Promise.all(sketchSourceAssets.map(([filename, source]) => writeText(filename, source)));

  await fs.mkdir(path.join(outDir, "dist"), { recursive: true });
  await fs.copyFile(
    path.join(rootDir, "dist/triode.js"),
    path.join(outDir, "dist/triode.js"),
  );

  try {
    await fs.mkdir(path.join(outDir, "docs"), { recursive: true });
    await fs.copyFile(
      path.join(rootDir, "docs", "versions.json"),
      path.join(outDir, "docs", "versions.json"),
    );
  } catch (_error) {
    // Optional local versions manifest for non-versioned builds.
  }

  const legacyDir = path.join(outDir, "legacy-playground");
  await fs.mkdir(legacyDir, { recursive: true });
  execFileSync("tar", ["-xzf", archive, "-C", legacyDir]);

  const playgroundDir = path.join(outDir, "playground");
  await buildBundle({
    configFile: path.join(rootDir, "site/playground-r3f/vite.config.mjs"),
    root: path.join(rootDir, "site/playground-r3f"),
    build: {
      outDir: playgroundDir,
      rollupOptions: {
        preserveEntrySignatures: "exports-only",
        input: {
          index: path.join(rootDir, "site/playground-r3f/index.html"),
          "gallery-stage": path.join(rootDir, "site/playground-r3f/gallery-stage.js"),
        },
        output: {
          entryFileNames: ({ name }) => name === "gallery-stage"
            ? "gallery-stage.js"
            : "assets/[name]-[hash].js",
        },
      },
    },
  });
  await finishPlaygroundPage(playgroundDir, Boolean(glslSource));
  if (glslSource) {
    await fs.cp(glslSource, path.join(outDir, "glsl-playground"), { recursive: true });
    await writeText("glsl-playground/archive-manifest.json", JSON.stringify(glslArchive, null, 2) + "\n");
  }
};

const finishPlaygroundPage = async (directory, hasGlslArchive) => {
  const playgroundIndexPath = path.join(directory, "index.html");
  const playgroundHtml = await fs.readFile(playgroundIndexPath, "utf8");
  const base = "../";
  const withShell = playgroundHtml
    .replace("<!-- site:head -->", () => renderSiteHead({ base }))
    .replace("<!-- site:header -->", () => renderSiteHeader({ base, active: "playground" }));
  const withSourceHref = withShell.replace(
    /(id="source-code-link"[^>]*href=")[^"]*(")/,
    `$1${buildMetadata.sourceTreeUrl}$2`,
  );
  const withSourceVersion = withSourceHref.replace(
    /(<span id="source-code-version">)[^<]*(<\/span>)/,
    `$1(AGPL-3.0-only, ${buildMetadata.displayLabel})$2`,
  );
  const html = hasGlslArchive ? withSourceVersion : withSourceVersion.replace(
    /(<a id="glsl-archive-link" href=")[^"]+(">)[^<]+/,
    "$1../docs/playground.html#locally-pinned-glsl-playground$2GLSL archive setup",
  );
  await fs.writeFile(playgroundIndexPath, html, "utf8");
};

const writeNotFoundPage = async () => {
  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="refresh" content="0; url=./index.html" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Redirecting...</title>
  </head>
  <body>
    Redirecting to <a href="./index.html">home page</a>.
  </body>
</html>
`;
  await writeText("404.html", html);
};

const verifyArchive = async (filename, expected) => {
  const file = path.join(rootDir, "site/archives", filename);
  const sha = createHash("sha256").update(await fs.readFile(file)).digest("hex");
  if (sha !== expected) throw new Error("Playground archive checksum mismatch for " + filename);
  return file;
};

const build = async () => {
  const archive = await verifyArchive(
    "legacy-d8a4d2c-site.tar.gz", "01be8d0bf3b2caa09a9e7f0a4db8588f646a7dead4427cee60537d020f59d164",
  );
  const glslSource = process.env.TRIODE_GLSL_ARCHIVE_DIR
    ? await fs.realpath(process.env.TRIODE_GLSL_ARCHIVE_DIR) : undefined;
  if (glslSource) {
    if (glslSource === outDir || glslSource.startsWith(outDir + path.sep)) {
      throw new Error("Keep the local GLSL archive outside the generated site");
    }
    for (const [relative, expected] of Object.entries(glslArchive.sha256)) {
      const digest = createHash("sha256").update(await fs.readFile(path.join(glslSource, relative))).digest("hex");
      if (digest !== expected) throw new Error("Pinned GLSL archive checksum mismatch for " + relative);
    }
  }
  await fs.rm(outDir, { recursive: true, force: true });
  await fs.mkdir(outDir, { recursive: true });

  const exampleSources = await collectExampleSources();
  const exampleOutputBySource = createExampleOutputMap(exampleSources);

  await copyStaticAssets(archive, glslSource);
  const searchEntries = await buildDocPages(exampleOutputBySource);
  await writeText(
    "docs/search-index.json",
    `${JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        entries: searchEntries,
      },
      null,
      2,
    )}\n`,
  );
  await renderExamplesIndex();
  await renderExamplePages(exampleSources, exampleOutputBySource);
  await writeNotFoundPage();

  console.log(`Site generated at ${outDir}`);
  console.log(`Docs pages: ${docPages.length}`);
  console.log(`Example pages: ${exampleSources.length}`);
  console.log(`Source offer: ${buildMetadata.sourceTreeUrl} (${buildMetadata.displayLabel})`);
};

await build();

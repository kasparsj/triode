import { publicationPathId } from "../accounts/publications.js";
import { renderAppShell, renderUnavailableSketch } from "./app-shell.mjs";

const mediaFeatures = ["camera", "microphone", "display-capture", "autoplay", "fullscreen"];
const assetMethods = new Set(["GET", "HEAD"]);
const apiMethods = new Set(["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"]);

function escapeAttribute(value) {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
}

function rendererHtml(source, route, appOrigin) {
  const navigation = route.kind === "demo" ? '<script type="module" src="/phase-two-demo-links.js"></script>' : "";
  return source.replace("<head>", `<head>
    <meta name="triode-app-origin" content="${escapeAttribute(appOrigin)}">
    <meta name="triode-app-path" content="${escapeAttribute(route.path)}">
    ${navigation}`);
}

function appGallery(source) {
  return source.replace("<head>", `<head>
    <link rel="stylesheet" href="/phase-two-accounts.css">
    <script type="module" src="/phase-two-accounts-client.js"></script>`);
}

function setPolicy(headers, owner, route, { appOrigin, rendererOrigin }) {
  const app = owner === "app";
  const rendererMedia = route?.kind === "current" || route?.kind === "original";
  const viewer = route?.kind === "viewer" || route?.kind === "demo";
  headers.set("Permissions-Policy", mediaFeatures.map((feature) => {
    const allowed = rendererMedia || (viewer && feature === "fullscreen");
    const list = allowed ? (app ? `(self "${rendererOrigin}")` : "(self)") : "()";
    return `${feature}=${list}`;
  }).join(", "));
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Cache-Control", "no-store");
  if (app) {
    headers.set("Cross-Origin-Resource-Policy", "same-origin");
    headers.set("Content-Security-Policy", [
      "default-src 'self'", "frame-ancestors 'none'", `frame-src ${rendererOrigin}`,
      `script-src 'self'${route?.scriptHash ? ` '${route.scriptHash}'` : ""}`,
      "style-src 'self' 'unsafe-inline'", "img-src 'self' blob: https://kasparsj.github.io",
      "base-uri 'none'", "form-action 'self'", "object-src 'none'",
    ].join("; "));
  } else {
    headers.set("Content-Security-Policy", [
      "sandbox allow-scripts allow-same-origin",
      `frame-ancestors ${appOrigin}${route?.kind === "demo" ? " 'self'" : ""}`, "default-src 'self'",
      "script-src 'self' 'unsafe-eval' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:", "media-src 'self' blob: data: https:",
      "frame-src 'self' https://kasparsj.github.io/triode-extensions/", "worker-src 'self' blob:",
      "connect-src 'self' https:", "base-uri 'none'", "form-action 'none'", "object-src 'none'",
    ].join("; "));
  }
}

function createWorker(owner, { appOrigin, rendererOrigin, manifest, appApi }) {
  const app = owner === "app";
  const origin = app ? appOrigin : rendererOrigin;
  const { routes, catalog, assets } = manifest;
  const localOrigin = (value, hostname) => {
    const url = new URL(value);
    return url.origin === value && url.protocol === "http:" && url.hostname === hostname;
  };
  if (!localOrigin(appOrigin, "localhost") || !localOrigin(rendererOrigin, "127.0.0.1")) {
    throw new Error("The local Phase 2 handlers require localhost for the app and 127.0.0.1 for the renderer");
  }

  return {
    async fetch(request, env) {
      let route;
      const head = request.method === "HEAD";
      const respond = (status, body, initialHeaders = {}) => {
        const headers = new Headers(initialHeaders);
        setPolicy(headers, owner, route, { appOrigin, rendererOrigin });
        return new Response(head ? null : body, { status, headers });
      };
      try {
        const url = new URL(request.url);
        if (url.origin !== origin) return respond(404, "Not found");
        const match = Object.hasOwn(routes, url.pathname) ? routes[url.pathname] : null;
        route = app || match?.rendererPath || match?.renderer ? match : null;
        const apiContext = { catalog, routes, appOrigin, sourceRevisions: manifest.sourceRevisions };

        if (app && appApi && url.pathname.startsWith("/api/")) {
          if (!apiMethods.has(request.method)) return respond(405, "Method not allowed");
          const result = await appApi(request, apiContext, env);
          return result ? respond(result.status, result.body, result.headers) : respond(404, "Not found");
        }
        if (!assetMethods.has(request.method)) return respond(405, "Method not allowed");
        const published = app && publicationPathId(url.pathname);
        if (published) {
          const result = await appApi?.(new Request(new URL("/api/publications/" + published, appOrigin), {
            headers: request.headers,
          }), apiContext, env);
          const publication = result?.ok ? (await result.json()).publication : null;
          const path = publication?.snapshot?.rendererPath;
          route = Object.hasOwn(routes, path) ? routes[path] : null;
          const headers = { "Content-Type": "text/html; charset=utf-8" };
          if (!publication || !["current", "original"].includes(route?.kind)) {
            return respond(result?.status === 503 ? 503 : 404, renderUnavailableSketch(), headers);
          }
          const revisionIds = manifest.revisionIdsByMount?.[route.mount];
          const html = renderAppShell({ appOrigin, rendererOrigin, route, routes, catalog, revisionIds, publication });
          return respond(200, html, headers);
        }
        if (route?.kind === "redirect") {
          return respond(308, "Redirecting", { Location: route.path + url.search });
        }
        if (app && route?.rendererPath) {
          const attribution = manifest.attributionByMount?.[route.mount];
          const revisionIds = manifest.revisionIdsByMount?.[route.mount];
          const html = renderAppShell({ appOrigin, rendererOrigin, route, routes, catalog, revisionIds, attribution });
          return respond(200, html, { "Content-Type": "text/html; charset=utf-8" });
        }
        const file = route?.file || (Object.hasOwn(assets[owner], url.pathname) && assets[owner][url.pathname]);
        if (!file) return respond(404, "Not found");

        // Only approved filenames reach the asset binding. The renderer never receives the app binding.
        const asset = await env.ASSETS.fetch(new Request(new URL("/" + file, origin)));
        if (!asset.ok) return respond(404, "Not found");
        if (!app && route?.rendererPath) {
          const html = rendererHtml(await asset.text(), route, appOrigin);
          return respond(200, html, { "Content-Type": "text/html; charset=utf-8" });
        }
        if (app && route?.kind === "gallery") {
          return respond(200, appGallery(await asset.text()), { "Content-Type": "text/html; charset=utf-8" });
        }
        return respond(200, asset.body, asset.headers);
      } catch {
        route = null;
        return respond(500, "Site response unavailable");
      }
    },
  };
}

export const createAppWorker = (config) => createWorker("app", config);
export const createRendererWorker = (config) => createWorker("renderer", config);

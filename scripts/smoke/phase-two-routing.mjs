import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { startPhaseTwoSite } from "../site/serve-phase-two-site.mjs";

const packageDir = new URL("../../.omx/builds/phase-two-site/", import.meta.url);
const manifest = JSON.parse(await readFile(new URL("manifest.json", packageDir), "utf8"));
const { catalog, routes, assets, versions, projects, editorDigests } = manifest;
assert.equal(manifest.optionalGlsl, "absent");
assert.equal(Object.keys(catalog).length, 49);
assert.equal(Object.keys(catalog).filter((id) => id.startsWith("archive-")).length, 2);

const site = await startPhaseTwoSite();
try {
  function request(origin, path, init) {
    return globalThis.fetch(origin + path, { redirect: "manual", ...init });
  }
  function verifyPolicy(response, frameAncestors) {
    const policy = response.headers.get("content-security-policy");
    assert.ok(policy.includes(frameAncestors));
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(response.headers.get("cache-control"), "no-store");
  }

  for (const [pathname, route] of Object.entries(routes)) {
    const status = route.kind === "redirect" ? 308 : route.kind === "unavailable" ? 404 : 200;
    const rendererAllowed = route.rendererPath || route.renderer;
    const [app, renderer] = await Promise.all([
      request(site.appOrigin, pathname, { method: "HEAD" }),
      request(site.rendererOrigin, pathname, { method: "HEAD" }),
    ]);
    assert.equal(app.status, status, pathname);
    assert.equal(renderer.status, rendererAllowed ? status : 404, pathname);
    verifyPolicy(app, "frame-ancestors 'none'");
    verifyPolicy(renderer, `frame-ancestors ${site.appOrigin}`);
    if (status === 308) {
      assert.equal(app.headers.get("Location"), route.path);
      if (rendererAllowed) assert.equal(renderer.headers.get("Location"), route.path);
    }
  }

  for (const project of projects) {
    for (const version of ["", ...versions.map((value) => "docs/" + value)]) {
      const prefix = project + (version ? "/" + version : "");
      const playground = prefix + "/playground/index.html";
      const editor = prefix + "/legacy-playground/playground/";
      const gallery = await request(site.appOrigin, prefix + "/");
      const content = await gallery.text();
      assert.equal(content.match(/<article class="sketch-card"/g).length, 49);
      assert.ok(content.includes("/phase-two-accounts-client.js"));
      assert.doesNotMatch(content, /<iframe|playground\/assets\/index-|<canvas/);
      assert.match(gallery.headers.get("permissions-policy"), /camera=\(\)/);

      for (const path of [playground, editor, prefix + "/archive/archive-box/"]) {
        const response = await request(site.appOrigin, path);
        const html = await response.text();
        assert.match(html, /\/phase-two-app-shell\.js/);
        assert.doesNotMatch(html, /playground\/assets\/index-|src="[^"]*playground\.js"|<canvas/);
      }
      const renderer = await request(site.rendererOrigin, playground);
      const html = await renderer.text();
      assert.ok(html.includes(`<meta name="triode-app-path" content="${playground}">`));
      assert.ok(html.includes("GLSL archive setup"));
      const bundle = prefix + "/playground/" + html.match(/src="\.\/(assets\/index-[^"]+\.js)"/)[1];
      assert.ok(Object.hasOwn(assets.renderer, bundle));
      const [appBundle, rendererBundle] = await Promise.all([
        request(site.appOrigin, bundle, { method: "HEAD" }),
        request(site.rendererOrigin, bundle, { method: "HEAD" }),
      ]);
      assert.equal(appBundle.status, 404);
      assert.equal(rendererBundle.status, 200);

      const raw = await request(site.rendererOrigin, editor + "playground.js");
      const sha256 = createHash("sha256").update(await raw.text()).digest("hex");
      assert.equal(sha256, editorDigests[version || "."]["playground/playground.js"].output);
      assert.notEqual(sha256, editorDigests[version || "."]["playground/playground.js"].input);
      assert.equal((await request(site.appOrigin, editor + "playground.js")).status, 404);

      const redirect = await request(site.appOrigin, prefix + "/examples/box.html?mode=demo");
      assert.equal(redirect.headers.get("Location"), prefix + "/legacy-playground/examples/box.html?mode=demo");
      for (const path of ["/glsl-playground/archive-manifest.json", "/glsl-playground/playground/index.html", "/unavailable.html"]) {
        assert.equal((await request(site.appOrigin, prefix + path)).status, 404);
        assert.equal((await request(site.rendererOrigin, prefix + path)).status, 404);
      }
    }
  }

  assert.equal((await request(site.rendererOrigin, "/api/me")).status, 404);
  assert.deepEqual(await (await request(site.appOrigin, "/api/me")).json(), {
    enabled: false, profile: null, csrf: null, providers: [],
  });
  assert.equal((await request(site.appOrigin, "/api/unknown")).status, 404);
  console.log(`Verified ${Object.keys(routes).length} routes on both sites, ${Object.keys(catalog).length} catalog IDs, and guarded archive JavaScript.`);
} finally {
  await site.stop();
}

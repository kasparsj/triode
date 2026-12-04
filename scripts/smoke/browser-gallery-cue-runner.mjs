import assert from "node:assert/strict";
import { chromium } from "playwright";
import { editorExamples } from "../../site/playground-r3f/example-ports.js";

const expected = editorExamples.find(({ id }) => id === "draw-range-jsx");
const params = Object.fromEntries(expected.params.map(({ name, value }) => [name, value]));
const galleryUrl = new URL(process.env.TRIODE_GALLERY_URL ?? "http://127.0.0.1:8772/examples/");
const backend = process.argv.includes("--force-webgl2") ? "webgl2" : "webgpu";
galleryUrl.searchParams.set("example", expected.id);
if (backend === "webgl2") galleryUrl.searchParams.set("backend", backend);
const browser = await chromium.launch({ channel: "chrome", headless: !process.argv.includes("--headed") });
try {
  const context = await browser.newContext({ viewport: { width: 1260, height: 900 } });
  await context.addInitScript(expectedParams => {
    const snapshot = { contexts: [], frozen: [], destroyed: [], devices: [] };
    window.galleryCueProbe = snapshot;
    let hidden = false;
    Object.defineProperty(document, "hidden", { get: () => hidden });
    window.setGalleryVisibility = visible => {
      hidden = !visible;
      document.dispatchEvent(new window.Event("visibilitychange"));
    };

    const freeze = Object.freeze;
    Object.freeze = value => {
      const result = freeze(value);
      if (window.location.pathname.startsWith("/examples/") && result && typeof result === "object"
        && Object.keys(result).length === Object.keys(expectedParams).length
        && Object.entries(expectedParams).every(([key, param]) => result[key] === param)) {
        snapshot.frozen.push({ values: { ...result }, frozen: Object.isFrozen(result) });
      }
      return result;
    };

    const observed = new WeakSet();
    const getContext = window.HTMLCanvasElement.prototype.getContext;
    window.HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
      const ctx = getContext.call(this, kind, ...args);
      if (ctx && !observed.has(ctx) && this.closest(".sketch-stage") && ["webgpu", "webgl2"].includes(kind)) {
        observed.add(ctx);
        const info = ctx.getExtension?.("WEBGL_debug_renderer_info");
        snapshot.contexts.push({ backend: kind, adapter: ctx.getParameter?.(info?.UNMASKED_RENDERER_WEBGL ?? ctx.RENDERER) });
        if (kind === "webgl2") this.addEventListener("webglcontextlost", () => snapshot.destroyed.push(kind), { once: true });
      }
      return ctx;
    };
    if (window.GPUAdapter) {
      const requestDevice = window.GPUAdapter.prototype.requestDevice;
      window.GPUAdapter.prototype.requestDevice = async function (...args) {
        const device = await requestDevice.apply(this, args);
        const { vendor, architecture, description, isFallbackAdapter } = device.adapterInfo;
        const identity = { vendor, architecture, description, isFallbackAdapter, submissions: 0 };
        snapshot.devices.push(identity);
        const submit = device.queue.submit.bind(device.queue);
        device.queue.submit = buffers => { identity.submissions++; return submit(buffers); };
        void device.lost.then(({ reason }) => snapshot.destroyed.push(reason));
        return device;
      };
    }

    window.observeTriodePlayground = runtime => { window.editorCueRendering = runtime.rendering; };
  }, params);

  const page = await context.newPage();
  assert.equal((await page.goto(galleryUrl.href)).status(), 200);
  const stage = page.locator(".sketch-stage");
  const playing = stage.and(page.locator('[data-preview-state="playing"]'));
  const ready = playing.locator("canvas");
  await ready.waitFor();
  const first = await page.evaluate(() => window.galleryCueProbe);
  assert.deepEqual(first.frozen, [{ values: params, frozen: true }]);
  assert.equal(first.contexts[0].backend, backend);
  if (backend === "webgpu") {
    assert.equal(first.devices[0].isFallbackAdapter, false);
    assert.ok(first.devices[0].submissions > 0);
  }
  const screenshot = await ready.screenshot({ scale: "css" });
  const colors = await page.evaluate(async base64 => {
    const image = await window.createImageBitmap(await (await window.fetch("data:image/png;base64," + base64)).blob());
    const canvas = new window.OffscreenCanvas(48, 48);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(image, 0, 0, 48, 48);
    const { data } = ctx.getImageData(0, 0, 48, 48);
    const colors = new Set();
    for (let i = 0; i < data.length; i += 4) colors.add(data[i] * 65536 + data[i + 1] * 256 + data[i + 2]);
    return colors.size;
  }, screenshot.toString("base64"));
  assert.ok(colors > 10, "a rendered gallery canvas has visible contrast");

  await page.evaluate(() => window.setGalleryVisibility(false));
  await stage.and(page.locator('[data-preview-state="paused"]')).waitFor();
  assert.equal(await stage.locator("canvas").count(), 0);
  await page.evaluate(() => window.setGalleryVisibility(true));
  await ready.waitFor();
  await page.waitForFunction(() => window.galleryCueProbe.destroyed.length > 0);
  const restarted = await page.evaluate(() => window.galleryCueProbe);
  assert.equal(restarted.contexts.length, 2);
  assert.equal(restarted.frozen.length, 2);
  assert.deepEqual(restarted.destroyed, [backend === "webgpu" ? "destroyed" : backend]);
  assert.equal(await stage.locator("canvas").count(), 1);

  const credit = page.locator(".sketch-attribution");
  assert.match(await credit.innerText(), /fernandojsg/);
  const [editor] = await Promise.all([
    context.waitForEvent("page"),
    page.getByRole("link", { name: "Open in Playground" }).click(),
  ]);
  await editor.locator("#status").filter({ hasText: "Scene committed" }).waitFor();
  assert.equal(new URL(editor.url()).searchParams.get("example"), expected.id);
  assert.match(await editor.locator("#example-credit").innerText(), /fernandojsg/);
  assert.equal(await editor.getByLabel("Scene cue").inputValue(), expected.code.trimStart());
  for (const [key, value] of Object.entries(params)) {
    assert.equal(Number(await editor.locator(`#param-${key}`).inputValue()), value);
  }
  const editorRendering = await editor.evaluate(() => window.editorCueRendering);
  assert.equal(editorRendering.backend, backend);
  if (backend === "webgpu") assert.equal(editorRendering.adapter.isFallbackAdapter, false);

  console.log(JSON.stringify({ browser: browser.version(), colors, gallery: first,
    restarted, editor: editorRendering, sourceControlsCreditsMatch: true }));
} finally {
  await browser.close();
}

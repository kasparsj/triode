import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import { chromium, firefox } from 'playwright';

const root = new URL(process.env.TRIODE_PLAYGROUND_URL ?? 'http://127.0.0.1:8776/playground/');
const results = {};
const mode = process.env.TRIODE_CUTOVER_MODE;
const modes = mode ? [mode] : ['native', 'forced', 'unavailable', 'startup-failure'];
const raw = "setFunction({ name: 'archiveColor', type: 'src', inputs: [], glsl: 'return vec4(0.2, 0.6, 0.9, 1.0);' });\narchiveColor().out(o0);";
const shared = 'solid(params.frequency / 24, 0, 0, 1).out(o1); render(o1);';
const example = 'textured-box-jsx';
const viewport = { width: 1000, height: 780 };

async function status(page, expected) {
  await page.waitForFunction(prefix => document.querySelector('#status').textContent.startsWith(prefix), expected);
}

async function sample(page) {
  return page.evaluate(() => window.lastCanvasPixel);
}

function observe(runtime) {
  window.runtime = runtime;
  const target = document.createElement('canvas');
  target.width = target.height = 1;
  const context = target.getContext('2d', { willReadFrequently: true });
  context.globalCompositeOperation = 'copy';
  // Read the canvas while the swap-chain image is still current.
  const presentation = runtime.presentation ?? runtime.composer;
  const method = runtime.presentation ? 'draw' : 'render';
  const draw = presentation[method].bind(presentation);
  presentation[method] = (...args) => {
    draw(...args);
    const { canvas } = runtime;
    context.drawImage(canvas, Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1, 0, 0, 1, 1);
    window.lastCanvasPixel = Array.from(context.getImageData(0, 0, 1, 1).data);
  };
}

async function openArchivedSketch(page, archive, sketch, params) {
  const url = new URL(archive);
  url.search = new URLSearchParams({ example, code: sketch, params: JSON.stringify(params) });
  const response = await page.goto(url.href);
  assert.equal(response.status(), 200);
  await status(page, 'Shared sketch loaded');
  const editor = page.getByRole('textbox', { name: 'Scene cue' });
  assert.equal(await editor.inputValue(), sketch);
  assert.equal(Number(await page.getByRole('spinbutton', { name: 'Frequency value' }).inputValue()), params.frequency);
  await editor.press('Control+Shift+Enter');
  await status(page, 'Scene committed');
  return sample(page);
}

try {
  for (const selected of modes) {
    const noGpu = selected === 'unavailable' || selected === 'startup-failure';
    const browser = noGpu
      ? await firefox.launch({ firefoxUserPrefs: {
        'dom.webgpu.enabled': false, 'webgl.force-enabled': selected !== 'startup-failure',
        'webgl.disabled': selected === 'startup-failure',
      } })
      : await chromium.launch({ channel: 'chrome' });
    try {
      const context = await browser.newContext({ viewport });
      await context.addInitScript({ content: `window.observeTriodePlayground = ${observe.toString()};` });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      const url = new URL(root);
      if (selected === 'forced') url.searchParams.set('backend', 'webgl2');
      if (selected === 'startup-failure') {
        url.search = new URLSearchParams({ example, code: shared, params: '{"frequency":18}' });
      }
      await page.goto(url.href);
      const editor = page.getByRole('textbox', { name: 'Scene cue' });
      if (selected === 'startup-failure') {
        await status(page, 'Startup:');
        const text = await page.locator('#status').textContent();
        const availability = await page.evaluate(() => ({
          webgpu: !!navigator.gpu, webgl2: !!document.createElement('canvas').getContext('webgl2'),
        }));
        assert.deepEqual(availability, { webgpu: false, webgl2: false });
        assert.equal(await editor.inputValue(), shared);
        assert.equal(await page.getByRole('button', { name: 'Copy Link' }).isEnabled(), true);
        assert.equal(await page.getByRole('button', { name: 'Run', exact: true }).isEnabled(), false);
        assert.equal(await page.getByRole('button', { name: 'Reload renderer' }).isVisible(), true);
        await editor.fill(shared + '\n// preserved after restart');
        await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: 'Reload renderer' }).click()]);
        await status(page, 'Startup:');
        assert.match(await editor.inputValue(), /preserved after restart$/);
        results[selected] = { browser: browser.version(), availability, text, preserved: true };
        continue;
      }

      await status(page, 'Scene committed');
      const setup = await page.evaluate(() => ({
        rendering: window.runtime.rendering, webgpu: !!navigator.gpu,
      }));
      assert.equal(setup.rendering.backend, selected === 'native' ? 'webgpu' : 'webgl2');
      if (selected === 'native') assert.equal(setup.rendering.adapter.isFallbackAdapter, false);
      if (noGpu) assert.equal(setup.webgpu, false);
      await editor.fill(shared);
      await page.getByRole('spinbutton', { name: 'Frequency value' }).fill('18');
      await page.getByRole('button', { name: 'Run', exact: true }).click();
      await status(page, 'Scene committed');
      const pixel = await sample(page);
      assert.ok(Math.abs(pixel[0] - 191) <= 1 && pixel[1] === 0 && pixel[2] === 0, JSON.stringify(pixel));

      const archiveLink = page.getByRole('link', { name: 'Open GLSL archive' });
      const archiveUrl = new URL(await archiveLink.getAttribute('href'), page.url());
      assert.equal(archiveUrl.searchParams.get('code'), shared);
      assert.equal(archiveUrl.searchParams.get('params'), '{"frequency":18}');
      const manifest = await (await page.request.get(new URL('../archive-manifest.json', archiveUrl).href)).json();
      assert.equal(manifest.revision, '9c9603c79159d315a487dbcfda5f6b5a09d194e4');
      const archivePage = await context.newPage();
      const archivedShared = await openArchivedSketch(archivePage, archiveUrl, shared, { frequency: 18 });
      const archivedRaw = await openArchivedSketch(archivePage, archiveUrl, raw, { frequency: 12 });
      assert.deepEqual(archivedShared, pixel);
      assert.ok(archivedRaw.every((value, index) => Math.abs(value - [51, 153, 230, 255][index]) <= 1), JSON.stringify(archivedRaw));
      const source = await archivePage.locator('script[type="module"]').getAttribute('src');
      const archiveBytes = await (await archivePage.request.get(new URL(source, archivePage.url()).href)).body();
      const archiveHash = createHash('sha256').update(archiveBytes).digest('hex');
      assert.equal(archiveHash, manifest.sha256['playground/' + source.replace(/^\.\//, '')]);
      await archivePage.close();

      let deviceLoss;
      if (selected === 'forced') {
        const available = await page.evaluate(() => {
          const extension = window.runtime.renderer.getContext().getExtension('WEBGL_lose_context');
          extension?.loseContext();
          return Boolean(extension);
        });
        assert.equal(available, true);
        await status(page, 'Device:');
        assert.equal(await editor.inputValue(), shared);
        await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: 'Reload renderer' }).click()]);
        await status(page, 'Shared sketch loaded');
        assert.equal(await editor.inputValue(), shared);
        await editor.press('Control+Shift+Enter');
        await status(page, 'Scene committed');
        assert.deepEqual(await sample(page), pixel);
        deviceLoss = 'WebGL_lose_context followed by reload and successful Run';
      }
      assert.deepEqual(errors, []);
      results[selected] = { browser: browser.version(), setup, pixel, archivedShared, archivedRaw, archiveHash, deviceLoss };
    } finally {
      await browser.close();
    }
  }
} finally {
  const record = { revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    host: hostname(), results };
  if (process.env.TRIODE_EVIDENCE) await writeFile(process.env.TRIODE_EVIDENCE, JSON.stringify(record, null, 2) + '\n');
  console.log(JSON.stringify(record, null, 2));
}

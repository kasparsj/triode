import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { hostname, platform, release } from 'node:os';
import { chromium, firefox } from 'playwright';
import { createServer } from 'vite';

const server = await createServer({ server: { host: '127.0.0.1', port: 0, hmr: false, open: false } });
await server.listen();
const origin = server.resolvedUrls.local[0];
const results = {};
try {
  const modes = process.env.TRIODE_SPIKE_MODE ? [process.env.TRIODE_SPIKE_MODE] : ['native', 'forced', 'unavailable'];
  for (const mode of modes) {
    const headless = process.env.TRIODE_HEADFUL !== '1';
    const browser = mode === 'unavailable'
      ? await firefox.launch({ headless, firefoxUserPrefs: { 'dom.webgpu.enabled': false, 'webgl.force-enabled': true } })
      : await chromium.launch({
        channel: process.env.TRIODE_BROWSER ?? 'chrome', headless,
        args: (process.env.TRIODE_CHROME_ARGS ?? '').split(' ').filter(Boolean),
      });
    try {
      const page = await browser.newPage({ viewport: { width: 360, height: 220 } });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      const query = mode === 'forced' ? '?forceWebGL' : '';
      await page.goto(new URL('site/playground-r3f/spike/' + query, origin).href);
      await page.waitForFunction(() => window.spike || window.spikeError);
      const info = await page.evaluate(() => {
        if (window.spikeError) throw new Error(window.spikeError);
        return window.spike.info;
      });
      assert.equal(info.backend, mode === 'native' ? 'webgpu' : 'webgl2', JSON.stringify(info));
      assert.ok(info.adapter, JSON.stringify(info));
      if (mode === 'native') assert.equal(info.adapter.isFallbackAdapter, false, JSON.stringify(info));
      if (mode === 'unavailable') assert.equal(info.hasWebGPU, false, JSON.stringify(info));
      const rejected = await page.evaluate(() => window.spike.rejectCue());
      const pulse = await page.evaluate(() => window.spike.inspect());
      const checks = await page.evaluate(() => window.spike.counts());
      results[mode] = { browser: (mode === 'unavailable' ? 'Firefox ' : 'Chromium ') + browser.version(), info, pulse, rejected, checks, errors };
      for (const { offset, targets, presented } of pulse) {
        const expected = offset <= 0 ? 0 : 2 ** -offset;
        const observation = JSON.stringify({ mode, offset, targets, presented });
        assert.ok(Math.abs(targets[0][0] - expected) < 0.002, observation);
        assert.deepEqual(targets.slice(1).map(([red]) => red), Array(3).fill(Number(offset === 0)), observation);
        assert.ok(Math.abs(presented[0] - Math.round(expected * 255)) <= 1, observation);
      }
      assert.equal(rejected.rejected, true, JSON.stringify(rejected));
      assert.match(rejected.message, /triode_undefined_value/);
      assert.equal(rejected.samePass, true, JSON.stringify(rejected));
      assert.equal(rejected.advanced, true, JSON.stringify(rejected));
      assert.equal(checks.canvases, 1);
      assert.equal(checks.rendered, checks.animated);
      assert.deepEqual(errors, []);
      await page.evaluate(() => window.spike.stop());
    } finally {
      await browser.close();
    }
  }
} finally {
  const evidence = JSON.stringify({
    revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    dirty: Boolean(execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim()),
    host: hostname(), platform: platform(), release: release(), results,
  }, null, 2);
  if (process.env.TRIODE_EVIDENCE) await writeFile(process.env.TRIODE_EVIDENCE, evidence + '\n');
  const brief = Object.fromEntries(Object.entries(results).map(([mode, { browser, info, checks }]) => [mode, { browser, info, checks }]));
  console.log(JSON.stringify(brief, null, 2));
  await server.close();
}

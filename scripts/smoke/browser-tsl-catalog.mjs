import assert from 'node:assert/strict';
import { chromium, firefox } from 'playwright';
import { transformDefinitions } from '../../src/graph/index.js';

const root = new URL('/', process.env.TRIODE_ENGINE_URL ?? 'http://127.0.0.1:8000/');
const mode = process.env.TRIODE_CATALOG_MODE ?? 'native';
const browser = mode === 'unavailable'
  ? await firefox.launch({ firefoxUserPrefs: { 'dom.webgpu.enabled': false, 'webgl.force-enabled': true } })
  : await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage();
  const failures = [];
  page.on('pageerror', error => failures.push(error.message));
  const harness = new URL('engine-catalog.html', root).href;
  await page.route(harness, route => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><title>Triode engine catalog</title>',
  }));
  await page.goto(harness);
  await page.addScriptTag({ url: new URL('dist/triode.js', root).href });
  const result = await page.evaluate(async ({ definitions, mode }) => {
    const canvas = document.createElement('canvas');
    Object.assign(canvas, { width: 128, height: 96 });
    document.body.append(canvas);
    const gpuErrors = [];
    const runtime = await window.Triode.create({
      canvas, autoLoop: false, detectAudio: false, enableStreamCapture: false,
      forceWebGL: mode === 'forced', onError: error => gpuErrors.push(error.message),
    });
    const { solid, src, o0, o1, o2, o3, render } = runtime.synth;
    runtime.renderer.onError = error => gpuErrors.push(error.message);
    runtime.renderer.debug.onShaderError = (gl, program, vertex, fragment) => {
      gpuErrors.push(gl.getProgramInfoLog(program) || gl.getShaderInfoLog(vertex) || gl.getShaderInfoLog(fragment));
    };
    const copy = document.createElement('canvas');
    copy.width = copy.height = 1;
    const context = copy.getContext('2d', { willReadFrequently: true });
    context.globalCompositeOperation = 'copy';
    const sample = (x, y) => {
      context.drawImage(canvas, x, y, 1, 1, 0, 0, 1, 1);
      return Array.from(context.getImageData(0, 0, 1, 1).data);
    };
    const generator = name => runtime.synth[name];
    const build = (name, type) => {
      if (name === 'src') return src(o1);
      if (type === 'src') return generator(name)();
      const carrier = runtime.synth.gradient();
      return type.startsWith('combine') ? carrier[name](solid(0.5, 0.2, 0.4)) : carrier[name]();
    };
    const samples = {};
    solid(0.75, 0.25, 0.5).out(o1);
    render(o0);
    runtime.freeze(1 / 8);
    for (const { name, type } of definitions) {
      build(name, type).out(o0);
      runtime.tick(16);
      samples[name] = [sample(21, 17), sample(64, 48), sample(94, 70)];
      if (type === 'genType') {
        generator(name)().out(o0);
        runtime.tick(16);
        samples[name + ':coord'] = sample(64, 48);
      }
    }

    solid(1, 0, 0).out(o0);
    solid(0, 1, 0).out({ to: o1 });
    solid(0, 0, 1).out(o2);
    solid(1, 1, 0).out(o3);
    render();
    runtime.tick(16);
    const grid = [sample(20, 70), sample(20, 20), sample(100, 70), sample(100, 20)];
    // Sequences and callbacks use the host clock. Invalid values fall back.
    runtime.synth.bpm = 60;
    runtime.freeze(1.25);
    solid([0.25, 0.5], ({ time }) => time / 2, () => Number.NaN, 1).out(o0);
    render(o0);
    runtime.tick(16);
    const live = sample(64, 48);
    // A one-channel texture follows GLSL sampler2D's red/zero/zero/one convention.
    const data = runtime.synth.tex.data(new Uint8Array([255, 255, 64, 64]), { width: 2, height: 2 });
    src(data).out(o0);
    runtime.tick(16);
    const dataTexture = [sample(25, 70), sample(25, 20)];
    data.dispose();
    const canvasSource = runtime.synth.s0.initCanvas(2, 2);
    canvasSource.fillStyle = '#f00';
    canvasSource.fillRect(0, 0, 2, 1);
    canvasSource.fillStyle = '#0f0';
    canvasSource.fillRect(0, 1, 2, 1);
    src(runtime.synth.s0).out(o0);
    runtime.tick(16);
    const canvasTexture = [sample(25, 48), sample(25, 10), sample(25, 85)];
    const drawAndSample = () => {
      runtime.tick(16);
      return sample(64, 48);
    };
    const amount = { name: 'amount', type: 'float', default: 0.5 };
    runtime.synth.setFunction({
      name: 'customCombine', type: 'combine', inputs: [amount],
      node: (first, second, factor, { time }) => first.add(second.mul(factor)).add(time.mul(0)),
    });
    runtime.synth.setFunction({
      name: 'customCoord', type: 'combineCoord', inputs: [amount],
      node: (coordinates, second, factor, { resolution }) => coordinates.add(second.xy.mul(factor)).add(resolution.mul(0)),
    });
    solid(0.5, 0, 0).out(o1);
    drawAndSample();
    solid(0, 0.25, 0).customCombine(o1).out(o0);
    const directCombine = drawAndSample();
    solid(0, 0.25, 0).customCombine(src(o1)).out(o0);
    const nestedCombine = drawAndSample();
    runtime.synth.gradient().customCoord(o1).out(o0);
    const directCoordinates = drawAndSample();
    runtime.synth.gradient().customCoord(src(o1)).out(o0);
    const nestedCoordinates = drawAndSample();
    runtime.synth.gradient().scrollX(0.25).out(o0);
    const expectedCoordinates = drawAndSample();
    solid(o1, 0, 0).out(o0);
    const directScalar = drawAndSample();
    solid(src(o1), 0, 0).out(o0);
    const nestedScalar = drawAndSample();
    const extensionPixels = {
      directCombine, nestedCombine, directCoordinates, nestedCoordinates, expectedCoordinates, directScalar, nestedScalar,
    };
    const helpers = ['color', 'vec2', 'vec3', 'vec4', 'box3', 'quat', 'mat4', 'euler', 'sx', 'sy', 'xy', 'xyz'];
    const missingHelpers = helpers.filter(name => typeof runtime.synth[name] !== 'function');
    runtime.synth.solid3(runtime.synth.vec3(0.75, 0.25, 0.5)).out(o0);
    const vectorPixel = drawAndSample();
    runtime.synth.solid3({ 0: 0.75, 1: 0.25, 2: 0.5 }).out(o0);
    const vectorLiteralPixel = drawAndSample();
    const feedback = [];
    for (const [seed, chain] of [[1, true], [1, false]]) {
      solid(seed, 0, 0).out(o0);
      drawAndSample();
      if (chain) runtime.synth.prev().clear(0.5).out(o0);
      else {
        runtime.synth.prev().out(o0);
        o0.clear(0.5);
      }
      feedback.push([drawAndSample()[0], drawAndSample()[0]]);
      o0.clear(0);
    }
    const textureOptions = { render: false, stop: false, disposePrev: false, generateMipmaps: false };
    const flat = solid(1, 0, 0).tex(o3, { ...textureOptions, width: 11, height: 13 });
    const nested = solid(0, 1, 0).tex(o3, { ...textureOptions, fbo: { width: 11, height: 13 } });
    const textureSizes = [flat, nested].map(({ image }) => [image.width, image.height]);
    src(flat).out(o0);
    const offscreen = drawAndSample();
    render(o3);
    const preservedOutput = drawAndSample();
    render(o0);
    const atlas = runtime.synth.tex.atlas([flat, nested]);
    src(atlas).out(o0);
    runtime.tick(16);
    const atlasTiles = [sample(20, 48), sample(104, 48)];
    const mirror = runtime.synth.tex.mirror1(atlas, 2, 1);
    src(mirror).out(o0);
    runtime.tick(16);
    const mirrorTiles = [sample(10, 48), sample(50, 48), sample(78, 48), sample(118, 48)];
    const mirroredSize = [mirror.image.width, mirror.image.height];
    atlas.renderTarget.dispose();
    mirror.renderTarget.dispose();

    const rendering = runtime.rendering;
    runtime.dispose();
    return { rendering, gpuApi: Boolean(navigator.gpu), samples, grid, live, dataTexture, canvasTexture, feedback, textureSizes, offscreen, preservedOutput, atlasTiles, mirroredSize, mirrorTiles, extensionPixels, missingHelpers, vectorPixel, vectorLiteralPixel, gpuErrors };
  }, { definitions: transformDefinitions, mode });
  assert.equal(result.rendering.backend, mode === 'native' ? 'webgpu' : 'webgl2', JSON.stringify(result.rendering));
  if (mode === 'native') assert.equal(result.rendering.adapter.isFallbackAdapter, false);
  if (mode === 'unavailable') assert.equal(result.gpuApi, false);
  assert.deepEqual(result.gpuErrors, []);
  assert.deepEqual(failures, []);
  assert.deepEqual(result.grid, [[255, 0, 0, 255], [0, 255, 0, 255], [0, 0, 255, 255], [255, 255, 0, 255]]);
  assert.ok(result.live.every((value, index) => Math.abs(value - [128, 159, 0, 255][index]) <= 1), JSON.stringify(result.live));
  assert.ok(result.samples.src[1].every((value, index) => Math.abs(value - [191, 64, 128, 255][index]) <= 1),
    JSON.stringify(result.samples.src[1]));
  assert.deepEqual(result.dataTexture, [[255, 0, 0, 255], [64, 0, 0, 255]]);
  assert.deepEqual(result.canvasTexture.slice(1), [[255, 0, 0, 255], [0, 255, 0, 255]]);
  assert.ok(result.feedback.every(values => values.every((value, index) => Math.abs(value - [128, 64][index]) <= 1)),
    JSON.stringify(result.feedback));
  assert.deepEqual(result.textureSizes, [[11, 13], [11, 13]]);
  const red = [255, 0, 0, 255];
  const green = [0, 255, 0, 255];
  assert.deepEqual(result.offscreen, red);
  assert.deepEqual(result.preservedOutput, [255, 255, 0, 255]);
  assert.deepEqual(result.atlasTiles, [red, green]);
  assert.deepEqual(result.mirroredSize, [43, 13]);
  assert.deepEqual(result.mirrorTiles, [red, green, green, red]);
  const { directCombine, nestedCombine, directCoordinates, nestedCoordinates, expectedCoordinates, directScalar, nestedScalar } =
    result.extensionPixels;
  assert.deepEqual(directCombine, [64, 64, 0, 255]);
  assert.deepEqual(nestedCombine, directCombine);
  assert.deepEqual(directCoordinates, expectedCoordinates);
  assert.deepEqual(nestedCoordinates, expectedCoordinates);
  assert.deepEqual(directScalar, nestedScalar);
  assert.ok(directScalar.every((value, index) => Math.abs(value - [128, 0, 0, 255][index]) <= 1),
    JSON.stringify(directScalar));
  assert.deepEqual(result.missingHelpers, []);
  assert.ok(result.vectorPixel.every((value, index) => Math.abs(value - [191, 64, 128, 255][index]) <= 1),
    JSON.stringify(result.vectorPixel));
  assert.deepEqual(result.vectorLiteralPixel, result.vectorPixel);
  console.log(JSON.stringify({ browser: browser.version(), mode, ...result }, null, 2));
} finally {
  await browser.close();
}

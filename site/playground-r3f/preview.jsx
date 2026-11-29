import { DataUtils } from 'three';
import { compileCue, cueDestinations, cueRange } from './cue-source.js';
import Triode from '../../src/triode-synth.js';
import { createSceneHost } from './scene-host.jsx';

const canvas = document.querySelector('canvas');
const editor = document.querySelector('textarea');
const runButton = document.querySelector('#run');
const clearButton = document.querySelector('#clear');
const shutdownButton = document.querySelector('#shutdown');
const status = document.querySelector('output');
const runtime = new Triode({
  canvas, width: canvas.width, height: canvas.height,
  autoLoop: false, makeGlobal: false, detectAudio: false, enableStreamCapture: false,
});
const { synth, renderer } = runtime;
const { solid, src, o0, o1, o2, render } = synth;
const gl = renderer.getContext();
const debugRenderer = gl.getExtension('WEBGL_debug_renderer_info');
const report = (error) => {
  status.textContent = `${error.stage ?? 'Evaluation'}: ${error.message}`;
};

const host = await createSceneHost(runtime, report);
solid(0.15, 0.25, 0.5).out(o1);
src(o1).layer(src(o2)).blend(src(o0), 0.15).out(o0);
render(o0);

const original = `const cube = React.createRef();
function Spin() {
  useFrame((_, dt) => {
    if (cube.current) cube.current.rotation.y += 0.8 * dt;
  });
  return null;
}
renderScene(
  <>
    <mesh ref={cube}>
      <boxGeometry />
      <TriodeMaterial signal={src(o1)} />
    </mesh>
    <Spin />
  </>,
  o2,
  { clearAlpha: 0, controls: true },
);`;
editor.value = original;

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
let revision = 0;
let invocation = 0;
editor.addEventListener('input', () => { revision++; });

async function run(gesture) {
  const source = editor.value;
  const range = cueRange(source, editor.selectionStart, editor.selectionEnd, gesture);
  if (!range || !source.slice(...range).trim()) return;
  const initiatingRevision = revision;
  const attempt = ++invocation;
  status.textContent = 'Preparing scene';
  try {
    const lease = host.admit(cueDestinations(source, range, gesture));
    const outputText = compileCue(source, range, gesture);
    const id = await host.run(lease, (scope) =>
      new AsyncFunction(...Object.keys(scope), outputText)(...Object.values(scope)));

    if (attempt === invocation) status.textContent = `Scene committed (${id})`;
  } catch (error) {
    if (attempt === invocation) report(error);
  } finally {
    if (attempt === invocation) status.dataset.sourceRevision = initiatingRevision;
  }
}

runButton.addEventListener('click', () => run('block'));
editor.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  const gesture = event.altKey ? 'block' : event.ctrlKey ? (event.shiftKey ? 'buffer' : 'line') : null;
  if (!gesture) return;
  event.preventDefault();
  run(gesture);
});
clearButton.addEventListener('click', async () => {
  const attempt = ++invocation;
  try {
    const id = await host.clear(o2);
    if (attempt === invocation) status.textContent = `Scene cleared (${id})`;
  } catch (error) {
    report(error);
  }
});
const resizeObserver = new ResizeObserver(([{ contentRect }]) => {
  host.resize(Math.max(1, Math.round(contentRect.width)), Math.max(1, Math.round(contentRect.height)));
});
resizeObserver.observe(document.querySelector('#stage-frame'));
shutdownButton.addEventListener('click', async () => {
  invocation++;
  resizeObserver.disconnect();
  cancelAnimationFrame(request);
  request = null;
  for (const button of [runButton, clearButton, shutdownButton]) button.disabled = true;
  await host.shutdown();
  status.textContent = 'Shut down';
});

let previous;
let request;
let frame = 0;
let capture;
let pulseFrame;

function sampleOutput(output) {
  const target = output.composer.readBuffer;
  const previous = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  try {
    const type = gl.getParameter(gl.IMPLEMENTATION_COLOR_READ_TYPE);
    const pixel = type === gl.FLOAT ? new Float32Array(4)
      : type === gl.HALF_FLOAT ? new Uint16Array(4)
        : new Uint8Array(4);
    gl.readPixels(Math.floor(target.width / 2), Math.floor(target.height / 2), 1, 1, gl.RGBA, type, pixel);
    return type === gl.HALF_FLOAT ? Array.from(pixel, DataUtils.fromHalfFloat) : [...pixel];
  } finally {
    renderer.setRenderTarget(previous);
  }
}
function tick(now) {
  if (pulseFrame !== undefined) window.triodePulseValue = Number(frame + 1 === pulseFrame);
  runtime.tick(previous === undefined ? 16 : now - previous);
  frame++;
  if (capture) {
    const targets = runtime.o.map(sampleOutput);
    const pixel = new Uint8Array(4);
    gl.readPixels(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    capture.push({ ...inspect(), targets, presented: [...pixel] });
  }
  if (capture?.length > 300) capture.shift();
  previous = now;
  request = requestAnimationFrame(tick);
}
request = requestAnimationFrame(tick);
await run('buffer');

function inspect() {
  return {
    ...host.inspect(o2),
    frame,
    time: synth.time,
    gpu: gl.getParameter(debugRenderer ? debugRenderer.UNMASKED_RENDERER_WEBGL : gl.RENDERER),
    textureIds: runtime.o.map(({ composer }) => [composer.renderTarget1.texture.uuid, composer.renderTarget2.texture.uuid]),
    readIds: runtime.o.map((output) => output.getTexture().uuid),
    display: runtime.isRenderingAll ? 'all' : runtime.output.label,
    stageSize: [canvas.width, canvas.height],
    pendingFrame: request !== null,
    contextLost: gl.isContextLost(),
    scenePixel: sampleOutput(o2),
    otherScene: host.inspect(synth.o3),
    patternPixel: sampleOutput(o1),
  };
}

window.inspectTriodePreview = inspect;
window.recordTriodePreview = () => { capture = []; };
window.scheduleTriodePulse = () => {
  pulseFrame = frame + 4;
  return pulseFrame;
};
window.readTriodePreview = () => {
  const frames = capture;
  capture = undefined;
  return frames;
};

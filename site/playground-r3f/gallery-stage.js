import Triode from "../../src/triode-synth.js";
import { createSceneHost } from "./scene-host.jsx";
import { compileCue, cueDestinations } from "./cue-source.js";
import { editorExamples } from "./example-ports.js";
import { mixedSketch } from "./mixed-sketch.js";

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const evaluate = new AsyncFunction("scope", "source", "with (scope) { return eval(source); }");

export function mountGalleryStage(frame, id, onError) {
  const example = [mixedSketch, ...editorExamples].find((preset) => preset.id === id);
  if (!example) throw new Error("Unknown gallery preset");

  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-label", `${example.label} live preview`);
  frame.append(canvas);

  let runtime;
  let host;
  let resize;
  let rendererRetirement;
  let previousFrame;
  let stopped = false;
  let retirement;

  function dimensions() {
    const { width, height } = frame.getBoundingClientRect();
    const scale = Math.min(window.devicePixelRatio || 1, 960 / Math.max(width, height, 1));
    return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
  }

  function report(error) {
    if (!stopped) onError(error);
  }

  function contextLost() {
    report(new Error("The preview lost its graphics context"));
  }

  function tick(now) {
    if (stopped) return;
    try {
      runtime.tick(previousFrame === undefined ? 16 : now - previousFrame);
      previousFrame = now;
    } catch (error) {
      report(error);
    }
  }

  async function initialize() {
    if (stopped) return;
    const [width, height] = dimensions();
    canvas.addEventListener("webglcontextlost", contextLost);
    Object.assign(canvas, { width, height });
    const forceWebGL = new URLSearchParams(location.search).get("backend") === "webgl2";
    runtime = await Triode.create({
      canvas, width, height, detectAudio: false, makeGlobal: false, autoLoop: false, forceWebGL,
      enableStreamCapture: false, onError: report,
    });

    // The host disposes its runtime synchronously, but the renderer also retires backend resources asynchronously.
    const dispose = runtime.renderer.dispose.bind(runtime.renderer);
    runtime.renderer.dispose = () => rendererRetirement ??= dispose();
    if (stopped) return;

    host = await createSceneHost(runtime, report);
    if (stopped) return;
    resize = new ResizeObserver(() => host.resize(...dimensions()));
    resize.observe(frame);
    await runtime.renderer.setAnimationLoop(tick);
  }

  const initialized = Promise.resolve().then(initialize);
  const ready = initialized.then(async () => {
    if (stopped) return;
    const source = example.code.trimStart();
    const range = [0, source.length];
    const params = Object.freeze(Object.fromEntries(example.params.map(({ name, value }) => [name, value])));
    const lease = host.admit(cueDestinations(source, range, "buffer"));
    const compiled = compileCue(source, range, "buffer");
    await host.run(lease, (scope) =>
      evaluate(Object.assign(scope, { params }), "(async () => {\n" + compiled + "\n})()"));

    if (!stopped) return runtime.isRenderingAll ? "" : runtime.output.label;
  });

  function stop() {
    if (retirement) return retirement;
    stopped = true;
    resize?.disconnect();
    canvas.removeEventListener("webglcontextlost", contextLost);
    canvas.remove();

    // Join renderer startup before releasing the canvas. The cue itself can need a frame to resolve.
    retirement = initialized.catch(() => {}).then(async () => {
      if (!runtime) return;
      const { renderer } = runtime;
      const gl = renderer.backend.isWebGLBackend ? renderer.getContext() : null;
      await renderer.setAnimationLoop(null);
      try {
        if (host) await host.shutdown();
        else runtime.dispose();
        await rendererRetirement;
      } finally {
        if (gl && !gl.isContextLost()) gl.getExtension("WEBGL_lose_context")?.loseContext();
      }
    });
    return retirement;
  }

  return { ready, stop };
}

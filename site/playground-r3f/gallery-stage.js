import Triode from "../../src/triode-synth.js";
import { createSceneHost } from "./scene-host.jsx";
import { runCue } from "./cue-runner.js";
import { editorExamples } from "./example-ports.js";
import { audioBandHistory, createAudioBandControls } from "./audio-band-history.js";
import {
  configureMandelbrotZoom, connectMandelbrotNavigation, createMandelbrotLandmarks,
} from "./mandelbrot-navigation.js";

export function mountGalleryStage(frame, id, onError) {
  const example = editorExamples.find((preset) => preset.id === id);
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
  let disconnectNavigation;
  let mandelbrotControls;
  let audioBands;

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

  function setPresentation(active) {
    if (!audioBands) return;
    const toolbar = active ? frame.querySelector(".sketch-presentation-actions") : frame.nextElementSibling;
    toolbar.prepend(audioBands.controls);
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
    const paramScope = example.id === "mandelbrot" ? { values: { ...params } } : undefined;
    if (example === audioBandHistory) audioBands = createAudioBandControls("gallery-quiet");
    await runCue(host, {
      source, range, gesture: "buffer",
      prepare: () => ({
        bindings: { params, ...(audioBands && { audioBandCanvas: audioBands.canvas }) },
        options: { params, paramScope },
      }),
    });

    if (stopped) return;
    if (audioBands) {
      setPresentation(frame.hasAttribute("data-presentation"));
      audioBands.setAvailable(true);
    }
    if (paramScope) {
      mandelbrotControls = document.createElement("div");
      mandelbrotControls.className = "sketch-mandelbrot-controls";
      const zoomLabel = document.createElement("label");
      const zoomInput = document.createElement("input");
      zoomLabel.append("Zoom", zoomInput);
      const zoom = configureMandelbrotZoom(zoomInput, example.params.find(({ name }) => name === "zoom"));
      zoom.sync(paramScope.values.zoom);
      const updateView = values => {
        for (const [name, value] of Object.entries(values)) {
          paramScope.values[name] = value;
          host.updateLiveParam(paramScope, name, value);
        }
        zoom.sync(paramScope.values.zoom);
      };
      zoomInput.addEventListener("input", () => updateView({ zoom: zoom.read() }));
      mandelbrotControls.append(zoomLabel, createMandelbrotLandmarks(updateView, "gallery-quiet"));
      frame.after(mandelbrotControls);
      disconnectNavigation = connectMandelbrotNavigation(canvas, example.params, () => paramScope.values, updateView);
    }
    return runtime.isRenderingAll ? "" : runtime.output.label;
  });

  function stop() {
    if (retirement) return retirement;
    stopped = true;
    audioBands?.dispose();
    audioBands = undefined;
    disconnectNavigation?.();
    mandelbrotControls?.remove();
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

  return { ready, stop, setPresentation };
}

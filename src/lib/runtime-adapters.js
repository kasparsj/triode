import Output from '../output.js';
import Source from '../triode-source.js';
import Sandbox from '../eval-sandbox.js';
import { createSignalFactory } from '../graph/index.js';
import { tslTransforms } from '../tsl/transforms.js';
import { createPresentation, createRenderer } from '../tsl/renderer.js';
import Audio from './audio.js';
import VidRecorder from './video-recorder.js';

const createDefaultRuntimeAdapters = () => ({
  createLoop(tick, renderer) {
    let previous;
    return {
      start() {
        void renderer.setAnimationLoop(now => {
          tick(previous === undefined ? 16 : now - previous);
          previous = now;
        });
      },
      stop() {
        previous = undefined;
        void renderer.setAnimationLoop(null);
      },
    };
  },
  createAudio: options => new Audio(options),
  createVideoRecorder: stream => new VidRecorder(stream),
  captureCanvasStream: (canvas, fps = 25) => canvas.captureStream(fps),
  createOutput: (index, runtime) => new Output(index, runtime),
  createSource: options => new Source(options),
  createGeneratorFactory: options => createSignalFactory(tslTransforms, options),
  createSandbox: (synth, makeGlobal, userProps) => new Sandbox(synth, makeGlobal, userProps),
  createPresentation,
  createRenderer: (canvas, options) => createRenderer(canvas, options),
});

const defaultRuntimeAdapters = createDefaultRuntimeAdapters();

const resolveRuntimeAdapters = (overrides = {}) =>
  Object.assign({}, defaultRuntimeAdapters, overrides || {});

export {
  createDefaultRuntimeAdapters,
  defaultRuntimeAdapters,
  resolveRuntimeAdapters,
};

import { clearTarget, withRendererState } from '../../src/output.js';
import { drawWithShaderErrors, validateDraw } from '../../src/tsl/renderer.js';

function createFrameTargets(runtime, resetHistory) {
  const writes = runtime.o.map(({ history }) => history.write.clone());
  const emptyRead = resetHistory?.history.read.clone();
  return {
    writes, emptyRead, resetHistory,
    dispose() {
      writes.forEach(target => target.dispose());
      emptyRead?.dispose();
    },
  };
}

function drawFrame(runtime, graphs, buffers, stageMedia, candidatesOnly = false, seeds) {
  const { renderer } = runtime;
  const slots = runtime.o.map((output, index) => ({
    output, history: output.history, passes: output.passes, target: buffers.writes[index],
  }));
  const restoreMedia = stageMedia();
  try {
    withRendererState(renderer, () => {
      for (const { output, history, target } of slots) {
        let read = history.read;
        if (output === buffers.resetHistory) {
          // Keep the committed buffers intact until the first frame of the new preset succeeds.
          read = buffers.emptyRead;
          clearTarget(renderer, read);
          clearTarget(renderer, target);
        } else {
          renderer.initRenderTarget(target);
          // A partial draw must start with the previous contents of the write buffer.
          renderer.copyTextureToTexture(history.write.texture, target.texture);
        }
        output.history = { read, write: target };
        if (graphs.has(output)) output.passes = graphs.get(output).passes;
      }
      const frame = runtime.frameState();
      for (const { output, target } of slots) {
        const source = seeds?.get(output);
        if (source) {
          // The earlier source has already drawn into scratch. A seed is a
          // linear copy, so downstream outputs see it in this same frame.
          renderer.copyTextureToTexture(source.getTexture(), target.texture);
          [output.history.read, output.history.write] = [target, output.history.read];
        } else if (!candidatesOnly || graphs.has(output)) {
          output.tick(frame);
        }
      }
    });
    return slots.filter(({ output, target }) => output.history.read === target);
  } finally {
    for (const { output, history, passes } of slots) {
      output.history = history;
      output.passes = passes;
    }
    restoreMedia();
  }
}

export async function validateCandidateFrame(runtime, graphs, stageMedia, hasMedia, resetHistory) {
  const buffers = createFrameTargets(runtime, graphs.has(resetHistory) ? resetHistory : undefined);
  try {
    await validateDraw(runtime.renderer, () => drawFrame(runtime, graphs, buffers, stageMedia, !hasMedia));
  } finally {
    buffers.dispose();
  }
}

export function stageCandidateFrame(runtime, graphs, stageMedia, seeds, resetHistory) {
  const buffers = createFrameTargets(runtime, graphs.has(resetHistory) ? resetHistory : undefined);
  const { renderer } = runtime;
  let rendered;
  const draw = () => { rendered = drawFrame(runtime, graphs, buffers, stageMedia, false, seeds); };
  let validation;
  try {
    if (renderer.backend.device) validation = validateDraw(renderer, draw);
    else drawWithShaderErrors(renderer, draw);
  } catch (error) {
    buffers.dispose();
    throw error;
  }
  return {
    validation,
    dispose: buffers.dispose,
    publish() {
      for (const { history, target } of rendered) {
        renderer.copyTextureToTexture(target.texture, history.write.texture);
      }
      for (const { history } of rendered) {
        [history.read, history.write] = [history.write, history.read];
      }
    },
  };
}

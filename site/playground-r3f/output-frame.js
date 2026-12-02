import { withRendererState } from '../../src/output.js';
import { drawWithShaderErrors, validateDraw } from '../../src/tsl/renderer.js';

function drawFrame(runtime, graphs, scratch, stageMedia, candidatesOnly, seeds) {
  const { renderer } = runtime;
  const slots = runtime.o.map((output, index) => ({
    output, history: output.history, passes: output.passes, target: scratch[index],
  }));
  const restoreMedia = stageMedia();
  try {
    withRendererState(renderer, () => {
      for (const { output, history, target } of slots) {
        renderer.initRenderTarget(target);
        // A partial draw must start with the previous contents of the write buffer.
        renderer.copyTextureToTexture(history.write.texture, target.texture);
        output.history = { read: history.read, write: target };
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

export async function validateCandidateFrame(runtime, graphs, stageMedia, hasMedia) {
  const scratch = runtime.o.map(({ history }) => history.write.clone());
  try {
    await validateDraw(runtime.renderer, () => drawFrame(runtime, graphs, scratch, stageMedia, !hasMedia));
  } finally {
    scratch.forEach(target => target.dispose());
  }
}

export function stageCandidateFrame(runtime, graphs, stageMedia, seeds) {
  const scratch = runtime.o.map(({ history }) => history.write.clone());
  const { renderer } = runtime;
  const dispose = () => scratch.forEach(target => target.dispose());
  let rendered;
  const draw = () => { rendered = drawFrame(runtime, graphs, scratch, stageMedia, false, seeds); };
  let validation;
  try {
    if (renderer.backend.device) validation = validateDraw(renderer, draw);
    else drawWithShaderErrors(renderer, draw);
  } catch (error) {
    dispose();
    throw error;
  }
  return {
    validation,
    dispose,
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

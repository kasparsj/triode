import { prepareOutputFrame } from '../../src/output.js';
import { drawWithShaderErrors, validateDraw } from '../../src/tsl/renderer.js';

function prepareFrame(runtime, graphs, stageMedia, { resetHistory, ...options }) {
  const frame = prepareOutputFrame(runtime.renderer, runtime.o, graphs, {
    ...options,
    resetHistory: graphs.has(resetHistory) ? resetHistory : undefined,
  });
  return {
    ...frame,
    draw() {
      const restoreMedia = stageMedia();
      try { frame.draw(runtime.frameState()); }
      finally { restoreMedia(); }
    },
  };
}

export async function validateCandidateFrame(runtime, graphs, stageMedia, hasMedia, resetHistory) {
  const frame = prepareFrame(runtime, graphs, stageMedia, { resetHistory, candidatesOnly: !hasMedia });
  try { await validateDraw(runtime.renderer, frame.draw); }
  finally { frame.dispose(); }
}

export function stageCandidateFrame(runtime, graphs, stageMedia, seeds, resetHistory) {
  const frame = prepareFrame(runtime, graphs, stageMedia, { resetHistory, seeds });
  const { renderer } = runtime;
  let validation;
  try {
    if (renderer.backend.device) validation = validateDraw(renderer, frame.draw);
    else drawWithShaderErrors(renderer, frame.draw);
  } catch (error) {
    frame.dispose();
    throw error;
  }
  return { validation, dispose: frame.dispose, publish: frame.publish };
}

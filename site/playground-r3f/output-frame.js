import { withRendererState } from '../../src/output.js';
import { validateDraw } from '../../src/tsl/renderer.js';

function drawFrame(runtime, graphs, writeTargets, stageMedia, candidatesOnly = false) {
  const slots = runtime.o.map((output, index) => ({
    output, history: output.history, passes: output.passes, write: writeTargets[index],
  }));
  const restoreMedia = stageMedia();
  try {
    withRendererState(runtime.renderer, () => {
      for (const { output, history, write } of slots) {
        output.history = { read: history.read, write };
        if (graphs.has(output)) output.passes = graphs.get(output).passes;
      }
      const frame = runtime.frameState();
      for (const { output } of slots) {
        if (!candidatesOnly || graphs.has(output)) output.tick(frame);
      }
    });
    return slots.map(({ output }) => output.history.read);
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

export function drawCandidateFrame(runtime, graphs, stageMedia) {
  const write = runtime.o.map(({ history }) => history.write);
  const rendered = drawFrame(runtime, graphs, write, stageMedia);
  for (let i = 0; i < runtime.o.length; i++) {
    const output = runtime.o[i];
    if (rendered[i] === write[i]) {
      [output.history.read, output.history.write] = [output.history.write, output.history.read];
    }
  }
}

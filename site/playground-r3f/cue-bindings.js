import * as threeGlobals from '../../src/three/globals.js';

export const hookNames = [
  'speed', 'bpm', 'fps', 'update', 'afterUpdate',
  'click', 'mousedown', 'mouseup', 'mousemove', 'keydown', 'keyup',
];

export const liveReads = ['time', 'width', 'height', 'mouse', 'stats', 'math', 'noiseUtil', 'random', 'arr', ...Object.keys(threeGlobals)];

export function cueError(cause, stage) {
  if (cause instanceof Error && cause.stage) return cause;
  const error = new Error(cause instanceof Error ? cause.message : String(cause), { cause });
  error.stage = stage;
  return error;
}

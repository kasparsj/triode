// SPDX-License-Identifier: AGPL-3.0-only
import { disposePasses, exchangeOutputGraph, prepareOutputFrame, prepareOutputGraph } from '../output.js';
import { validateDraw } from '../tsl/renderer.js';
import { requireOutput, ScenePass, scenePassRecord } from './pass.js';

export { createMipmappedSampler, createScenePass } from './pass.js';

export async function installScenePass(output, handle) {
  requireOutput(output);
  const record = scenePassRecord(handle);
  if (record.state !== 'fresh') throw new Error('Scene passes can be installed only once');
  record.state = 'installing';

  const { synth } = output;
  const graph = prepareOutputGraph([record.pass]);
  let frame;
  try {
    frame = prepareOutputFrame(synth.renderer, [output], new Map([[output, graph]]));
    await validateDraw(synth.renderer, () => frame.draw(synth.frameState()));
    frame.publish();
  } catch (error) {
    record.state = 'rejected';
    try { frame?.dispose(); }
    catch (cleanupError) {
      throw new AggregateError([error, cleanupError], 'Scene installation and scratch cleanup failed');
    }
    throw error;
  }

  const previous = exchangeOutputGraph(output, graph);
  record.state = 'installed';
  const result = { status: 'installed' };
  try { disposePasses(previous); }
  catch (error) { result.retirementError = error; }
  try { frame.dispose(); }
  catch (error) { result.cleanupError = error; }
  return result;
}

export function removeScenePass(output) {
  requireOutput(output);
  if (output.passes.length !== 1 || !(output.passes[0] instanceof ScenePass)) return false;
  output.stop();
  return true;
}

import { NoBlending } from 'three';
import { CopyShader } from 'three/examples/jsm/shaders/CopyShader.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { validateDraw, withRendererState } from './scene-pass.js';

export function drawCandidateFrame(runtime, graphs) {
  const { renderer } = runtime;
  const copy = new ShaderPass(CopyShader);
  copy.material.blending = NoBlending;
  copy.material.depthTest = false;
  copy.material.depthWrite = false;
  const slots = runtime.o.map((slot) => {
    const { composer } = slot;
    const saved = [composer.readBuffer, composer.writeBuffer];
    return {
      composer, saved, scratch: saved.map((target) => target.clone()),
      graph: graphs.get(slot),
      passes: composer.passes,
    };
  });
  const transfer = (source, destination) => copy.render(renderer, destination, source);

  try {
    withRendererState(renderer, () => {
      for (const { composer, saved, scratch, graph } of slots) {
        saved.forEach((target, index) => transfer(target, scratch[index]));
        [composer.readBuffer, composer.writeBuffer] = scratch;
        if (graph) composer.passes = graph.passes;
      }
      validateDraw(renderer, () => runtime.o.forEach((slot) => slot.tick()));
      for (const { composer, saved, scratch } of slots) {
        scratch.forEach((target, index) => transfer(target, saved[index]));
        const readIndex = scratch.indexOf(composer.readBuffer);
        composer.readBuffer = saved[readIndex];
        composer.writeBuffer = saved[1 - readIndex];
      }
    });
  } catch (error) {
    for (const { composer, saved } of slots) {
      [composer.readBuffer, composer.writeBuffer] = saved;
    }
    throw error;
  } finally {
    for (const { composer, passes, scratch } of slots) {
      composer.passes = passes;
      scratch.forEach((target) => target.dispose());
    }
    copy.dispose();
  }
}

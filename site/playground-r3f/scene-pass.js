import { LinearMipmapLinearFilter } from 'three';
import { withRendererState } from '../../src/output.js';
import { createBlit, createTarget } from '../../src/tsl/renderer.js';

export class ScenePass {
  constructor(scene, camera, clearAlpha) {
    this.scene = scene;
    this.camera = camera;
    this.clearAlpha = clearAlpha;
    this.prepare = new Set();
    this.enabled = true;
  }

  draw(renderer, target, frame) {
    withRendererState(renderer, () => {
      for (const prepare of this.prepare) prepare(renderer, frame);
      this.scene.traverse(object => {
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        if (materials.some(material => material?.isShaderMaterial)) {
          throw new TypeError('Open ShaderMaterial sketches in the archived GLSL Playground.');
        }
      });
      renderer.setRenderTarget(target);
      renderer.setScissorTest(false);
      renderer.setClearColor(0, this.clearAlpha);
      // WebGL clears depth and stencil together when both flags are set.
      renderer.clear(true, target.depthBuffer, target.stencilBuffer);
      renderer.render(this.scene, this.camera);
    });
  }

  dispose() {}
}

export function createMipmappedSampler(output) {
  const { read } = output.history;
  const target = createTarget(read.width, read.height, {
    depthBuffer: false, generateMipmaps: true, minFilter: LinearMipmapLinearFilter,
  });
  const copy = createBlit();
  return {
    texture: target.texture,
    update(renderer) {
      const buffer = output.history.read;
      target.setSize(buffer.width, buffer.height);
      copy.draw(renderer, buffer.texture, target);
    },
    dispose() {
      copy.dispose();
      target.dispose();
    },
  };
}

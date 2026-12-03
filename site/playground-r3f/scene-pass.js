import { LinearMipmapLinearFilter } from 'three';
import { resolveReadTarget, withRendererState } from '../../src/output.js';
import { createBlit, createTarget } from '../../src/tsl/renderer.js';

export class ScenePass {
  constructor(scene, camera, { clearAlpha = 0, shadows = false, staticScene = false } = {}) {
    this.scene = scene;
    this.camera = camera;
    this.clearAlpha = clearAlpha;
    this.shadows = shadows;
    this.staticScene = staticScene;
    this.prepare = new Set();
    this.enabled = true;
  }

  draw(renderer, target, frame, view) {
    withRendererState(renderer, () => {
      if (this.staticScene) {
        const { width, height } = target;
        if (this.cache?.width !== width || this.cache?.height !== height) {
          const cache = createTarget(width, height);
          try {
            this.render(renderer, cache, frame, view);
          } catch (error) {
            cache.dispose();
            throw error;
          }
          this.cache?.dispose();
          this.cache = cache;
        }
        renderer.copyTextureToTexture(this.cache.texture, target.texture);
        return;
      }
      this.render(renderer, target, frame, view);
    });
  }

  render(renderer, target, frame, view) {
    for (const prepare of this.prepare) prepare(renderer, frame, view);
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
    const shadowsEnabled = renderer.shadowMap.enabled;
    try {
      if (this.shadows) renderer.shadowMap.enabled = true;
      renderer.render(this.scene, this.camera);
    } finally {
      renderer.shadowMap.enabled = shadowsEnabled;
    }
  }

  dispose() { this.cache?.dispose(); }
}

export function createMipmappedSampler(output) {
  const { read } = output.history;
  const target = createTarget(read.width, read.height, {
    depthBuffer: false, generateMipmaps: true, minFilter: LinearMipmapLinearFilter,
  });
  const copy = createBlit();
  return {
    texture: target.texture,
    update(renderer, view) {
      const buffer = resolveReadTarget(output, view);
      target.setSize(buffer.width, buffer.height);
      copy.draw(renderer, buffer.texture, target);
    },
    dispose() {
      copy.dispose();
      target.dispose();
    },
  };
}

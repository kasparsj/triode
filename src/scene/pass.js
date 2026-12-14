// SPDX-License-Identifier: AGPL-3.0-only
import { LinearMipmapLinearFilter } from 'three';
import Output, { resolveReadTarget, withRendererState } from '../output.js';
import { createBlit, createTarget } from '../tsl/renderer.js';

const handles = new WeakMap();
const samplers = new WeakMap();

export function requireOutput(output) {
  if (!(output instanceof Output) || output.disposed || !output.synth.o.includes(output)) {
    throw new TypeError('Expected an active Triode output');
  }
}

export class ScenePass {
  constructor(scene, camera, { clearAlpha, shadows, staticScene, renderTarget }, onDispose) {
    this.scene = scene;
    this.camera = camera;
    this.clearAlpha = clearAlpha;
    this.shadows = shadows;
    this.staticScene = staticScene;
    this.renderTarget = renderTarget;
    this.onDispose = onDispose;
    this.prepare = new Set();
    this.enabled = true;
  }

  draw(renderer, target, frame, view) {
    withRendererState(renderer, () => {
      if (this.staticScene) {
        const { width, height } = target;
        if (this.cache?.width !== width || this.cache?.height !== height) {
          const cache = this.renderTarget ? target.clone() : createTarget(width, height);
          try {
            this.render(renderer, cache, frame, view);
          } catch (error) {
            cache.dispose();
            throw error;
          }
          const previous = this.cache;
          this.cache = cache;
          previous?.dispose();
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
        throw Object.assign(new TypeError('ShaderMaterial is unsupported. Use a Three.js node material.'), {
          code: 'TRIODE_SCENE_SHADER_MATERIAL',
        });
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

  dispose() {
    this.onDispose();
    this.prepare.clear();
    const cache = this.cache;
    this.cache = undefined;
    cache?.dispose();
  }
}

export function scenePassRecord(handle) {
  const record = handles.get(handle);
  if (!record) throw new TypeError('Expected a Triode scene pass');
  return record;
}

export function createScenePass(scene, camera, {
  clearAlpha = 0, shadows = false, staticScene = false, renderTarget,
} = {}) {
  if (!scene?.isScene || !camera?.isCamera) throw new TypeError('Expected a Three.js scene and camera');
  if (renderTarget !== undefined && !renderTarget?.isRenderTarget) {
    throw new TypeError('Expected a Three.js render target');
  }

  const bindings = new Set();
  const record = {
    state: 'fresh',
    pass: new ScenePass(scene, camera, { clearAlpha, shadows, staticScene, renderTarget }, () => {
      record.state = 'disposed';
      for (const detach of bindings) detach();
    }),
  };
  const { pass } = record;
  const handle = {
    connectSampler(sampler) {
      if (record.state !== 'fresh' && record.state !== 'installed') {
        throw new Error('Expected a fresh or installed scene pass');
      }
      const sample = samplers.get(sampler);
      if (!sample || sample.disposed) throw new TypeError('Expected a live Triode mip sampler');
      const update = (renderer, _frame, view) => sample.update(renderer, view);
      const detach = () => {
        if (!bindings.delete(detach)) return;
        pass.prepare.delete(update);
        sample.bindings.delete(detach);
      };
      bindings.add(detach);
      sample.bindings.add(detach);
      pass.prepare.add(update);
      return detach;
    },
    dispose() {
      if (record.state === 'installed' || record.state === 'installing') {
        throw new Error('Cannot dispose an installed or pending scene pass');
      }
      if (record.state !== 'disposed') pass.dispose();
    },
  };
  handles.set(handle, record);
  return handle;
}

export function createMipmappedSampler(output) {
  requireOutput(output);
  const { read } = output.history;
  const target = createTarget(read.width, read.height, {
    depthBuffer: false, generateMipmaps: true, minFilter: LinearMipmapLinearFilter,
  });
  const copy = createBlit();
  const sample = {
    bindings: new Set(),
    disposed: false,
    update(renderer, view) {
      const buffer = resolveReadTarget(output, view);
      target.setSize(buffer.width, buffer.height);
      copy.draw(renderer, buffer.texture, target);
    },
  };
  const sampler = {
    texture: target.texture,
    dispose() {
      if (sample.disposed) return;
      if (sample.bindings.size) throw new Error('Disconnect the mip sampler before disposing it');
      sample.disposed = true;
      try { copy.dispose(); }
      finally { target.dispose(); }
    },
  };
  samplers.set(sampler, sample);
  return sampler;
}

// Playground stages sampler and material updates together in its cue transaction.
export function updateMipmappedSampler(sampler, renderer, view) {
  samplers.get(sampler).update(renderer, view);
}

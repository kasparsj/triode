// SPDX-License-Identifier: AGPL-3.0-only
import { Color, Vector4 } from 'three';
import { mix, texture, uniform, uv, vec4 } from 'three/tsl';
import {
  createQuad, createSignalPass, createTarget, emptyTexture,
} from './tsl/renderer.js';

export function resolveTexture(source) {
  return source?.getTexture?.() ?? source?.texture ?? (source?.isTexture ? source : emptyTexture);
}

export function withRendererState(renderer, draw) {
  const target = renderer.getRenderTarget();
  const face = renderer.getActiveCubeFace();
  const level = renderer.getActiveMipmapLevel();
  const viewport = renderer.getViewport(new Vector4());
  const scissor = renderer.getScissor(new Vector4());
  const scissorTest = renderer.getScissorTest();
  const color = renderer.getClearColor(new Color());
  const alpha = renderer.getClearAlpha();
  const autoClear = renderer.autoClear;
  try {
    return draw();
  } finally {
    renderer.autoClear = autoClear;
    renderer.setClearColor(color, alpha);
    renderer.setViewport(viewport);
    renderer.setScissor(scissor);
    renderer.setScissorTest(scissorTest);
    renderer.setRenderTarget(target, face, level);
  }
}

export function clearTarget(renderer, target) {
  withRendererState(renderer, () => {
    renderer.setRenderTarget(target);
    renderer.setClearColor(0, 0);
    renderer.clear();
  });
}

function createFade({ amount = 1, color = 0 }) {
  const previous = texture(emptyTexture, uv()).setUpdateMatrix(false);
  const tint = uniform(new Color(color));
  const quad = createQuad(mix(previous, vec4(tint, 1), amount));
  return {
    draw(renderer, target, prior) {
      previous.value = prior.texture;
      quad.draw(renderer, target);
    },
    dispose: quad.dispose,
  };
}

export default class Output {
  constructor(index, synth) {
    this.synth = synth;
    this.label = 'o' + index;
    this.index = index;
    this.passes = [];
    this.history = {
      read: createTarget(synth.width, synth.height),
      write: createTarget(synth.width, synth.height),
    };
    this.clearNow();
  }

  autoClear(amount = 1, color = 0) {
    this.outputFade?.dispose();
    this.outputFade = amount > 0 ? createFade({ amount, color }) : null;
    return this;
  }

  clear(amount, color) {
    return this.autoClear(amount, color);
  }

  createFbo(options = {}) {
    return createTarget(this.synth.width, this.synth.height, options);
  }

  resize(width, height) {
    this.history.read.setSize(width, height);
    this.history.write.setSize(width, height);
    this.clearNow();
  }

  getTexture() {
    return this.history.read.texture;
  }

  prepareGraph(graph, options = {}, registry = this.synth.generator.registry) {
    const { renderTarget, autoClear, viewport, fx, layers } = options;
    if (layers != null) throw new TypeError('Compose signals with layer() or render an explicit scene');
    if (fx != null) throw new TypeError('Composer effects run in the archived GLSL Playground. Use a TSL transform in Triode.');
    const signal = createSignalPass(graph, registry, resolveTexture, this);
    const fade = autoClear && createFade(typeof autoClear === 'number' ? { amount: autoClear } : autoClear);
    const pass = {
      renderTarget,
      draw: (renderer, target, frame) => {
        target = renderTarget ?? target;
        if (fade) fade.draw(renderer, target, this.history.read);
        if (viewport) {
          const { x, y, width, height } = viewport;
          const saved = target.viewport.clone();
          target.viewport.set(x, y, width, height);
          try { signal.draw(renderer, target, frame); }
          finally { target.viewport.copy(saved); }
        } else {
          signal.draw(renderer, target, frame);
        }
      },
      dispose() { fade?.dispose(); signal.dispose(); },
    };
    return { passes: [pass] };
  }

  setGraph(graph, options, registry) {
    this.installGraph(this.prepareGraph(graph, options, registry));
  }

  installGraph(graph) {
    this.stop();
    this.passes = graph.passes;
  }

  stop() {
    this.passes.forEach(pass => pass.dispose());
    this.passes = [];
  }

  clearNow() {
    clearTarget(this.synth.renderer, this.history.read);
    clearTarget(this.synth.renderer, this.history.write);
  }

  tick(frame = this.synth.frameState()) {
    const active = this.passes.filter(pass => pass.enabled !== false);
    if (active.length === 0) return;
    const { renderer } = this.synth;
    const { read, write } = this.history;
    this.outputFade?.draw(renderer, write, read);
    for (const pass of active) pass.draw(renderer, write, frame);
    if (active.some(pass => !pass.renderTarget)) [this.history.read, this.history.write] = [write, read];
  }

  renderTexture(graph, options = {}, registry) {
    const { render = true, stop = false, disposePrev = true, fbo: fboOptions, renderTarget } = options;
    const target = renderTarget ?? this.createFbo(fboOptions);
    let prepared;
    try {
      prepared = this.prepareGraph(graph, {}, registry);
      if (render) withRendererState(this.synth.renderer, () => {
        for (const pass of prepared.passes) pass.draw(this.synth.renderer, target, this.synth.frameState());
      });
    } catch (error) {
      if (!renderTarget) target.dispose();
      throw error;
    } finally {
      prepared?.passes.forEach(pass => pass.dispose());
    }
    if (stop) this.stop();
    if (disposePrev) this.textureTarget?.dispose();
    if (!renderTarget) {
      this.textureTarget = target;
      this.ownedTargets ??= new Set();
      this.ownedTargets.add(target);
      target.addEventListener('dispose', () => this.ownedTargets.delete(target));
    }
    return target.texture;
  }

  dispose() {
    this.stop();
    this.history.read.dispose();
    this.history.write.dispose();
    for (const target of this.ownedTargets ?? []) target.dispose();
    this.outputFade?.dispose();
  }
}

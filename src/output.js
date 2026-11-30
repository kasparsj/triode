// SPDX-License-Identifier: AGPL-3.0-only
import { Color, Vector4 } from 'three';
import { mix, texture, uniform, uv, vec4 } from 'three/tsl';
import { fbo } from './three/tx.js';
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
    renderer.clear(true, target.depthBuffer, target.stencilBuffer);
  });
}

function fadeSettings(amount = 0, color = 0) {
  return { amount: uniform(amount), color: uniform(new Color(color)) };
}

function fadeSample(sample, { amount, color }) {
  // A full clear affects the destination. A partial clear also fades feedback.
  return mix(sample, vec4(color, 1), amount.lessThan(1).select(amount.max(0), 0));
}

function createFadePass(outputFade, graphFade) {
  const previous = texture(emptyTexture, uv()).setUpdateMatrix(false);
  const quad = createQuad(fadeSample(fadeSample(previous, outputFade), graphFade));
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
    this.outputFade ??= fadeSettings();
    this.outputFade.amount.value = amount;
    this.outputFade.color.value.set(color);
    return this;
  }

  clear(amount, color) {
    return this.autoClear(amount, color);
  }

  createFbo(options = {}) {
    return fbo({ width: this.synth.width, height: this.synth.height, ...options });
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
    const outputFade = this.outputFade ??= fadeSettings();
    const settings = typeof autoClear === 'number' ? { amount: autoClear } : autoClear;
    const graphFade = fadeSettings(settings?.amount ?? 0, settings?.color);
    const transformPrevious = sample => fadeSample(fadeSample(sample, outputFade), graphFade);
    const signal = createSignalPass(graph, registry, resolveTexture, this, transformPrevious);
    const fade = viewport && createFadePass(outputFade, graphFade);
    const pass = {
      renderTarget,
      draw: (renderer, target, frame) => {
        target = renderTarget ?? target;
        const outputAmount = outputFade.amount.value;
        const graphAmount = graphFade.amount.value;
        if (outputAmount >= 1 || graphAmount >= 1) clearTarget(renderer, target);
        if (viewport) {
          if (fade && (outputAmount > 0 && outputAmount < 1 || graphAmount > 0 && graphAmount < 1)) {
            fade.draw(renderer, target, this.history.read);
          }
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
    for (const pass of active) pass.draw(renderer, write, frame);
    if (active.some(pass => !pass.renderTarget)) [this.history.read, this.history.write] = [write, read];
  }

  renderTexture(graph, options = {}, registry) {
    const {
      render = true, stop = true, disposePrev = true, fbo: fboOptions, renderTarget,
      autoClear, viewport, ...textureOptions
    } = options;
    const target = renderTarget ?? this.createFbo({ ...textureOptions, ...fboOptions });
    let prepared;
    try {
      prepared = this.prepareGraph(graph, { autoClear, viewport }, registry);
      withRendererState(this.synth.renderer, () => {
        const renderer = this.synth.renderer;
        const frame = this.synth.frameState();
        for (const pass of prepared.passes) pass.draw(renderer, target, frame);
        if (render) {
          for (const pass of prepared.passes) pass.draw(renderer, this.history.write, frame);
          [this.history.read, this.history.write] = [this.history.write, this.history.read];
        }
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
  }
}

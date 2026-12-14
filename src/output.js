// SPDX-License-Identifier: AGPL-3.0-only
import { Color, Vector4 } from 'three';
import { mix, texture, uniform, uv, vec4 } from 'three/tsl';
import { fbo } from './three/tx.js';
import {
  createQuad, createSignalPass, createTarget, emptyTexture,
} from './tsl/renderer.js';

const scopedReads = new WeakMap();
const historyResets = new WeakMap();

function readTextureSource(source, view, fallback) {
  const read = () => source?.getTexture?.() ?? source?.texture ?? (source?.isTexture ? source : fallback);
  if (!view || !source) return read();
  // A wrapper can call Output.getTexture() itself. Expose scratch only for that synchronous read.
  const previous = [];
  for (const [output, history] of view.histories) {
    previous.push([output, scopedReads.get(output)]);
    scopedReads.set(output, history);
  }
  try { return read(); }
  finally {
    for (const [output, history] of previous) {
      if (history) scopedReads.set(output, history);
      else scopedReads.delete(output);
    }
  }
}

export function resolveReadTarget(output, view) {
  return view?.histories.get(output)?.read ?? output.history.read;
}

export function resolveTexture(source, view, fallback = emptyTexture) {
  const history = view?.histories.get(source);
  if (history) return history.read.texture;
  const texture = readTextureSource(source, view, fallback);
  return view?.textures.get(texture) ?? texture;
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

function swapHistory(history) {
  [history.read, history.write] = [history.write, history.read];
}

function drawPasses(renderer, passes, history, frame, view, targetFor = target => target) {
  const active = passes.filter(pass => pass.enabled !== false);
  for (const pass of active) {
    const target = pass.renderTarget ? targetFor(pass.renderTarget) : history.write;
    pass.beforeDraw?.(frame);
    if (view) pass.draw(renderer, target, frame, view);
    else pass.draw(renderer, target, frame);
  }
  if (active.some(pass => !pass.renderTarget)) swapHistory(history);
}

export function disposePasses(passes) {
  for (const pass of new Set(passes)) pass.dispose?.();
}

export function exchangeOutputGraph(output, graph) {
  const previous = output.passes;
  output.passes = graph.takePasses();
  return previous;
}

export function prepareOutputGraph(passes) {
  let owned = true;
  return {
    passes,
    takePasses() {
      if (!owned) throw new Error('Output passes already transferred or disposed');
      owned = false;
      return passes;
    },
    dispose() {
      if (!owned) return;
      owned = false;
      disposePasses(passes);
    },
  };
}

const colorTextures = target => target.textures ?? [target.texture];

function copyTarget(renderer, from, to) {
  const source = colorTextures(from);
  const destination = colorTextures(to);
  source.forEach((texture, index) => renderer.copyTextureToTexture(texture, destination[index]));
}

export function prepareOutputFrame(renderer, outputs, graphs, { resetHistory, candidatesOnly = false, seeds } = {}) {
  const view = { histories: new Map(), textures: new Map() };
  const borrowed = new Map();
  const owned = new Set();
  const slots = [];
  let drawn = false;
  let published = false;
  let released = false;

  function clone(target) {
    const copy = target.clone();
    owned.add(copy);
    return copy;
  }

  function copyBorrowed(target) {
    const existing = borrowed.get(target);
    if (existing) return existing.copy;

    const copy = clone(target);
    const entry = { copy, invalidated: false, invalidate: () => { entry.invalidated = true; } };
    borrowed.set(target, entry);
    // Three also emits dispose when resizing replaces a target's backing.
    target.addEventListener('dispose', entry.invalidate);
    renderer.initRenderTarget(target);
    renderer.initRenderTarget(copy);
    copyTarget(renderer, target, copy);
    const textures = colorTextures(copy);
    colorTextures(target).forEach((texture, index) => view.textures.set(texture, textures[index]));
    return copy;
  }

  function releaseBorrowed() {
    for (const [target, { invalidate }] of borrowed) target.removeEventListener('dispose', invalidate);
    borrowed.clear();
  }

  function dispose() {
    if (released) return;
    released = true;
    releaseBorrowed();
    for (const target of owned) target.dispose();
    owned.clear();
  }

  try {
    for (const output of outputs) {
      const { history, passes } = output;
      const reset = output === resetHistory;
      const target = clone(history.write);
      const working = { read: reset ? clone(history.read) : history.read, write: target };
      view.histories.set(output, working);
      slots.push({ output, history, read: history.read, write: history.write, target, working, passes, reset,
        resetVersion: historyResets.get(output) });
    }
  } catch (error) {
    dispose();
    throw error;
  }

  return {
    draw(frame) {
      if (released || drawn) throw new Error('Expected an unused scratch frame');
      withRendererState(renderer, () => {
        for (const { write, target, working, reset } of slots) {
          if (reset) {
            clearTarget(renderer, working.read);
            clearTarget(renderer, target);
          } else {
            // Partial draws start from the retained write pixels, not the read pixels.
            renderer.initRenderTarget(target);
            copyTarget(renderer, write, target);
          }
        }
        for (const { output, target, working, passes } of slots) {
          const source = seeds?.get(output);
          if (source) {
            // The earlier source has already drawn into scratch for this frame.
            renderer.copyTextureToTexture(resolveTexture(source, view), target.texture);
            swapHistory(working);
          } else if (!candidatesOnly || graphs.has(output)) {
            drawPasses(renderer, graphs.get(output)?.passes ?? passes, working, frame, view, copyBorrowed);
          }
        }
      });
      drawn = true;
    },
    publish() {
      if (!drawn || published || released) throw new Error('Expected a drawn scratch frame');
      for (const { output, history, read, write, passes, target, resetVersion } of slots) {
        if (output.history !== history || output.passes !== passes || history.read !== read || history.write !== write
          || resetVersion !== historyResets.get(output) || write.width !== target.width || write.height !== target.height) {
          throw new Error('Output changed during scratch frame');
        }
      }
      for (const [target, { copy, invalidated }] of borrowed) {
        if (invalidated || target.width !== copy.width || target.height !== copy.height || target.depth !== copy.depth) {
          throw new Error('Target changed during scratch frame');
        }
      }
      const written = slots.filter(({ working, target }) => working.read === target);
      for (const { write, target } of written) copyTarget(renderer, target, write);
      for (const [target, { copy }] of borrowed) copyTarget(renderer, copy, target);
      for (const { history } of written) swapHistory(history);
      published = true;
      releaseBorrowed();
    },
    dispose,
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
    return (scopedReads.get(this) ?? this.history).read.texture;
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
      draw: (renderer, target, frame, view) => {
        const outputAmount = outputFade.amount.value;
        const graphAmount = graphFade.amount.value;
        if (outputAmount >= 1 || graphAmount >= 1) clearTarget(renderer, target);
        if (viewport) {
          if (fade && (outputAmount > 0 && outputAmount < 1 || graphAmount > 0 && graphAmount < 1)) {
            fade.draw(renderer, target, resolveReadTarget(this, view));
          }
          const { x, y, width, height } = viewport;
          const saved = target.viewport.clone();
          target.viewport.set(x, y, width, height);
          try { signal.draw(renderer, target, frame, view); }
          finally { target.viewport.copy(saved); }
        } else {
          signal.draw(renderer, target, frame, view);
        }
      },
      dispose() { fade?.dispose(); signal.dispose(); },
    };
    return prepareOutputGraph([pass]);
  }

  setGraph(graph, options, registry) {
    this.installGraph(this.prepareGraph(graph, options, registry));
  }

  installGraph(graph) {
    disposePasses(exchangeOutputGraph(this, graph));
  }

  stop() {
    const previous = this.passes;
    this.passes = [];
    disposePasses(previous);
  }

  clearNow() {
    // Resizing back to the original dimensions must not revive an old scratch frame.
    historyResets.set(this, (historyResets.get(this) ?? 0) + 1);
    clearTarget(this.synth.renderer, this.history.read);
    clearTarget(this.synth.renderer, this.history.write);
  }

  tick(frame = this.synth.frameState()) {
    drawPasses(this.synth.renderer, this.passes, this.history, frame);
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
        drawPasses(renderer, prepared.passes, { read: this.history.read, write: target }, frame);
        if (render) drawPasses(renderer, prepared.passes, this.history, frame);
      });
    } catch (error) {
      if (!renderTarget) target.dispose();
      throw error;
    } finally {
      prepared?.dispose();
    }
    if (stop) this.stop();
    if (disposePrev && this.textureTarget !== target) this.textureTarget?.dispose();
    if (!renderTarget) {
      this.textureTarget = target;
      this.ownedTargets ??= new Set();
      this.ownedTargets.add(target);
      let { width, height, depth } = target;
      const retire = () => {
        // setSize releases the old allocation after updating the dimensions.
        // This Output still owns the target and any backing allocated for it later.
        if (target.width !== width || target.height !== height || target.depth !== depth) {
          ({ width, height, depth } = target);
          return;
        }
        target.removeEventListener('dispose', retire);
        this.ownedTargets.delete(target);
        if (this.textureTarget === target) this.textureTarget = undefined;
      };
      target.addEventListener('dispose', retire);
    }
    return target.texture;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.stop();
    this.history.read.dispose();
    this.history.write.dispose();
    for (const target of this.ownedTargets ?? []) target.dispose();
  }
}

import { describe, expect, it, vi } from 'vitest';
import { Color, RenderTarget, Vector4 } from 'three';
import Output, { prepareOutputFrame, prepareOutputGraph, resolveReadTarget, resolveTexture } from '../../src/output.js';

describe('output history', () => {
  const makeOutput = () => {
    const read = { texture: {} };
    const write = { texture: {} };
    const renderer = {};
    const pass = { draw: vi.fn(), dispose: vi.fn() };
    const output = Object.assign(Object.create(Output.prototype), {
      history: { read, write }, passes: [pass], synth: { renderer },
    });
    return { output, pass, read, write, renderer };
  };

  it('publishes the written target once after a pass', () => {
    const { output, pass, read, write, renderer } = makeOutput();
    const frame = { time: 2 };
    output.tick(frame);
    expect(pass.draw).toHaveBeenCalledWith(renderer, write, frame);
    expect(output.getTexture()).toBe(write.texture);
    expect(output.history.write).toBe(read);
  });

  it('keeps the last texture for a quarantined or externally targeted pass', () => {
    const { output, pass, read } = makeOutput();
    pass.enabled = false;
    output.tick({});
    expect(pass.draw).not.toHaveBeenCalled();
    pass.enabled = true;
    pass.renderTarget = {};
    output.tick({});
    expect(pass.draw).toHaveBeenCalledTimes(1);
    expect(output.getTexture()).toBe(read.texture);
  });

  it('keeps the last texture if a draw throws', () => {
    const { output, pass, read } = makeOutput();
    pass.draw.mockImplementation(() => { throw new Error('Draw failed'); });
    expect(() => output.tick({})).toThrow('Draw failed');
    expect(output.getTexture()).toBe(read.texture);
  });

  it('disposes the replaced graph exactly once', () => {
    const { output, pass } = makeOutput();
    const replacement = [{ draw: vi.fn(), dispose: vi.fn() }];
    const prepared = prepareOutputGraph(replacement);
    output.installGraph(prepared);
    prepared.dispose();
    expect(pass.dispose).toHaveBeenCalledTimes(1);
    expect(output.passes).toBe(replacement);
    expect(replacement[0].dispose).not.toHaveBeenCalled();
    expect(() => output.installGraph(prepared)).toThrow('already transferred');
    output.stop();
    output.stop();
    expect(replacement[0].dispose).toHaveBeenCalledTimes(1);
  });
});

function makeTarget(values = [0, 0]) {
  const listeners = new Set<() => void>();
  const target = {
    width: 2, height: 1, texture: { isTexture: true, values },
    clone() {
      const copy = makeTarget();
      copy.setSize(this.width, this.height);
      return copy;
    },
    setSize(width: number, height: number) {
      this.width = width;
      this.height = height;
    },
    dispose: vi.fn(() => { for (const listener of listeners) listener(); }),
    addEventListener(_type: string, listener: () => void) { listeners.add(listener); },
    removeEventListener(_type: string, listener: () => void) { listeners.delete(listener); },
  };
  return target;
}

function lifecycleHarness() {
  let clear;
  let target;
  const renderer = {
    autoClear: false,
    setRenderTarget(next) { target = next; }, getRenderTarget: () => target,
    getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0,
    getViewport: () => new Vector4(), setViewport() {}, getScissor: () => new Vector4(), setScissor() {},
    getScissorTest: () => false, setScissorTest() {}, getClearColor: () => new Color(), setClearColor() {},
    getClearAlpha: () => 0, initRenderTarget() {},
    clear() { target.texture.values = [0, 0]; clear?.(target); },
    copyTextureToTexture(source, destination) { destination.values = source.values.slice(); },
  };
  function output(read, write = [0, 0]) {
    return Object.assign(Object.create(Output.prototype), {
      synth: { renderer, frameState: () => ({}), generator: { registry: new Map() } },
      history: { read: makeTarget(read), write: makeTarget(write) },
      passes: [],
    });
  }
  return { output, renderer, watchClear: callback => { clear = callback; } };
}

describe('shared pass and scratch lifecycle', () => {
  it('runs enabled pass preparation immediately before installed and scratch draws', () => {
    const { output, renderer } = lifecycleHarness();
    const out = output([0, 0]);
    const disabled = { enabled: false, beforeDraw: vi.fn(), draw: vi.fn() };
    const calls = [];
    let fade;
    const pass = {
      beforeDraw(frame) {
        calls.push('sample');
        if (frame.fade < 0) throw new RangeError('Bad fade');
        fade = frame.fade;
      },
      draw(_renderer, target) {
        calls.push('draw');
        target.texture.values[0] = fade;
      },
    };
    out.passes = [disabled, pass];
    out.tick({ fade: 0.25 });
    expect(out.getTexture().values[0]).toBe(0.25);
    const rejected = prepareOutputFrame(renderer, [out], new Map());
    expect(() => rejected.draw({ fade: -1 })).toThrow('Bad fade');
    rejected.dispose();
    expect(out.getTexture().values[0]).toBe(0.25);
    const scratch = prepareOutputFrame(renderer, [out], new Map());
    scratch.draw({ fade: 0.5 });
    expect(out.getTexture().values[0]).toBe(0.25);
    scratch.publish();
    scratch.dispose();
    expect(out.getTexture().values[0]).toBe(0.5);
    expect(calls).toEqual(['sample', 'draw', 'sample', 'sample', 'draw']);
    expect(disabled.beforeDraw).not.toHaveBeenCalled();
    expect(disabled.draw).not.toHaveBeenCalled();
  });

  it('uses the same sequential read order in installed and scratch frames and retains partial write pixels', () => {
    const { output, renderer } = lifecycleHarness();
    function run(scratch) {
      const a = output([1, 21], [11, 31]);
      const b = output([2, 22], [12, 32]);
      const c = output([3, 23], [13, 33]);
      const outputs = [a, b, c];
      const actual = () => outputs.map(item => item.getTexture().values.slice());
      const read = (item, view) => resolveTexture(item, view).values[0];
      const assertInstalled = (view, item, original) => {
        if (view) expect(item.getTexture().values[0]).toBe(original);
      };
      a.passes = [{ draw: (_r, target, _frame, view) => {
        assertInstalled(view, a, 1);
        target.texture.values[0] = read(a, view) + read(c, view);
      } }];
      b.passes = [{ draw: (_r, target, _frame, view) => {
        assertInstalled(view, a, 1);
        assertInstalled(view, b, 2);
        assertInstalled(view, c, 3);
        target.texture.values[0] = read(a, view) + read(b, view) + read(c, view);
      } }];
      c.passes = [{ draw: (_r, target) => { target.texture.values[0] = 8; } }];
      let prepared;
      if (scratch) {
        prepared = prepareOutputFrame(renderer, outputs, new Map());
        prepared.draw({});
        expect(actual()).toEqual([[1, 21], [2, 22], [3, 23]]);
        expect(outputs.map(item => item.history.write.texture.values)).toEqual([[11, 31], [12, 32], [13, 33]]);
        prepared.publish();
        expect(() => prepared.publish()).toThrow('Expected a drawn');
        prepared.dispose();
      } else {
        for (const item of outputs) item.tick({});
      }
      return actual();
    }
    expect(run(true)).toEqual([[4, 31], [9, 32], [8, 33]]);
    expect(run(false)).toEqual(run(true));
  });

  it('resolves wrapped getters from the working slot without remapping a literal installed texture', () => {
    const { output, renderer } = lifecycleHarness();
    const producer = output([1, 21], [11, 31]);
    const consumer = output([2, 22], [12, 32]);
    const literal = producer.getTexture();
    const wrapper = { getTexture: () => producer.getTexture() };
    producer.passes = [{ draw: (_r, target) => { target.texture.values[0] = 4; } }];
    consumer.passes = [{ draw: (_r, target, _frame, view) => {
      expect(producer.getTexture()).toBe(literal);
      expect(resolveTexture(literal, view)).toBe(literal);
      expect(resolveTexture(wrapper, view)).toBe(resolveTexture(producer, view));
      expect(producer.getTexture()).toBe(literal);
      target.texture.values[0] = resolveTexture(wrapper, view).values[0];
    } }];
    const frame = prepareOutputFrame(renderer, [producer, consumer], new Map());
    try {
      frame.draw({});
      expect(producer.getTexture()).toBe(literal);
      frame.publish();
      expect(consumer.getTexture().values[0]).toBe(4);
    } finally { frame.dispose(); }
  });

  it('restores a nested and interrupted wrapper read to the preceding view', () => {
    const { output } = lifecycleHarness();
    const out = output([1, 21]);
    const installed = out.getTexture();
    const first = makeTarget([4, 0]);
    const second = makeTarget([8, 0]);
    const view = target => ({ histories: new Map([[out, { read: target }]]), textures: new Map() });
    const broken = { getTexture() {
      expect(out.getTexture()).toBe(second.texture);
      throw new Error('Wrapper failed');
    } };
    const wrapper = { getTexture() {
      expect(out.getTexture()).toBe(first.texture);
      expect(() => resolveTexture(broken, view(second))).toThrow('Wrapper failed');
      return out.getTexture();
    } };
    expect(resolveTexture(wrapper, view(first))).toBe(first.texture);
    expect(out.getTexture()).toBe(installed);
    expect(() => resolveTexture(broken, view(second))).toThrow('Wrapper failed');
    expect(out.getTexture()).toBe(installed);
  });

  it('isolates reset targets and clips an invalidated candidate without swapping installed state', () => {
    const { output, renderer, watchClear } = lifecycleHarness();
    const out = output([5, 6], [7, 8]);
    const history = out.history;
    const candidate = [{
      draw: (_r, target, _frame, view) => {
        expect(resolveReadTarget(out, view).texture.values).toEqual([0, 0]);
        target.texture.values[0] = 9;
      },
    }];
    const cleared = [];
    watchClear(target => cleared.push(target));
    const frame = prepareOutputFrame(renderer, [out], new Map([[out, { passes: candidate }]]), { resetHistory: out });
    frame.draw({});
    expect(out.history).toBe(history);
    expect(history.read.texture.values).toEqual([5, 6]);
    expect(history.write.texture.values).toEqual([7, 8]);
    expect(cleared).toHaveLength(2);
    history.write.width = 3;
    expect(() => frame.publish()).toThrow('Output changed during scratch frame');
    frame.dispose();
    frame.dispose();
    for (const target of cleared) expect(target.dispose).toHaveBeenCalledTimes(1);
    expect(history.read.dispose).not.toHaveBeenCalled();
    expect(history.write.dispose).not.toHaveBeenCalled();
  });

  it.each(['resize round trip', 'clear'])('cannot publish stale scratch after an installed %s', operation => {
    const { output, renderer } = lifecycleHarness();
    const out = output([1, 2]);
    out.resize(16, 16);
    out.passes = [{ draw: (_r, target) => { target.texture.values[0] = 42; } }];
    const installed = out.history;
    const { read, write } = installed;
    const frame = prepareOutputFrame(renderer, [out], new Map());
    try {
      frame.draw({});
      if (operation === 'resize round trip') {
        out.resize(17, 17);
        out.resize(16, 16);
      } else {
        out.clearNow();
      }
      expect(out.history).toBe(installed);
      expect(installed.read).toBe(read);
      expect(installed.write).toBe(write);
      expect(out.getTexture().values).toEqual([0, 0]);
      expect(() => frame.publish()).toThrow('Output changed during scratch frame');
      expect(out.getTexture().values).toEqual([0, 0]);
    } finally { frame.dispose(); }
  });

  it('stages external-target writes for later reads without advancing that output history or owning the target', () => {
    const { output, renderer } = lifecycleHarness();
    const first = output([1, 11], [2, 22]);
    const second = output([3, 33], [4, 44]);
    const external = makeTarget([5, 55]);
    const removeListener = vi.spyOn(external, 'removeEventListener');
    const disabled = vi.fn();
    const writer = vi.fn((_r, target) => { target.texture.values[0] = 8; });
    first.passes = [{ draw: disabled, enabled: false }, { draw: writer, renderTarget: external }];
    second.passes = [{ draw: (_r, target, _frame, view) => {
      target.texture.values[0] = resolveTexture(external.texture, view).values[0];
    } }];
    const outputs = [first, second];
    const before = first.history.read;
    const rejected = prepareOutputFrame(renderer, outputs, new Map());
    rejected.draw({});
    rejected.dispose();
    expect(removeListener).toHaveBeenCalledTimes(1);
    expect(external.texture.values).toEqual([5, 55]);
    expect(first.history.read).toBe(before);
    expect(second.getTexture().values).toEqual([3, 33]);
    expect(writer.mock.calls[0][1].dispose).toHaveBeenCalledTimes(1);
    expect(external.dispose).not.toHaveBeenCalled();
    const staged = prepareOutputFrame(renderer, outputs, new Map());
    staged.draw({});
    staged.publish();
    expect(removeListener).toHaveBeenCalledTimes(2);
    staged.dispose();
    expect(removeListener).toHaveBeenCalledTimes(2);
    expect(external.texture.values).toEqual([8, 55]);
    expect(first.history.read).toBe(before);
    expect(second.getTexture().values).toEqual([8, 44]);
    expect(disabled).not.toHaveBeenCalled();
    first.dispose();
    first.dispose();
    expect(external.dispose).not.toHaveBeenCalled();
    expect(before.dispose).toHaveBeenCalledTimes(1);
  });

  it.each(['resize round trip', 'dispose'])('rejects a borrowed target %s before publishing any writes', operation => {
    const { output, renderer } = lifecycleHarness();
    const out = output([1, 2], [3, 4]);
    const { read, write } = out.history;
    const external = new RenderTarget(2, 1);
    const externalTexture = Object.assign(external.texture, { values: [5, 6] });
    const removeListener = vi.spyOn(external, 'removeEventListener');
    out.passes = [
      { draw: (_r, target) => { target.texture.values[0] = 8; } },
      { draw: (_r, target) => { target.texture.values[0] = 9; }, renderTarget: external },
    ];
    const frame = prepareOutputFrame(renderer, [out], new Map());
    try {
      frame.draw({});
      if (operation === 'resize round trip') {
        external.setSize(3, 1);
        external.setSize(2, 1);
      } else {
        external.dispose();
      }
      externalTexture.values = [10, 11];
      expect(() => frame.publish()).toThrow('Target changed during scratch frame');
      expect(externalTexture.values).toEqual([10, 11]);
      expect(out.history.read).toBe(read);
      expect(out.history.write).toBe(write);
      expect(write.texture.values).toEqual([3, 4]);
    } finally { frame.dispose(); }
    expect(removeListener).toHaveBeenCalledTimes(1);
    expect(removeListener).toHaveBeenCalledWith('dispose', expect.any(Function));
  });

  it('disposes abandoned prepared passes without touching installed passes or caller-owned targets', () => {
    const { output } = lifecycleHarness();
    const out = output([1, 2]);
    const installed = { dispose: vi.fn() };
    const external = makeTarget();
    const candidate = { dispose: vi.fn(), renderTarget: external };
    out.passes = [installed];
    const abandoned = prepareOutputGraph([candidate]);
    abandoned.dispose();
    abandoned.dispose();
    expect(() => out.installGraph(abandoned)).toThrow('already transferred');
    expect(installed.dispose).not.toHaveBeenCalled();
    expect(candidate.dispose).toHaveBeenCalledTimes(1);
    expect(external.dispose).not.toHaveBeenCalled();
  });

  it('gives normal tex default display and stop behavior, keeps offscreen histories, and disposes only its owned targets', () => {
    const { output } = lifecycleHarness();
    const out = output([1, 2]);
    const pass = { dispose: vi.fn(), draw: (_r, target) => { target.texture.values = [6, 7]; } };
    const previous = { dispose: vi.fn() };
    out.passes = [previous];
    out.prepareGraph = () => prepareOutputGraph([pass]);
    const owned = makeTarget();
    out.createFbo = () => owned;
    expect(out.renderTexture({})).toBe(owned.texture);
    expect(out.getTexture().values).toEqual([6, 7]);
    expect(previous.dispose).toHaveBeenCalledTimes(1);
    expect(pass.dispose).toHaveBeenCalledTimes(1);
    const borrowed = makeTarget();
    const retainedRead = out.history.read;
    expect(out.renderTexture({}, { renderTarget: borrowed, render: false, stop: false })).toBe(borrowed.texture);
    expect(out.history.read).toBe(retainedRead);
    expect(owned.dispose).toHaveBeenCalledTimes(1);
    out.dispose();
    out.dispose();
    expect(owned.dispose).toHaveBeenCalledTimes(1);
    expect(borrowed.dispose).not.toHaveBeenCalled();
  });

  it.each(['replacement', 'output disposal'])('keeps a resized and reused tex target owned until %s', operation => {
    const { output } = lifecycleHarness();
    const out = output([1, 2]);
    const owned = new RenderTarget(2, 1);
    const replacement = new RenderTarget(2, 1);
    const disposeOwned = vi.spyOn(owned, 'dispose');
    const disposeReplacement = vi.spyOn(replacement, 'dispose');
    const pass = { draw: (_r, target) => { target.texture.values = [6, 7]; } };
    out.prepareGraph = () => prepareOutputGraph([pass]);
    out.createFbo = vi.fn().mockReturnValueOnce(owned).mockReturnValueOnce(replacement);
    const offscreen = { render: false, stop: false };
    out.renderTexture({}, offscreen);
    owned.setSize(3, 1);
    out.renderTexture({}, { ...offscreen, renderTarget: owned });
    expect(disposeOwned).toHaveBeenCalledTimes(1);
    if (operation === 'replacement') {
      out.renderTexture({}, offscreen);
      expect(disposeOwned).toHaveBeenCalledTimes(2);
    }
    out.dispose();
    expect(disposeOwned).toHaveBeenCalledTimes(2);
    expect(disposeReplacement).toHaveBeenCalledTimes(operation === 'replacement' ? 1 : 0);
  });

  it('does not dispose an owned tex target again after the caller releases it', () => {
    const { output } = lifecycleHarness();
    const out = output([1, 2]);
    const owned = new RenderTarget(2, 1);
    const dispose = vi.spyOn(owned, 'dispose');
    out.prepareGraph = () => prepareOutputGraph([{ draw: vi.fn() }]);
    out.createFbo = vi.fn().mockReturnValueOnce(owned).mockReturnValueOnce(new RenderTarget(2, 1));
    out.renderTexture({}, { render: false });
    owned.setSize(3, 1);
    owned.dispose();
    out.renderTexture({}, { render: false });
    out.dispose();
    expect(dispose).toHaveBeenCalledTimes(2);
  });
});

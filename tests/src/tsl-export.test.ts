import { describe, expect, it, vi } from 'vitest';
import { attribute, float, getCurrentStack, glslFn, int, screenCoordinate, uint, uniform, vec2, wgslFn } from 'three/tsl';
import type { SignalGraph } from 'triode/graph';
import { emitSignalFunction, type SignalFunctionLayout, type SignalFunctionTransform } from 'triode/tsl';
import { createSignalFactory, transformDefinitions } from '../../src/graph/index.js';
import { compileSignal } from '../../src/tsl/signal-node.js';
import { tslTransforms } from '../../src/tsl/transforms.js';

const layout = {
  name: 'shade', type: 'vec4', inputs: [
    { name: 'st', type: 'vec2' },
    { name: 'time', type: 'float' },
    { name: 'resolution', type: 'vec2' },
    { name: 'historyMix', type: 'float' },
  ],
} as const satisfies SignalFunctionLayout;

const slot = { id: 'output' };
const mix = { binding: 'historyMix' };
const { generators: { osc, shape, src } } = createSignalFactory(transformDefinitions, {
  textureReference: value => value === slot ? slot.id : null,
});
const { generators: { prev, osc: historyOsc } } = createSignalFactory<number>(transformDefinitions);
const frameBindings = ({ st, time, resolution }) => ({ coordinates: st, frame: { time, resolution } });

describe.each([
  { language: 'glsl', entry: 'vec4 shade(', dependency: 'vec4 previous',
    helper: () => glslFn('vec4 previous(vec2 st) { return vec4(st, 0.0, 1.0); }') },
  { language: 'wgsl', entry: 'fn shade(', dependency: 'fn previous',
    helper: () => wgslFn('fn previous(st: vec2<f32>) -> vec4<f32> { return vec4<f32>(st, 0.0, 1.0); }') },
] as const)('$language signal function export', ({ language, entry, dependency, helper }) => {
  it('emits a plain graph with a host sampler and custom source transform', () => {
    const graph: SignalGraph<'o0'> = { version: 1, swizzle: null, operations: [{
      name: 'src', type: 'src', inputs: [{
        name: 'tex', type: 'sampler2D', value: { kind: 'texture', reference: 'o0' },
      }],
    }] };
    const registry = new Map<string, SignalFunctionTransform>([
      ['src', { node: (st, sample) => sample(st) }],
    ]);
    const previous = helper();
    const sampleReference = vi.fn(() => st => previous(st));
    const source = emitSignalFunction(graph, { language, layout, registry,
      bindings: parameters => ({ ...frameBindings(parameters), sampleReference }),
    });
    expect(source).toContain(entry);
    expect(source).toContain('previous( st )');
    expect(source).not.toContain('fract( st )');
    expect(sampleReference.mock.calls).toEqual([['o0']]);
  });

  it('lowers built-in Triode operations with host frame, scalar and texture bindings', () => {
    const graph = osc(8, 0.2, 0.25).modulateHue(src(slot).rotate(13), 0.25)
      .blend(src(slot), mix).toGraph();
    const previous = helper();
    const sampleReference = vi.fn(() => coordinates => previous(coordinates));
    const source = emitSignalFunction(graph, { language, layout,
      bindings: ({ st, time, resolution, historyMix }) => ({
        coordinates: st, frame: { time, resolution }, sampleReference,
        resolveConstant: (value, type) => value === mix && type === 'float' ? historyMix : undefined,
      }),
    });
    expect(source).toContain(entry);
    expect(source.indexOf(dependency)).toBeGreaterThanOrEqual(0);
    expect(source.indexOf(dependency)).toBeLessThan(source.indexOf(entry));
    expect(source.split(dependency)).toHaveLength(2);
    expect(source).toMatch(/\btime \*/);
    expect(source).toMatch(/\/ resolution\b/);
    expect(source).toMatch(/, historyMix \)/);
    expect(source).toContain('previous( fract(');
    expect(sampleReference.mock.calls).toEqual([[slot.id], [slot.id]]);
    expect(source).not.toMatch(/\b(?:uniform|attribute|nodeUniform\w*)\b/);
  });

  it.each([0, undefined])('passes the previous-frame reference %s to the host sampler', previousOutput => {
    const previous = helper();
    const sampleReference = vi.fn(() => st => previous(st));
    const source = emitSignalFunction(prev().toGraph(), { language, layout,
      bindings: parameters => ({ ...frameBindings(parameters), sampleReference, previousOutput }),
    });
    expect(source).toContain('previous( fract( st ) )');
    expect(sampleReference).toHaveBeenCalledWith(previousOutput);
  });

  it('uses the supplied history reference for prev inside a branch', () => {
    const previous = helper();
    const sampleReference = vi.fn(() => st => previous(st));
    const source = emitSignalFunction(historyOsc().blend(prev()).toGraph(), { language, layout,
      bindings: parameters => ({ ...frameBindings(parameters), sampleReference, previousOutput: 0 }),
    });
    expect(source).toContain('previous( fract( st ) )');
    expect(sampleReference.mock.calls).toEqual([[0]]);
  });

  it('emits a parameterless function with constant host bindings', () => {
    const source = emitSignalFunction(osc().toGraph(), { language, layout: { ...layout, inputs: [] },
      bindings: () => ({ coordinates: vec2(0.5), frame: { time: float(0), resolution: vec2(1) } }),
    });
    expect(source).toContain(`${entry}  )`);
  });

  it.each([
    { type: 'int', node: () => int(7), wgslType: 'i32', literal: '7' },
    { type: 'uint', node: () => uint(7), wgslType: 'u32', literal: '7u' },
  ] as const)('emits $type from a custom transform registry', ({ type, node, wgslType, literal }) => {
    const graph: SignalGraph = { version: 1, swizzle: null, operations: [{ name: 'level', type: 'src', inputs: [] }] };
    const registry = new Map<string, SignalFunctionTransform>([
      ['level', { node, returnType: type }],
    ]);
    const source = emitSignalFunction(graph, { language, layout: { ...layout, type }, registry, bindings: frameBindings });
    expect(source).toContain(language === 'glsl' ? `${type} shade(` : `-> ${wgslType}`);
    expect(source).toContain(`return ${literal};`);
  });

  it('uses the language-specific two-input arctangent', () => {
    for (const signal of [shape(), osc().kaleid(), osc().modulateKaleid(osc())]) {
      const source = emitSignalFunction(signal.toGraph(), { language, layout, bindings: frameBindings });
      expect(source).toMatch(language === 'glsl' ? /\batan\(/ : /\batan2\(/);
    }
  });

  it('keeps the active TSL stack when a nested export fails', () => {
    const incoming = getCurrentStack();
    const options = { language, layout, bindings: frameBindings };
    const source = emitSignalFunction(osc(13).toGraph(), { ...options, bindings: parameters => ({
      ...frameBindings(parameters), resolveConstant: value => {
        if (value !== 13) return undefined;
        const outer = getCurrentStack();
        const expectedOne = float(0).toVar('expectedOne');
        expect(() => emitSignalFunction(osc(() => 8).toGraph(), options)).toThrow('runtime uniform updates');
        expect(getCurrentStack()).toBe(outer);
        expectedOne.assign(1);
        return expectedOne;
      },
    }) });
    expect(source).toMatch(/\bexpectedOne = 1\.0;/);
    expect(getCurrentStack()).toBe(incoming);
  });

  it.each([
    ['uniform', () => uniform(1)],
    ['screen coordinate', () => screenCoordinate.x],
    ['geometry attribute', () => attribute('weight', 'float')],
  ])('rejects an unbound %s', (_name, node) => {
    expect(() => emitSignalFunction(osc(13).toGraph(), { language, layout, bindings: parameters => ({
      ...frameBindings(parameters), resolveConstant: value => value === 13 ? node() : undefined,
    }) })).toThrow('through host bindings');
  });
});

it('rejects graphs that need browser-side updates or an unbound texture', () => {
  const options = { language: 'glsl' as const, layout,
    bindings: ({ st, time, resolution }) => ({ coordinates: st, frame: { time, resolution } }),
  };
  expect(() => emitSignalFunction(osc(() => 8).toGraph(), options)).toThrow('runtime uniform updates');
  expect(() => emitSignalFunction(src(slot).toGraph(), options)).toThrow('require a sampler binding');
});

it('keeps callbacks and sequences available to the browser runtime', () => {
  const callback = vi.fn(({ time }) => time * 8);
  const graph = osc(callback, [0.1, 0.2]).toGraph();
  const registry = new Map(tslTransforms.map(transform => [transform.name, transform]));
  const compiled = compileSignal(graph, registry, { coordinates: vec2(0.5) });
  const frame = { time: 0.25, width: 640, height: 480, bpm: 60 };
  compiled.update(frame);
  expect(callback).toHaveBeenCalledWith(frame);
});

import { describe, expect, it, vi } from 'vitest';
import { glslFn, vec2, wgslFn } from 'three/tsl';
import { createSignalFactory, transformDefinitions } from '../../src/graph/index.js';
import { emitSignalFunction } from '../../src/tsl/export-signal.js';
import { compileSignal } from '../../src/tsl/signal-node.js';
import { tslTransforms } from '../../src/tsl/transforms.js';

const layout = {
  name: 'shade', type: 'vec4', inputs: [
    { name: 'st', type: 'vec2' },
    { name: 'time', type: 'float' },
    { name: 'resolution', type: 'vec2' },
    { name: 'historyMix', type: 'float' },
  ],
};

const slot = { id: 'output' };
const mix = { binding: 'historyMix' };
const { generators: { osc, src, prev } } = createSignalFactory(transformDefinitions, {
  textureReference: value => value === slot ? slot.id : null,
});

describe.each([
  { language: 'glsl', entry: 'vec4 shade(', dependency: 'vec4 previous',
    helper: () => glslFn('vec4 previous(vec2 st) { return vec4(st, 0.0, 1.0); }') },
  { language: 'wgsl', entry: 'fn shade(', dependency: 'fn previous',
    helper: () => wgslFn('fn previous(st: vec2<f32>) -> vec4<f32> { return vec4<f32>(st, 0.0, 1.0); }') },
])('$language signal function export', ({ language, entry, dependency, helper }) => {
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

  it('uses the explicit previous-frame reference for the built-in prev operation', () => {
    const previous = helper();
    const sampleReference = vi.fn(() => st => previous(st));
    const source = emitSignalFunction(prev().toGraph(), { language, layout,
      bindings: ({ st, time, resolution }) => ({
        coordinates: st, frame: { time, resolution }, sampleReference, previousOutput: 0,
      }),
    });
    expect(source).toContain('previous( fract( st ) )');
    expect(sampleReference).toHaveBeenCalledWith(0);
  });
});

it('rejects graphs that need browser-side updates or an unbound texture', () => {
  const options = { language: 'glsl', layout,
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

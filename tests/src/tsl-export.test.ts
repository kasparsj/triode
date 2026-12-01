import { describe, expect, it, vi } from 'vitest';
import {
  attribute, color, depth, float, Fn, getCurrentStack, globalId, glsl, glslFn, int, invocationLocalIndex,
  invocationSubgroupIndex, localId, numWorkgroups, outputStruct, pointUV, screenCoordinate, struct, subgroupIndex,
  storageBarrier, textureBarrier, uint, uniform, vec2, vec4, wgsl, wgslFn, workgroupArray, workgroupBarrier, workgroupId,
} from 'three/tsl';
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

  it('declares a custom struct before the helper that uses it', () => {
    const graph: SignalGraph = { version: 1, swizzle: null, operations: [{ name: 'sample', type: 'src', inputs: [] }] };
    const Sample = struct({ value: 'float' }, 'Sample');
    const readSample = Fn(({ st }) => Sample({ value: st.x }).get('value')).setLayout({
      name: 'readSample', type: 'float', inputs: [{ name: 'st', type: 'vec2' }],
    });
    const registry = new Map<string, SignalFunctionTransform>([
      ['sample', { node: st => vec4(readSample(st), st.y, 0, 1) }],
    ]);
    const source = emitSignalFunction(graph, { language, layout, registry, bindings: frameBindings });
    expect(source).toMatch(/^struct Sample \{/);
    expect(source.match(/struct Sample \{/g)).toHaveLength(1);
    expect(source).toMatch(language === 'glsl' ? /float readSample\s*\(/ : /fn readSample\s*\(/);
    expect(source).not.toMatch(/\bfragColor\b|@location\s*\(|layout\s*\(/);
  });

  it('lowers color members, orders nested structs, and emits identical declarations once', () => {
    const graph: SignalGraph = { version: 1, swizzle: null, operations: [{ name: 'sample', type: 'src', inputs: [] }] };
    const Sample = struct({ rgb: 'color' }, 'Sample');
    const SameSample = struct({ rgb: 'color' }, 'Sample');
    const Frame = struct({ payload: 'Sample' }, 'Frame');
    const registry = new Map<string, SignalFunctionTransform>([
      ['sample', { node: () => vec4(
        Frame({ payload: Sample({ rgb: color(0.25, 0.5, 0) }) }).get('payload').get('rgb')
          .add(SameSample({ rgb: color(0, 0, 0) }).get('rgb')), 1) }],
    ]);
    const source = emitSignalFunction(graph, { language, layout, registry, bindings: frameBindings });
    expect(source.match(/struct Sample \{/g)).toHaveLength(1);
    expect(source).toMatch(/^struct Sample \{[\s\S]+struct Frame \{/);
    expect(source).toContain(language === 'glsl' ? 'vec3 rgb;' : 'rgb : vec3<f32>');
  });

  it('initializes omitted matrix members with valid zero constructors', () => {
    const graph: SignalGraph = { version: 1, swizzle: null, operations: [{ name: 'sample', type: 'src', inputs: [] }] };
    const Sample = struct({ small: 'mat2', medium: 'mat3', large: 'mat4', value: 'float' }, 'Sample');
    const registry = new Map<string, SignalFunctionTransform>([
      ['sample', { node: st => vec4(Sample({ value: st.x }).get('value'), st.y, 0, 1) }],
    ]);
    const source = emitSignalFunction(graph, { language, layout, registry, bindings: frameBindings });
    for (const size of [2, 3, 4]) {
      expect(source).toContain(language === 'glsl' ? `mat${size}(0.0)` : `mat${size}x${size}<f32>()`);
    }
  });

  it('rejects struct names that Three remaps to backend type names', () => {
    const graph: SignalGraph = { version: 1, swizzle: null, operations: [{ name: 'sample', type: 'src', inputs: [] }] };
    for (const name of language === 'glsl' ? ['color'] : ['color', 'constructor', 'toString']) {
      const Sample = struct({ value: 'float' }, name);
      const registry = new Map<string, SignalFunctionTransform>([
        ['sample', { node: st => vec4(Sample(st.x).get('value'), st.y, 0, 1) }],
      ]);
      expect(() => emitSignalFunction(graph, { language, layout, registry, bindings: frameBindings }))
        .toThrow(`Signal struct ${name} conflicts with a backend type name`);
    }
    const Sample = struct({ value: 'float' }, 'color');
    const read = language === 'glsl'
      ? glslFn('float readValue(color sampleValue) { return sampleValue.value; }', [glsl('struct color { float value; };')])
      : wgslFn('fn readValue(sampleValue: color) -> f32 { return sampleValue.value; }', [wgsl('struct color { value: f32, };')]);
    const registry = new Map<string, SignalFunctionTransform>([
      ['sample', { node: st => vec4(read(Sample(st.x)), st.y, 0, 1) }],
    ]);
    expect(() => emitSignalFunction(graph, { language, layout, registry, bindings: frameBindings }))
      .toThrow('Signal struct color conflicts with a backend type name');
  });

  it('rejects conflicting declarations for the same struct name', () => {
    const graph: SignalGraph = { version: 1, swizzle: null, operations: [{ name: 'sample', type: 'src', inputs: [] }] };
    const First = struct({ red: 'float' }, 'Sample');
    const Second = struct({ green: 'float' }, 'Sample');
    const registry = new Map<string, SignalFunctionTransform>([
      ['sample', { node: () => vec4(First(float(1)).get('red'), Second(float(1)).get('green'), 0, 1) }],
    ]);
    expect(() => emitSignalFunction(graph, { language, layout, registry, bindings: frameBindings }))
      .toThrow('conflicting declarations for struct Sample');
  });

  it('preserves a native include that already declares the same TSL struct', () => {
    const graph: SignalGraph = { version: 1, swizzle: null, operations: [{ name: 'sample', type: 'src', inputs: [] }] };
    const Sample = struct({ rgb: 'color' }, 'Sample');
    const native = language === 'glsl'
      ? glslFn('vec3 getRgb(Sample inputValue) { return inputValue.rgb; }', [
        glsl('struct Sample { highp vec3 rgb; };\nfloat nativeScale() { return 1.0; }'),
      ])
      : wgslFn('fn getRgb(inputValue: Sample) -> vec3f { return inputValue.rgb; }', [
        wgsl('struct Sample { rgb: vec3f, };\nfn nativeScale() -> f32 { return 1.0; }'),
      ]);
    const registry = new Map<string, SignalFunctionTransform>([
      ['sample', { node: () => vec4(native(Sample(color(0.25, 0.5, 0))), 1) }],
    ]);
    const source = emitSignalFunction(graph, { language, layout, registry, bindings: frameBindings });
    expect(source.match(/struct Sample \{/g)).toHaveLength(1);
    expect(source).toMatch(/^struct Sample \{[\s\S]+nativeScale[\s\S]+getRgb/);
  });

  it('handles a registered struct declared by a later sibling helper according to shader language', () => {
    const graph: SignalGraph = { version: 1, swizzle: null, operations: [{ name: 'sample', type: 'src', inputs: [] }] };
    const Sample = struct({ value: 'float' }, 'Sample');
    const read = Fn(({ st }) => Sample(st.x).get('value')).setLayout({
      name: 'readSample', type: 'float', inputs: [{ name: 'st', type: 'vec2' }],
    });
    const native = language === 'glsl'
      ? glslFn('float nativeSample(Sample data) { return data.value; }', [glsl('struct Sample { float value; };')])
      : wgslFn('fn nativeSample(data: Sample) -> f32 { return data.value; }', [wgsl('struct Sample { value: f32, };')]);
    const emit = (nativeFirst: boolean) => {
      const registry = new Map<string, SignalFunctionTransform>([
        ['sample', { node: st => nativeFirst
          ? vec4(native(Sample(st.x)), read(st.yx), 0, 1)
          : vec4(read(st), native(Sample(st.y)), 0, 1) }],
      ]);
      return emitSignalFunction(graph, { language, layout, registry, bindings: frameBindings });
    };
    expect(emit(true)).toMatch(/struct Sample \{[\s\S]+readSample\s*\(/);
    if (language === 'glsl') {
      expect(() => emit(false)).toThrow('Signal function uses GLSL struct Sample before its native declaration');
    } else {
      expect(emit(false)).toMatch(/readSample\s*\([\s\S]+struct Sample \{/);
    }
  });

  it('rejects conflicting TSL definitions even when a native helper owns the declaration', () => {
    const graph: SignalGraph = { version: 1, swizzle: null, operations: [{ name: 'sample', type: 'src', inputs: [] }] };
    const Sample = struct({ value: 'float' }, 'Sample');
    const Conflict = struct({ other: 'float' }, 'Sample');
    const native = language === 'glsl'
      ? glslFn('float getNative(Sample inputValue) { return inputValue.value; }', [glsl('struct Sample { float value; };')])
      : wgslFn('fn getNative(inputValue: Sample) -> f32 { return inputValue.value; }', [wgsl('struct Sample { value: f32, };')]);
    const registry = new Map<string, SignalFunctionTransform>([
      ['sample', { node: st => vec4(native(Sample(st.x)), native(Conflict(st.y)), 0, 1) }],
    ]);
    expect(() => emitSignalFunction(graph, { language, layout, registry, bindings: frameBindings }))
      .toThrow('conflicting declarations for struct Sample');
  });

  it('rejects an empty struct passed to a named helper', () => {
    const graph: SignalGraph = { version: 1, swizzle: null, operations: [{ name: 'sample', type: 'src', inputs: [] }] };
    const Empty = struct({}, 'Empty');
    const consume = Fn(() => vec4(1)).setLayout({
      name: 'consume', type: 'vec4', inputs: [{ name: 'inputValue', type: 'Empty' }],
    });
    const registry = new Map<string, SignalFunctionTransform>([['sample', { node: () => consume(Empty()) }]]);
    expect(() => emitSignalFunction(graph, { language, layout, registry, bindings: frameBindings }))
      .toThrow('Signal struct Empty requires at least one member');
  });

  it('rejects atomic struct members in headless functions', () => {
    const graph: SignalGraph = { version: 1, swizzle: null, operations: [{ name: 'sample', type: 'src', inputs: [] }] };
    const Atomic = struct({ count: { type: 'uint', atomic: true } }, 'Atomic');
    const registry = new Map<string, SignalFunctionTransform>([
      ['sample', { node: () => vec4(Atomic(uint(1)).get('count').toFloat(), 0, 0, 1) }],
    ]);
    expect(() => emitSignalFunction(graph, { language, layout, registry, bindings: frameBindings }))
      .toThrow('Signal struct Atomic cannot contain atomic members');
  });

  it('rejects fragment output structs so the host controls outputs', () => {
    const graph: SignalGraph = { version: 1, swizzle: null, operations: [{ name: 'outputs', type: 'src', inputs: [] }] };
    const registry = new Map<string, SignalFunctionTransform>([
      ['outputs', { node: () => outputStruct(vec4(1), vec4(0)) }],
    ]);
    expect(() => emitSignalFunction(graph, { language, layout, registry, bindings: frameBindings }))
      .toThrow('through host bindings');
  });

  it('keeps a named helper reusable after rejecting a fragment output struct', () => {
    const graph: SignalGraph = { version: 1, swizzle: null, operations: [{ name: 'sample', type: 'src', inputs: [] }] };
    let writeOutputs = true;
    const hostHelper = Fn(({ st }) => (writeOutputs ? outputStruct(vec4(st, 0, 1), vec4(0)) : vec4(st, 0, 1)))
      .setLayout({ name: 'hostHelper', type: 'vec4', inputs: [{ name: 'st', type: 'vec2' }] });
    const registry = new Map<string, SignalFunctionTransform>([['sample', { node: st => hostHelper(st) }]]);
    const options = { language, layout, registry, bindings: frameBindings };
    expect(() => emitSignalFunction(graph, options)).toThrow('through host bindings');
    writeOutputs = false;
    expect(emitSignalFunction(graph, options)).toMatch(/\bhostHelper\s*\(/);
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

  it.each(['attribute rejection', 'callback error'])('restores nested named layouts after %s', reason => {
    const graph: SignalGraph = { version: 1, swizzle: null, operations: [{ name: 'sample', type: 'src', inputs: [] }] };
    let failing = true;
    const originalError = new Error('test callback error');
    const innerLayout = { name: 'inner', type: 'float', inputs: [{ name: 'st', type: 'vec2' }] };
    const outerLayout = { name: 'outer', type: 'vec4', inputs: [{ name: 'st', type: 'vec2' }] };
    const inner = Fn(({ st }) => {
      if (!failing) return st.x;
      if (reason === 'callback error') throw originalError;
      return attribute('weight', 'float');
    }).setLayout(innerLayout);
    const outer = Fn(({ st }) => vec4(inner(st), st.y, 0, 1)).setLayout(outerLayout);
    const registry = new Map<string, SignalFunctionTransform>([['sample', { node: st => outer(st) }]]);
    const emit = () => emitSignalFunction(graph, { language, layout, registry, bindings: frameBindings });
    const incoming = getCurrentStack();
    expect(emit).toThrow(reason === 'callback error' ? originalError : 'through host bindings');
    expect(getCurrentStack()).toBe(incoming);
    expect(inner.shaderNode.layout).toBe(innerLayout);
    expect(outer.shaderNode.layout).toBe(outerLayout);
    failing = false;
    const source = emit();
    expect(source).toMatch(language === 'glsl' ? /float inner\s*\( vec2 st \)/ : /fn inner\s*\( st : vec2<f32> \) -> f32/);
    expect(source).toMatch(language === 'glsl' ? /vec4 outer\s*\( vec2 st \)/ : /fn outer\s*\( st : vec2<f32> \) -> vec4<f32>/);
  });

  it.each([
    ['uniform', () => uniform(1)],
    ['screen coordinate', () => screenCoordinate.x],
    ['geometry attribute', () => attribute('weight', 'float')],
    ['point UV node used inside an expression', () => pointUV.mul(0.5).x],
    ['renderer depth value', () => depth],
    ['compute workgroup ID', () => workgroupId.x.toFloat()],
    ['compute global invocation ID', () => globalId.y.toFloat()],
    ['compute local invocation ID', () => localId.z.toFloat()],
    ['compute workgroup count', () => numWorkgroups.x.toFloat()],
    ['compute invocation index', () => invocationLocalIndex.toFloat()],
    ['compute subgroup invocation index', () => invocationSubgroupIndex.toFloat()],
    ['compute subgroup index', () => subgroupIndex.toFloat()],
    ['compute workgroup array element', () => workgroupArray('float', 4).element(uint(0))],
  ])('rejects an unbound %s', (_name, node) => {
    expect(() => emitSignalFunction(osc(13).toGraph(), { language, layout, bindings: parameters => ({
      ...frameBindings(parameters), resolveConstant: value => value === 13 ? node() : undefined,
    }) })).toThrow('through host bindings');
  });

  it('rejects pointUV as host coordinates', () => {
    expect(() => emitSignalFunction(osc().toGraph(), { language, layout,
      bindings: p => ({ ...frameBindings(p), coordinates: pointUV }),
    })).toThrow('through host bindings');
  });

  it('rejects a transform that writes fragment depth', () => {
    const graph: SignalGraph = { version: 1, swizzle: null, operations: [{ name: 'sample', type: 'src', inputs: [] }] };
    const shade = Fn(({ st }) => {
      depth.assign(st.x).toStack();
      return vec4(st, 0, 1);
    }).setLayout({ name: 'writeDepth', type: 'vec4', inputs: [{ name: 'st', type: 'vec2' }] });
    const registry = new Map<string, SignalFunctionTransform>([['sample', { node: st => shade(st) }]]);
    expect(() => emitSignalFunction(graph, { language, layout, registry, bindings: frameBindings }))
      .toThrow('through host bindings');
  });

  it.each([
    ['workgroup', workgroupBarrier], ['storage', storageBarrier], ['texture', textureBarrier],
  ])('rejects a %s barrier inside a fragment helper', (_name, barrier) => {
    const graph: SignalGraph = { version: 1, swizzle: null, operations: [{ name: 'sample', type: 'src', inputs: [] }] };
    const shade = Fn(({ st }) => {
      barrier();
      return vec4(st, 0, 1);
    }).setLayout({ name: 'barrierShade', type: 'vec4', inputs: [{ name: 'st', type: 'vec2' }] });
    const registry = new Map<string, SignalFunctionTransform>([['sample', { node: st => shade(st) }]]);
    expect(() => emitSignalFunction(graph, { language, layout, registry, bindings: frameBindings }))
      .toThrow('through host bindings');
  });
});

it('preserves preceding GLSL that does not use a registered native struct as a type', () => {
  const graph: SignalGraph = { version: 1, swizzle: null, operations: [{ name: 'sample', type: 'src', inputs: [] }] };
  const Sample = struct({ value: 'float' }, 'Sample');
  const prelude = `#if (0)
float disabled(Sample data) { return data.value; }
#endif
#define Sample(x) (x)
float macroValue(float x) { return Sample(x); }
#undef Sample
float localValue(float x) { struct Sample { float x; }; Sample data = Sample(x); return data.x; }`;
  const early = glslFn('float earlyValue(vec2 st) { return macroValue(localValue(st.x)); }', [glsl(prelude)]);
  const native = glslFn('float nativeValue(Sample data) { return data.value; }', [glsl('struct Sample { float value; };')]);
  const registry = new Map<string, SignalFunctionTransform>([
    ['sample', { node: st => vec4(early(st), native(Sample(st.y)), 0, 1) }],
  ]);
  const source = emitSignalFunction(graph, { language: 'glsl', layout, registry, bindings: frameBindings });
  expect(source).toContain(prelude);
  expect(source.indexOf(prelude)).toBeLessThan(source.indexOf('struct Sample'));
});

const nativeType = 'struct Sample { float value; };';
function emitNativeDeclaration(prelude: string) {
  const graph: SignalGraph = { version: 1, swizzle: null, operations: [{ name: 'sample', type: 'src', inputs: [] }] };
  const Sample = struct({ value: 'float' }, 'Sample');
  const native = glslFn('float nativeValue(Sample data) { return data.value; }', [glsl(prelude)]);
  const registry = new Map<string, SignalFunctionTransform>([
    ['sample', { node: st => vec4(native(Sample(st.x)), st.y, 0, 1) }],
  ]);
  return emitSignalFunction(graph, { language: 'glsl', layout, registry, bindings: frameBindings });
}

it.each([
  ['prototype', 'float nativeValue(Sample);'],
  ['prototype returning an array', 'float[2] early(Sample);'],
  ['prototype returning an array with a qualified array parameter', 'highp float[2] early(in Sample[2]);'],
  ['prototype shared across conditional arms', '#if defined(USE_F)\nfloat first(\n#else\nfloat second(\n#endif\nSample);'],
  ['array prototype shared across conditional arms', '#if FLAG\nfloat[2] first(\n#else\nfloat[3] second(\n#endif\nSample);'],
  ['struct member', 'struct Frame { Sample data; };'],
  ['interface block member', 'uniform Frame { Sample data; } frame;'],
  ['struct member across a conditional suffix', 'struct Frame { Sample\n#if FLAG\n[2]\n#endif\ndata; };'],
  ['struct member in one conditional arm', 'struct Frame {\n#if FLAG\nSample data;\n#else\nfloat Sample;\n#endif\n};'],
])('checks order of a GLSL %s that uses a native struct', (_name, usage) => {
  expect(emitNativeDeclaration(`${nativeType}\n${usage}`)).toContain(`${nativeType}\n${usage}`);
  expect(() => emitNativeDeclaration(`${usage}\n${nativeType}`))
    .toThrow('Signal function uses GLSL struct Sample before its native declaration');
});

it.each([
  ['direct', 'float early(Sample data);'],
  ['aliased', 'float early(ALIAS data);'],
  ['unnamed', 'float early(Sample);'],
  ['array return', 'float[2] early(Sample);'],
])('checks a %s GLSL prototype under a same-name function-like macro', (_name, usage) => {
  const macro = (body: string) => `#define Sample(x) (x)\n#define ALIAS Sample\n${body}\n#undef Sample\n#undef ALIAS`;
  expect(emitNativeDeclaration(`${nativeType}\n${macro(usage)}`)).toContain(usage);
  expect(emitNativeDeclaration(macro(`${nativeType}\n${usage}`))).toContain(usage);
  expect(() => emitNativeDeclaration(`${macro(usage)}\n${nativeType}`))
    .toThrow('Signal function uses GLSL struct Sample before its native declaration');
});

it.each([
  ['two arms', `struct Frame { float
#if FLAG
Sample
#else
other
#endif
; };`],
  ['elif', `struct Frame { float
#if 0
unused
#elif FLAG
Sample
#else
other
#endif
; };`],
  ['implicit fallthrough', `struct Frame { float Sample
#if FLAG
[2]
#endif
; };`],
  ['nested arms', `struct Frame { float Sample
#if FLAG
#if SECOND_FLAG
[2]
#endif
#else
[3]
#endif
; };`],
])('preserves GLSL conditional field names with %s', (_name, usage) => {
  for (const flag of [0, 1]) {
    const prelude = `#define FLAG ${flag}\n${usage}\n${nativeType}`;
    expect(emitNativeDeclaration(prelude)).toContain(prelude);
  }
});

it.each([
  ['function-like invocation with whitespace', '#define Sample(x) (x)\nconst float nativeScalar = Sample (0.25);'],
  ['function-like invocation with a spliced definition', '#define Sample\\\n(x) (x)\nconst float nativeScalar = Sample(0.25);'],
  ['function-like invocation via alias', '#define Sample(x) (x)\n#define ALIAS Sample\nconst float nativeScalar = ALIAS(0.25);'],
  ['object-like macro with a parenthesized replacement', '#define Sample (0.25)\nconst float nativeScalar = Sample;'],
])('preserves a %s ahead of a GLSL native struct', (_name, macros) => {
  const prelude = `${macros}\n#undef Sample\n${nativeType}`;
  expect(emitNativeDeclaration(prelude)).toContain(prelude);
});

it('keeps a GLSL macro definition local to its conditional arm', () => {
  const usage = `#if FLAG
#define Sample (0.25)
const float nativeScalar = Sample;
#else
float early(Sample data);
#endif
#undef Sample`;
  expect(emitNativeDeclaration(`${nativeType}\n${usage}`)).toContain(usage);
  expect(() => emitNativeDeclaration(`${usage}\n${nativeType}`))
    .toThrow('Signal function uses GLSL struct Sample before its native declaration');
});

it.each([
  ['shared unnamed parameter after a qualifier', '#if FLAG\nin\n#else\nfloat\n#endif', 1],
  ['shared unnamed parameter before a qualifier', '#if FLAG\nfloat\n#else\nin\n#endif', 0],
])('checks each reachable GLSL predecessor for a %s', (_name, prefix, typeFlag) => {
  const usage = `float[2] early(\n${prefix}\nSample);`;
  const forward = `${usage}\n${nativeType}`;
  expect(emitNativeDeclaration(`${nativeType}\n${usage}`)).toContain(usage);
  expect(emitNativeDeclaration(`#define FLAG ${1 - typeFlag}\n${forward}`)).toContain(usage);
  for (const definitions of ['', `#define FLAG ${typeFlag}\n`]) {
    expect(() => emitNativeDeclaration(definitions + forward))
      .toThrow('Signal function uses GLSL struct Sample before its native declaration');
  }
});

it.each([
  ['conditionally defined object macro', '#if FLAG\n#define Sample float\n#endif\nfloat early(Sample data);\n#undef Sample', 0],
  ['different aliases across arms', '#if FLAG\n#define T Sample\n#else\n#define T float\n#endif\nfloat early(T data);', 1],
])('checks each reachable GLSL type for a %s', (_name, usage, typeFlag) => {
  const forward = `${usage}\n${nativeType}`;
  expect(emitNativeDeclaration(`${nativeType}\n${usage}`)).toContain(usage);
  expect(emitNativeDeclaration(`#define FLAG ${1 - typeFlag}\n${forward}`)).toContain(usage);
  for (const definitions of ['', `#define FLAG ${typeFlag}\n`]) {
    expect(() => emitNativeDeclaration(definitions + forward))
      .toThrow('Signal function uses GLSL struct Sample before its native declaration');
  }
});

it('recognizes a simple qualifier macro on a GLSL array-return prototype', () => {
  const usage = '#define QUAL in\nfloat[2] early(QUAL Sample);';
  expect(emitNativeDeclaration(`${nativeType}\n${usage}`)).toContain(usage);
  expect(() => emitNativeDeclaration(`${usage}\n${nativeType}`))
    .toThrow('Signal function uses GLSL struct Sample before its native declaration');
});

it.each(['0', '1', '(0)', '(1)'])('preserves a GLSL field split across matching local guards with FLAG=%s', flag => {
  const source = `#define FLAG ${flag}
#define ACTIVE FLAG
struct Frame {
#if FLAG
float Sample
#else
float
#endif
#if ACTIVE
;
#else
other;
#endif
};
${nativeType}`;
  expect(emitNativeDeclaration(source)).toContain(source);
});

it('keeps aliases from the same GLSL arm together when the host sets the guard', () => {
  const usage = `#if FLAG
#define TYPE TARGET
#define TARGET float
#else
#define TYPE float
#define TARGET Sample
#endif
float early(TYPE data);`;
  expect(emitNativeDeclaration(`${usage}\n${nativeType}`)).toContain(usage);
  const realForward = usage.replace('TARGET float', 'TARGET Sample');
  expect(() => emitNativeDeclaration(`${realForward}\n${nativeType}`))
    .toThrow('Signal function uses GLSL struct Sample before its native declaration');
});

it('preserves a GLSL prototype reached by converging alias chains', () => {
  const steps = Array.from({ length: 19 }, (_, step) => `#ifdef GUARD${step}
#define STEP${step} PATH_A${step}
#define PATH_A${step} STEP${step + 1}
#else
#define STEP${step} PATH_B${step}
#define PATH_B${step} STEP${step + 1}
#endif`);
  const prelude = [...steps, '#define STEP19 float', 'float early(STEP0 data);', nativeType].join('\n');
  expect(emitNativeDeclaration(prelude)).toContain(prelude);
});

it('preserves a GLSL prototype reached by alternating alias chains', () => {
  const steps = Array.from({ length: 19 }, (_, step) => `#ifdef GUARD${step}
#define ALIAS_A${step} ALIAS_A${step + 1}
#define ALIAS_B${step} ALIAS_B${step + 1}
#else
#define ALIAS_A${step} ALIAS_B${step + 1}
#define ALIAS_B${step} ALIAS_A${step + 1}
#endif`);
  const prelude = [...steps, '#define ALIAS_A19 float', '#define ALIAS_B19 vec2', 'float early(ALIAS_A0 data);', nativeType].join('\n');
  expect(emitNativeDeclaration(prelude)).toContain(prelude);
  expect(() => emitNativeDeclaration(prelude.replace('ALIAS_B19 vec2', 'ALIAS_B19 Sample')))
    .toThrow('Signal function uses GLSL struct Sample before its native declaration');
});

it('allows a native function macro after the generated GLSL struct insertion point', () => {
  const graph: SignalGraph = { version: 1, swizzle: null, operations: [{ name: 'sample', type: 'src', inputs: [] }] };
  const Sample = struct({ value: 'float' }, 'Sample');
  const prelude = `float beforeMacro() { return 0.0; }
#define Sample(x) (x)
float nativeSample(float x) { return Sample(x) + beforeMacro(); }
#undef Sample`;
  const read = glslFn('float readValue(vec2 st) { return nativeSample(st.x); }', [glsl(prelude)]);
  const registry = new Map<string, SignalFunctionTransform>([
    ['sample', { node: st => vec4(Sample(read(st)).get('value'), st.y, 0, 1) }],
  ]);
  const source = emitSignalFunction(graph, { language: 'glsl', layout, registry, bindings: frameBindings });
  expect(source).toContain(prelude);
  expect(source.indexOf('struct Sample')).toBeLessThan(source.indexOf(prelude));
});

it.each([
  ['explicitly undefined before a conditional lifetime', `#undef Sample
float beforeMacro() { return 0.0; }
#if FLAG
#define Sample(x) (x)
const float scalar = Sample(0.25);
#endif
#undef Sample`],
  ['invoked before the precision prologue', `#define Sample(x) (x)
const highp float scalar = Sample(0.25);
#undef Sample
precision highp float;`],
])('allows a native GLSL function macro %s', (_name, prelude) => {
  const graph: SignalGraph = { version: 1, swizzle: null, operations: [{ name: 'sample', type: 'src', inputs: [] }] };
  const Sample = struct({ value: 'float' }, 'Sample');
  const read = glslFn('float readValue(vec2 st) { return st.x; }', [glsl(prelude)]);
  const registry = new Map<string, SignalFunctionTransform>([
    ['sample', { node: st => vec4(Sample(read(st)).get('value'), st.y, 0, 1) }],
  ]);
  const source = emitSignalFunction(graph, { language: 'glsl', layout, registry, bindings: frameBindings });
  expect(source).toContain('Sample( readValue( st ) )');
  if (prelude.endsWith('precision highp float;')) expect(source).toMatch(/precision highp float;\s+struct Sample/);
});

it('ignores a known inactive use before the GLSL precision prologue', () => {
  const graph: SignalGraph = { version: 1, swizzle: null, operations: [{ name: 'sample', type: 'src', inputs: [] }] };
  const Sample = struct({ value: 'float' }, 'Sample');
  const emit = (flag: number) => {
    const prelude = `#define FLAG (${flag})\n#if FLAG\nfloat unused(Sample data);\n#endif\nprecision highp float;`;
    const read = glslFn('float readValue(vec2 st) { return st.x; }', [glsl(prelude)]);
    const registry = new Map<string, SignalFunctionTransform>([
      ['sample', { node: st => vec4(Sample(read(st)).get('value'), st.y, 0, 1) }],
    ]);
    return emitSignalFunction(graph, { language: 'glsl', layout, registry, bindings: frameBindings });
  };
  expect(emit(0)).toMatch(/precision highp float;\s+struct Sample/);
  expect(() => emit(1)).toThrow('Signal function cannot declare struct Sample before its native use');
});

it.each([
  ['generated struct in the root', false, false],
  ['native struct in the root', true, false],
  ['generated struct in a helper', false, true],
  ['native struct in a helper', true, true],
])('guards the GLSL constructor for a %s', (_name, native, helper) => {
  const graph: SignalGraph = { version: 1, swizzle: null, operations: [{ name: 'sample', type: 'src', inputs: [] }] };
  const Sample = struct({ value: 'float' }, 'Sample');
  const useStruct = st => Sample(st.x).get('value');
  const read = helper ? Fn(({ st }) => useStruct(st)).setLayout({
    name: 'readSample', type: 'float', inputs: [{ name: 'st', type: 'vec2' }],
  }) : useStruct;
  const emit = (keepMacro: boolean) => {
    const prelude = ['#define Sample(x) (x)', native ? nativeType : '', keepMacro ? '' : '#undef Sample'];
    const nativeZero = glslFn('float nativeZero(vec2 st) { return 0.0; }', [glsl(prelude.join('\n'))]);
    const registry = new Map<string, SignalFunctionTransform>([
      ['sample', { node: st => vec4(nativeZero(st).add(read(st)), st.y, 0, 1) }],
    ]);
    return emitSignalFunction(graph, { language: 'glsl', layout, registry, bindings: frameBindings });
  };
  expect(emit(false)).toContain('Sample( st.x )');
  expect(() => emit(true)).toThrow('Signal function cannot call GLSL struct Sample through a function-like macro');
});

it('does not let a dead GLSL macro hide a real generated forward use', () => {
  const graph: SignalGraph = { version: 1, swizzle: null, operations: [{ name: 'sample', type: 'src', inputs: [] }] };
  const Sample = struct({ value: 'float' }, 'Sample');
  const prepare = glslFn('float prepare(vec2 st) { return 0.0; }', [glsl('#if 0\n#define Sample(x) (x)\n#endif')]);
  const first = Fn(({ st }) => Sample(st.x).get('value')).setLayout({
    name: 'first', type: 'float', inputs: [{ name: 'st', type: 'vec2' }],
  });
  const native = glslFn('float nativeValue(Sample data) { return data.value; }', [glsl('#undef Sample\nstruct Sample { float value; };')]);
  const registry = new Map<string, SignalFunctionTransform>([
    ['sample', { node: st => vec4(prepare(st).add(first(st)), native(Sample(st.y)), 0, 1) }],
  ]);
  expect(() => emitSignalFunction(graph, { language: 'glsl', layout, registry, bindings: frameBindings }))
    .toThrow('Signal function uses GLSL struct Sample before its native declaration');
});

it.each([false, true])('uses reachable GLSL scope when branches share an opening brace %s', sharedBrace => {
  const graph: SignalGraph = { version: 1, swizzle: null, operations: [{ name: 'sample', type: 'src', inputs: [] }] };
  const Sample = struct({ value: 'float' }, 'Sample');
  const declaration = 'struct Sample { float value; };';
  const arms = (guard: string, a: string, b: string) => `#if ${guard}
${a}${sharedBrace ? '' : ' {'}
#else
${b}${sharedBrace ? '' : ' {'}
#endif${sharedBrace ? '\n{' : ''}`;
  const emit = (prelude: string) => {
    const native = glslFn('float nativeValue(Sample data) { return data.value; }', [glsl(prelude)]);
    const registry = new Map<string, SignalFunctionTransform>([
      ['sample', { node: st => vec4(native(Sample(st.x)), st.y, 0, 1) }],
    ]);
    return emitSignalFunction(graph, { language: 'glsl', layout, registry, bindings: frameBindings });
  };
  const moduleMember = `${arms('1', 'struct Frame', 'float inactive()')}\nSample data;\n};`;
  expect(() => emit(`${moduleMember}\n${declaration}`))
    .toThrow('Signal function uses GLSL struct Sample before its native declaration');
  expect(emit(`${declaration}\n${moduleMember}`)).toContain(moduleMember);
  const localShadow = `${arms('1', 'float localValue()', 'struct Inactive')}
struct Sample { float x; };
Sample data = Sample(0.25);
return data.x;
}`;
  expect(emit(`${localShadow}\n${declaration}`)).toContain(localShadow);
  const mixed = moduleMember.replace('#if 1', '#if USE_STRUCT');
  expect(() => emit(`${mixed}\n${declaration}`))
    .toThrow('Signal function cannot determine native shader struct scope for Sample');
});

it.each([
  { name: 'direct', prelude: '' },
  { name: 'after conditional branches', prelude: `#if 1
float nativeScale() {
#else
float nativeScale() {
#endif
  return 1.0;
}
` },
])('preserves a $name grouped GLSL declaration', ({ prelude }) => {
  const graph: SignalGraph = { version: 1, swizzle: null, operations: [{ name: 'sample', type: 'src', inputs: [] }] };
  const Sample = struct({ x: 'float', y: 'float' }, 'Sample');
  const declaration = 'struct Sample { float x, y; };';
  const getNative = glslFn('vec2 getNative(Sample inputValue) { return vec2(inputValue.x, inputValue.y); }', [glsl(prelude + declaration)]);
  const registry = new Map<string, SignalFunctionTransform>([
    ['sample', { node: st => vec4(getNative(Sample(st.x, st.y)), 0, 1) }],
  ]);
  const source = emitSignalFunction(graph, { language: 'glsl', layout, registry, bindings: frameBindings });
  expect(source).toContain(prelude + declaration);
  expect(source.match(/struct Sample \{/g)).toHaveLength(1);
});

it('keeps WGSL module directives before generated struct declarations', () => {
  const graph: SignalGraph = { version: 1, swizzle: null, operations: [{ name: 'sample', type: 'src', inputs: [] }] };
  const Sample = struct({ value: 'float' }, 'Sample');
  const directive = 'diagnostic(off, derivative_uniformity);';
  const read = wgslFn('fn readValue(st: vec2f) -> f32 { return st.x; }', [wgsl(directive)]);
  const registry = new Map<string, SignalFunctionTransform>([
    ['sample', { node: st => vec4(Sample(read(st)).get('value'), st.y, 0, 1) }],
  ]);
  const source = emitSignalFunction(graph, { language: 'wgsl', layout, registry, bindings: frameBindings });
  expect(source).toMatch(/^\s*diagnostic\(off, derivative_uniformity\);\s+struct Sample \{[\s\S]+fn readValue/);
});

it.each([
  { name: 'Sāmple', declaration: 'struct Sāmple { value: f32, }' },
  { name: 'Sample', declaration: 'struct HostSample { value: f32, }\nalias Sample = HostSample;' },
  { name: 'Sample', declaration: '// comment\u2028struct\u200eSample { value: f32, }' },
])('preserves the host-defined WGSL type $name', ({ name, declaration }) => {
  const graph: SignalGraph = { version: 1, swizzle: null, operations: [{ name: 'sample', type: 'src', inputs: [] }] };
  const Sample = struct({ value: 'float' }, name);
  const read = wgslFn(`fn readValue(inputValue: ${name}) -> f32 { return inputValue.value; }`, [wgsl(declaration)]);
  const registry = new Map<string, SignalFunctionTransform>([
    ['sample', { node: st => vec4(read(Sample(st.x)), st.y, 0, 1) }],
  ]);
  const source = emitSignalFunction(graph, { language: 'wgsl', layout, registry, bindings: frameBindings });
  expect(source.trimStart().startsWith(declaration)).toBe(true);
  expect(source).toContain(declaration);
});

it('preserves zero-value construction when WGSL supplies the native struct', () => {
  const graph: SignalGraph = { version: 1, swizzle: null, operations: [{ name: 'sample', type: 'src', inputs: [] }] };
  const Zero = struct({}, 'Zero');
  const declaration = 'struct Zero { value: f32, }';
  const read = wgslFn('fn readValue(inputValue: Zero) -> f32 { return inputValue.value; }', [wgsl(declaration)]);
  const registry = new Map<string, SignalFunctionTransform>([
    ['sample', { node: st => vec4(read(Zero()), st.y, 0, 1) }],
  ]);
  const source = emitSignalFunction(graph, { language: 'wgsl', layout, registry, bindings: frameBindings });
  expect(source.trimStart().startsWith(declaration)).toBe(true);
  expect(source).toMatch(/\bZero\(\s*\)/);
});

it.each([
  '#define HOST_VALUE Sample\nstruct HOST_VALUE { float value; };',
  '#define HOST_VALUE Sam\\\nple\nstruct HOST_VALUE { float value; };',
  'str\\\nuct Sample { float value; };',
  '// continued comment \\\nstruct Sample { float value; };\nstruct Sample { float value; };',
  '#define HOST_VALUE /* a block\ncomment */ Sample\nstruct HOST_VALUE { float value; };',
  'struct Sample\n#if 1\n#endif\n{ float value; };',
])('preserves the GLSL declaration %s', declaration => {
  const graph: SignalGraph = { version: 1, swizzle: null, operations: [{ name: 'sample', type: 'src', inputs: [] }] };
  const Sample = struct({ value: 'float' }, 'Sample');
  const read = glslFn('float readValue(Sample inputValue) { return inputValue.value; }', [glsl(declaration)]);
  const registry = new Map<string, SignalFunctionTransform>([
    ['sample', { node: st => vec4(read(Sample(st.x)), st.y, 0, 1) }],
  ]);
  const source = emitSignalFunction(graph, { language: 'glsl', layout, registry, bindings: frameBindings });
  expect(source.trimStart().startsWith(declaration)).toBe(true);
  expect(source).not.toContain('struct Sample {\n\tfloat value;');
});

it.each([
  '#if 1\n#extension all : warn\n#endif\nprecision highp float;',
  '#if 0\nfloat disabled;\n#endif\n#extension all : warn\nprecision highp float;',
  '#if 1\n#extension all : warn\nprecision highp float;\nfloat nativeScale() { return 1.0; }\n#endif',
  '#if 0\nfloat disabled;\n#endif\nprecision highp float;',
  '#if 1\nprecision highp float;\nfloat nativeScale() { return 1.0; }\n#endif',
])('preserves the GLSL extension and precision prologue %s', prologue => {
  const graph: SignalGraph = { version: 1, swizzle: null, operations: [{ name: 'sample', type: 'src', inputs: [] }] };
  const Sample = struct({ value: 'float' }, 'Sample');
  const read = glslFn('float readValue(vec2 st) { return st.x; }', [glsl(prologue)]);
  const registry = new Map<string, SignalFunctionTransform>([
    ['sample', { node: st => vec4(Sample(read(st)).get('value'), st.y, 0, 1) }],
  ]);
  const source = emitSignalFunction(graph, { language: 'glsl', layout, registry, bindings: frameBindings });
  expect(source.trimStart().startsWith(prologue)).toBe(true);
  expect(source).toMatch(/precision highp float;[\s\S]*struct Sample \{[\s\S]+float readValue/);
});

it('rejects native GLSL use of a generated type before its insertion boundary', () => {
  const graph: SignalGraph = { version: 1, swizzle: null, operations: [{ name: 'sample', type: 'src', inputs: [] }] };
  const Sample = struct({ value: 'float' }, 'Sample');
  const prelude = glsl(`#define SAMPLE_TYPE Sample
#if 1
precision highp float;
float nativeValue(SAMPLE_TYPE inputValue) { return inputValue.value; }
#endif`);
  const read = glslFn('float readValue(Sample inputValue) { return nativeValue(inputValue); }', [prelude]);
  const registry = new Map<string, SignalFunctionTransform>([
    ['sample', { node: st => vec4(read(Sample(st.x)), st.y, 0, 1) }],
  ]);
  expect(() => emitSignalFunction(graph, { language: 'glsl', layout, registry, bindings: frameBindings }))
    .toThrow('Signal function cannot declare struct Sample before its native use');
});

it('rejects a change to a GLSL macro that shadows a generated struct', () => {
  const graph: SignalGraph = { version: 1, swizzle: null, operations: [{ name: 'sample', type: 'src', inputs: [] }] };
  const Sample = struct({ value: 'float' }, 'Sample');
  const prelude = glsl(`precision highp float;
#define Sample Different
float nativeScale() { return 1.0; }
#undef Sample`);
  const read = glslFn('float readValue(vec2 st) { return st.x * nativeScale(); }', [prelude]);
  const registry = new Map<string, SignalFunctionTransform>([
    ['sample', { node: st => vec4(Sample(read(st)).get('value'), st.y, 0, 1) }],
  ]);
  expect(() => emitSignalFunction(graph, { language: 'glsl', layout, registry, bindings: frameBindings }))
    .toThrow('Signal function cannot declare structs across a change to GLSL macro Sample');
});

it('allows stable GLSL member aliases and rejects changes through an alias chain', () => {
  const graph: SignalGraph = { version: 1, swizzle: null, operations: [{ name: 'sample', type: 'src', inputs: [] }] };
  const Sample = struct({ value: 'float' }, 'Sample');
  const emitWithUndef = (name: string) => {
    const prelude = glsl(`precision highp float;
#define value FIELD_ALIAS
#define FIELD_ALIAS fieldName
float nativeScale() { return 1.0; }
#undef ${name}`);
    const read = glslFn('float readValue(vec2 st) { return st.x * nativeScale(); }', [prelude]);
    const registry = new Map<string, SignalFunctionTransform>([
      ['sample', { node: st => vec4(Sample(read(st)).get('value'), st.y, 0, 1) }],
    ]);
    return emitSignalFunction(graph, { language: 'glsl', layout, registry, bindings: frameBindings });
  };
  expect(emitWithUndef('UNRELATED')).toMatch(/struct Sample \{[\s\S]*float value;/);
  expect(() => emitWithUndef('FIELD_ALIAS'))
    .toThrow('Signal function cannot declare structs across a change to GLSL macro FIELD_ALIAS');
});

it('rejects a struct member declared only in a native GLSL helper', () => {
  const graph: SignalGraph = { version: 1, swizzle: null, operations: [{ name: 'sample', type: 'src', inputs: [] }] };
  const declaration = glsl('struct NativeSample { float value; };');
  const nativeSample = glslFn('NativeSample nativeSample(vec2 st) { return NativeSample(st.x); }', [declaration]);
  const Mixed = struct({ inner: 'NativeSample', value: 'float' }, 'Mixed');
  const registry = new Map<string, SignalFunctionTransform>([
    ['sample', { node: st => vec4(Mixed({ inner: nativeSample(st), value: st.x }).get('value'), st.y, 0, 1) }],
  ]);
  expect(() => emitSignalFunction(graph, { language: 'glsl', layout, registry, bindings: frameBindings }))
    .toThrow('Signal struct Mixed requires a declared TSL member type: NativeSample');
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

import { describe, expect, it, vi } from 'vitest';
import {
  attribute, depth, expression, float, Fn, getCurrentStack, glsl, glslFn, mod, outputStruct, parameter, pointUV, property, select,
  quadSwapX, struct, subgroupAdd, uniform, vec2, vec4, wgsl, wgslFn, workgroupBarrier, workgroupId,
} from 'three/tsl';
import { ConstNode, ConvertNode, FunctionNode, MathNode, OperatorNode, SplitNode } from 'three/webgpu';
import type { SignalGraph } from 'triode/graph';
import { emitSignalFunction, type SignalFunctionLayout, type SignalFunctionTransform } from 'triode/tsl';
import { createSignalFactory, transformDefinitions } from '../../src/graph/index.js';
import { tslTransforms } from '../../src/tsl/transforms.js';
import { simplex } from '../../src/tsl/pattern-noise.js';

const layout = {
  name: 'shade', type: 'vec4', inputs: [
    { name: 'st', type: 'vec2' },
    { name: 'time', type: 'float' },
    { name: 'resolution', type: 'vec2' },
    { name: 'historyMix', type: 'float' },
  ],
} as const satisfies SignalFunctionLayout;
type TslParameters = Readonly<Record<typeof layout.inputs[number]['name'], ReturnType<typeof vec2>>>;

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

  it('does not request history for an oscillator with an unused previousOutput', () => {
    const sampleReference = vi.fn(() => {
      throw new Error('Unexpected history lookup');
    });
    const source = emitSignalFunction(historyOsc().toGraph(), { language, layout,
      bindings: parameters => ({ ...frameBindings(parameters), sampleReference, previousOutput: 0 }),
    });

    expect(source).toContain(entry);
    expect(sampleReference).not.toHaveBeenCalled();
  });

  it('rejects a hand-authored signal operand in a sampler input', () => {
    const graph = src(slot).toGraph();
    graph.operations[0].inputs[0].value = { kind: 'signal', graph: osc().toGraph() };
    const source = () => emitSignalFunction(graph, { language, layout, bindings: frameBindings });

    expect(source).toThrow('Input "tex" requires a texture reference');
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

  it('looks up history once for prev calls inside branches', () => {
    const previous = helper();
    const sampleReference = vi.fn(() => st => previous(st));
    const source = emitSignalFunction(historyOsc().blend(prev()).blend(prev()).toGraph(), { language, layout,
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

  it('accepts the VOSC stock map with only src overridden', () => {
    const registry = new Map<string, SignalFunctionTransform>(tslTransforms.map(transform => [transform.name, transform]));
    registry.set('src', { ...registry.get('src'), node: (st, sample) => sample(st) });
    const previous = helper();
    const source = emitSignalFunction(src(slot).toGraph(), { language, layout, registry,
      bindings: p => ({ ...frameBindings(p), sampleReference: () => st => previous(st) }),
    });
    expect(source).toContain('previous( st )');
  });

  it.each([
    { name: 'nodeConst0', type: 'vec2' }, { name: 'nodeVar1', type: 'vec2' },
    { name: 'nodeCode0', type: 'vec2' }, { name: 'tsl_mod_float', type: 'vec2' }, { name: 'triodeSimplex', type: 'vec2' },
    { name: 'shade', type: 'vec2' }, { name: 'st', type: 'vec2' },
    { name: '__proto__', type: 'vec2' }, { name: 'st.y', type: 'vec2' }, { name: 'scalar', type: 'int' },
  ] as const)('rejects invalid layout input $name before calling bindings', input => {
    const bindings = vi.fn(frameBindings);
    expect(() => emitSignalFunction(osc().toGraph(), { language,
      layout: { ...layout, inputs: [...layout.inputs, input] } as SignalFunctionLayout, bindings,
    })).toThrow(TypeError);
    expect(bindings).not.toHaveBeenCalled();
  });

  it('rejects a non-RGBA layout before calling bindings', () => {
    const bindings = vi.fn(frameBindings);
    expect(() => emitSignalFunction(osc().toGraph(), { language,
      layout: { ...layout, type: 'float' } as unknown as SignalFunctionLayout, bindings,
    })).toThrow('named vec4 layout');
    expect(bindings).not.toHaveBeenCalled();
  });

  it('rejects custom transforms, unknown operations, and missing nested history', () => {
    const options = { language, layout, bindings: frameBindings };
    const custom = new Map([['osc', { node: () => vec4(1) }]]);
    expect(() => emitSignalFunction(osc().toGraph(), { ...options, registry: custom })).toThrow('registry entry: osc');
    const graph = osc().toGraph();
    graph.operations[0].name = 'custom';
    expect(() => emitSignalFunction(graph, options)).toThrow('operation: custom');
    expect(() => emitSignalFunction(historyOsc().blend(prev()).toGraph(), options)).toThrow('previousOutput');
  });

  it.each([
    ['uniform', () => uniform(1)],
    ['geometry attribute', () => attribute('weight', 'float')],
    ['point UV', () => pointUV.mul(0.5).x],
    ['fragment depth', () => depth],
    ['compute workgroup ID', () => workgroupId.x.toFloat()],
    ['subgroup operation', () => subgroupAdd(float(1))],
    ['quad operation', () => quadSwapX(float(1))],
    ['TSL struct', () => struct({ value: 'float' }, 'Sample')({ value: float(1) }).get('value')],
    ['output struct', () => outputStruct(vec4(1), vec4(0))],
    ['standalone compute node', () => float(1).compute(1)],
    ['raw expression', () => expression('unknownGlobal', 'float')],
    ['unbound parameter', () => parameter('float', 'unknownGlobal')],
  ])('rejects an unsupported %s expression before returning source', (_name, create) => {
    expect(() => emitSignalFunction(osc(13).toGraph(), { language, layout, bindings: p => ({
      ...frameBindings(p), resolveConstant: value => value === 13 ? create() : undefined,
    }) })).toThrow(/^Unsupported fragment feature/);
  });

  it.each([
    ['compute', () => float(1).compute(1).toStack()],
    ['workgroup barrier', () => workgroupBarrier()],
    ['fragment depth write', () => depth.assign(0.5).toStack()],
    ['standalone code node', () => (language === 'glsl' ? glsl : wgsl)('struct Sample { float value; };').toStack()],
  ])('rejects an appended %s even with an otherwise valid return', (_name, append) => {
    expect(() => emitSignalFunction(osc().toGraph(), { language, layout, bindings: p => {
      append();
      return frameBindings(p);
    } })).toThrow(/^Unsupported fragment feature/);
  });

  it('rejects unrecognized selectors and types even on allowed value node classes', () => {
    for (const create of [p => new MathNode('subgroupAdd', p.st.x),
      p => new OperatorNode('=', p.st.x, float(0.5)),
      p => new ConvertNode(p.st.x, 'unsupportedType'), p => new SplitNode(p.st, 'z;'),
      () => new ConstNode('rawText', 'float')]) {
      expect(() => emitSignalFunction(osc(13).toGraph(), { language, layout,
        bindings: p => ({ ...frameBindings(p), resolveConstant: value => value === 13 ? create(p) : undefined }),
      })).toThrow(/unsupported value or selector on (MathNode|OperatorNode|ConvertNode|SplitNode|ConstNode)/);
    }
  });

  it('rejects writes to host parameters', () => {
    expect(() => emitSignalFunction(osc().toGraph(), { language, layout, bindings: (p: TslParameters) => {
      p.st.assign(vec2(1));
      return frameBindings(p);
    } })).toThrow('assignments require a writable local');
  });

  it('rejects named TSL locals and emits with an equivalent unnamed local', () => {
    const emit = (named: boolean) => emitSignalFunction(osc().toGraph(), { language, layout,
      bindings: (p: TslParameters) => ({ ...frameBindings(p), coordinates: named ? p.st.add(1).toVar('st') : p.st.add(1).toVar() }),
    });
    expect(() => emit(true)).toThrow('explicitly named TSL local');
    expect(emit(false)).toContain(entry);
  });

  it('rejects host named helpers without corrupting their layouts or the active stack', () => {
    const innerLayout = { name: 'hostHelper', type: 'vec2', inputs: [{ name: 'st', type: 'vec2' }] };
    const hostHelper = Fn(({ st }) => st).setLayout(innerLayout);
    const incoming = getCurrentStack();
    expect(() => emitSignalFunction(osc().toGraph(), { language, layout, bindings: p => ({
      ...frameBindings(p), coordinates: hostHelper(p.st),
    }) })).toThrow('host named TSL function');
    expect(getCurrentStack()).toBe(incoming);
    expect(hostHelper.shaderNode.layout).toBe(innerLayout);
  });

  it('rejects native helper misuse, including a struct in an inactive include', () => {
    const glslSource = 'vec4 previous(vec2 st) { return vec4(st, 0.0, 1.0); }';
    const wgslSource = 'fn previous(st: vec2f) -> vec4f { return vec4f(st, 0, 1); }';
    const native = language === 'glsl' ? glslFn : wgslFn;
    const source = language === 'glsl' ? glslSource : wgslSource;
    const code = language === 'glsl'
      ? glsl('#if 0\nstruct Sample { float value; };\n#endif')
      : wgsl('struct Sample { value: f32, }');
    const unsupported = [
      language === 'glsl' ? wgslFn(wgslSource) : glslFn(glslSource),
      native(source, [code]),
      native(source.replace('previous', '')),
      native(source.replace('previous', 'st')),
      native(source.replace('previous', 'shade')),
      native(source.replace('previous', 'nodeCode0')),
      native(source.replace('vec2', 'vec3')),
      native(language === 'glsl' ? glslSource.replace('vec2 st', 'vec2 st[]')
        : wgslSource.replace('vec2f)', 'array<vec2f>)')),
      native(language === 'glsl' ? 'vec4 previous(out vec2 st) { return vec4(1.0); }'
        : 'fn previous(st: ptr<function, vec2f>) -> vec4f { return vec4f(1); }'),
    ];
    for (const sample of unsupported) {
      expect(() => emitSignalFunction(src(slot).toGraph(), { language, layout,
        bindings: p => ({ ...frameBindings(p), sampleReference: () => st => sample(st) }),
      })).toThrow(TypeError);
    }
  });

  it('requires an actual call with one vec2 argument and an RGBA sampler value', () => {
    const previous = helper();
    const source = language === 'glsl' ? 'vec4 readBack(vec2 st) { return vec4(st, 0.0, 1.0); }'
      : 'fn readBack(st: vec2f) -> vec4f { return vec4f(st, 0, 1); }';
    const emit = sample => emitSignalFunction(src(slot).toGraph(), { language, layout,
      bindings: p => ({ ...frameBindings(p), sampleReference: () => sample }),
    });
    for (const sample of [() => previous(), st => previous({ wrong: st }), st => previous(st, st),
      () => previous(float(0.5))]) {
      expect(() => emit(sample)).toThrow('native history sampler requires one vec2 argument');
    }
    expect(() => emit(() => new FunctionNode(source, [], language))).toThrow('native history sampler must be called');
    expect(() => emit(() => float(0.5))).toThrow('requires a vec4 history sample');
    expect(emit(st => previous({ st }))).toContain('previous( fract( st ) )');
    expect(() => emitSignalFunction(src(slot).toGraph(), { language, layout,
      registry: new Map([['src', { node: () => float(0.5) }]]),
      bindings: p => ({ ...frameBindings(p), sampleReference: () => st => previous(st) }),
    })).toThrow('requires a vec4 src override');
  });

  it('leaves native names such as toString intact', () => {
    const hostSampler = language === 'glsl' ? glslFn('vec4 toString(vec2 st) { return vec4(st, 0.0, 1.0); }')
      : wgslFn('fn toString(st: vec2f) -> vec4f { return vec4f(st, 0, 1); }');
    const source = emitSignalFunction(src(slot).toGraph(), { language, layout,
      bindings: p => ({ ...frameBindings(p), sampleReference: () => st => hostSampler(st) }),
    });
    expect(source).toContain('toString( fract(');
    expect(source).not.toContain('toString_1');
  });

  it('allows generated conditional temporaries and backend math helpers', () => {
    const source = emitSignalFunction(osc().toGraph(), { language, layout,
      bindings: (p: TslParameters) => ({ ...frameBindings(p),
        coordinates: select(p.st.x.greaterThan(0.5), p.st, vec2(mod(p.st.x, 0.5))),
      }),
    });
    expect(source).toContain(language === 'wgsl' ? 'tsl_mod_float' : 'mod(');
    expect(source).toContain('if (');
    expect(() => emitSignalFunction(osc().toGraph(), { language, layout,
      bindings: (p: TslParameters) => ({ ...frameBindings(p),
        coordinates: select(p.st.x.greaterThan(0.5), property('vec2'), p.st),
      }),
    })).toThrow('PropertyNode');
  });

  it('keeps the active TSL stack after nested failures and emits repeatably in either backend order', () => {
    const incoming = getCurrentStack();
    const options = { language, layout, bindings: frameBindings };
    const graph = osc(13).toGraph();
    const error = new Error('host error');
    const source = emitSignalFunction(graph, { ...options, bindings: p => ({
      ...frameBindings(p), resolveConstant: value => {
        if (value !== 13) return undefined;
        const outer = getCurrentStack();
        const one = float(0).toVar();
        expect(() => emitSignalFunction(osc(() => 8).toGraph(), options)).toThrow('runtime uniform updates');
        expect(() => emitSignalFunction(graph, { ...options, bindings: () => { throw error; } })).toThrow(error);
        expect(getCurrentStack()).toBe(outer);
        one.assign(1);
        return one;
      },
    }) });
    expect(source).toMatch(/nodeVar\d+ = 1\.0;/);
    expect(getCurrentStack()).toBe(incoming);
    const noise = createSignalFactory(transformDefinitions).generators.fbm().toGraph();
    const first = emitSignalFunction(noise, options);
    expect(first).toContain('triodeFbm');
    expect(first).toContain('triodeSimplex');
    expect(emitSignalFunction(noise, { ...options, language: language === 'glsl' ? 'wgsl' : 'glsl' }))
      .toContain('triodeFbm');
    expect(emitSignalFunction(noise, options)).toBe(first);
  });

  it('restores a stock nested helper layout after an interrupted build', () => {
    const signal = createSignalFactory(transformDefinitions).generators.fbm().toGraph();
    const options = { language, layout, bindings: frameBindings };
    const baseline = emitSignalFunction(signal, options);
    const shader = simplex.shaderNode;
    const { jsFunc, layout: helperLayout } = shader;
    const error = new Error('injected nested helper failure');
    const stack = getCurrentStack();
    try {
      shader.jsFunc = () => { throw error; };
      expect(() => emitSignalFunction(signal, options)).toThrow(error);
      expect(getCurrentStack()).toBe(stack);
      expect(shader.layout).toBe(helperLayout);
    } finally {
      shader.jsFunc = jsFunc;
    }
    expect(emitSignalFunction(signal, options)).toBe(baseline);
  });

  it('rejects dynamic and sequence values', () => {
    for (const graph of [osc(() => 8).toGraph(), osc([2, 4]).toGraph()]) {
      expect(() => emitSignalFunction(graph, { language, layout, bindings: frameBindings }))
        .toThrow('runtime uniform updates');
    }
  });

  it('uses the language-specific two-input arctangent', () => {
    for (const signal of [shape(), osc().kaleid(), osc().modulateKaleid(osc())]) {
      const source = emitSignalFunction(signal.toGraph(), { language, layout, bindings: frameBindings });
      expect(source).toMatch(language === 'glsl' ? /\batan\(/ : /\batan2\(/);
    }
  });
});

it('accepts a GLSL sampler parameter comment containing brackets', () => {
  const previous = glslFn('vec4 previous(vec2 st /*[]*/) { return vec4(st, 0.0, 1.0); }');
  const source = emitSignalFunction(src(slot).toGraph(), { language: 'glsl', layout,
    bindings: p => ({ ...frameBindings(p), sampleReference: () => st => previous(st) }),
  });
  expect(source).toContain('previous( fract( st ) )');
});

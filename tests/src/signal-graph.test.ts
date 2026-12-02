import { describe, expect, it } from 'vitest';
import { createSignalFactory } from '../../src/graph/signal.js';

const signal = { name: 'signal', type: 'vec4', default: [0, 0, 0, 0] };
const amount = { name: 'amount', type: 'float', default: 0.5 };
const definitions = [
  { name: 'solid', type: 'src', inputs: [amount] },
  { name: 'src', type: 'src', inputs: [{ name: 'tex', type: 'sampler2D' }] },
  { name: 'blend', type: 'combine', inputs: [signal, amount] },
];

describe('renderer-independent signals', () => {
  it('captures nested operations, defaults, dynamic inputs, and output references without a GPU', () => {
    let output;
    const clock = ({ time }) => time;
    const slot = { id: 'o0', setGraph: graph => { output = graph; } };
    const { generators: { solid, src } } = createSignalFactory(definitions, {
      defaultOutput: slot, textureReference: target => target.id,
    });
    const chain = src(slot).blend(solid(clock));
    chain.out();
    chain.blend(solid());
    expect(output).toEqual({
      version: 1, swizzle: null,
      operations: [
        { name: 'src', type: 'src', inputs: [{ name: 'tex', type: 'sampler2D', value: { kind: 'texture', reference: 'o0' } }] },
        { name: 'blend', type: 'combine', inputs: [
          { name: 'signal', type: 'vec4', value: { kind: 'signal', graph: {
            version: 1, swizzle: null, operations: [{ name: 'solid', type: 'src', inputs: [
              { name: 'amount', type: 'float', value: { kind: 'dynamic', evaluate: clock, fallback: 0.5 } },
            ] }],
          } } },
          { name: 'amount', type: 'float', value: { kind: 'constant', value: 0.5 } },
        ] },
      ],
    });
  });

  it('rejects signal cycles but allows a repeated input', () => {
    const { generators: { solid } } = createSignalFactory(definitions);
    const input = solid();
    expect(solid().blend(input).blend(input).toGraph().operations).toHaveLength(3);
    expect(() => input.blend(input).toGraph()).toThrow('cannot contain itself');
  });
});

it('exposes the built-in graph and positional output routing through the package entry', async () => {
  const { createSignalFactory, transformDefinitions } = await import('triode/graph');
  let result;
  const o0 = { id: 'o0', layers: [], setGraph: graph => { result = graph; } };
  const factory = createSignalFactory(transformDefinitions, { textureReference: value => value?.id });
  factory.generators.osc(8).blend(factory.generators.src(o0), 0.85).out(o0);
  expect(result.operations[0].inputs.map(input => input.value.value)).toEqual([8, 0.1, 0]);
  expect(result.operations[1].inputs[0].value.graph.operations[0].inputs[0].value)
    .toEqual({ kind: 'texture', reference: 'o0' });
  expect(factory.generators.sin().toGraph().operations[0]).toMatchObject({ type: 'coord' });
  expect(factory.generators.solid().sin().toGraph().operations[1]).toMatchObject({ type: 'color' });
});


describe('public transform operands', () => {
  it('normalizes both custom combine forms without moving their declared parameters', async () => {
    const { createSignalFactory, transformDefinitions } = await import('triode/graph');
    const factory = createSignalFactory(transformDefinitions);
    const amount = { name: 'amount', type: 'float', default: 0.5 };
    const coordinate = { name: 'warpBy', type: 'combineCoord', inputs: [amount] };
    const combine = { name: 'addBy', type: 'combine', inputs: [amount] };
    factory.setFunction(combine);
    factory.setFunction(coordinate);
    const { solid } = factory.generators;
    const graph = solid(0).warpBy(solid(1)).addBy(solid(1), 0.75).toGraph();
    expect(graph.operations.slice(1).map(({ type, inputs }) => [
      type, inputs.map(({ name, value }) => [name, value.kind, value.value]),
    ])).toEqual([
      ['combineCoord', [['color', 'signal', undefined], ['amount', 'constant', 0.5]]],
      ['combine', [['color', 'signal', undefined], ['amount', 'constant', 0.75]]],
    ]);
    expect(combine.inputs).toEqual([amount]);
    const recreated = createSignalFactory([...factory.registry.values()]);
    expect(recreated.generators.solid().addBy(recreated.generators.solid(), 0.25).toGraph()
      .operations[1].inputs.map(input => input.name)).toEqual(['color', 'amount']);
    expect(solid().blend(solid()).toGraph().operations[1].inputs.map(input => input.name))
      .toEqual(['color', 'amount']);
  });

  it.each(['sampler2D', 'sampler2DArray'])('rejects a signal argument for %s inputs', type => {
    const { generators: { solid, src } } = createSignalFactory([
      definitions[0],
      { name: 'src', type: 'src', inputs: [{ name: 'tex', type }] },
    ]);

    expect(() => src(solid(1)).toGraph()).toThrow('Input "tex" requires a texture reference');
  });

  it('routes direct and nested circular host outputs through the public reference adapter', async () => {
    const { createSignalFactory, transformDefinitions } = await import('triode/graph');
    const output = { id: 'feedback', setGraph() {}, other: null };
    const opaque = { id: 'auxiliary', other: output };
    output.other = opaque;
    const adapter = (slot: unknown) => slot === output ? output.id : slot === opaque ? opaque.id : null;
    const { generators: { osc, src } } = createSignalFactory(transformDefinitions, { textureReference: adapter });
    const direct = osc().blend(output).modulate(opaque).toGraph();
    const nested = osc().blend(src(output)).modulate(src(opaque)).toGraph();
    expect(direct.operations.slice(1).map(op => op.inputs[0].value)).toEqual([
      { kind: 'texture', reference: 'feedback' },
      { kind: 'texture', reference: 'auxiliary' },
    ]);
    expect(nested.operations.slice(1).map(op => op.inputs[0].value.graph.operations[0].inputs[0].value))
      .toEqual(direct.operations.slice(1).map(op => op.inputs[0].value));
    const directScalar = osc(opaque).toGraph();
    const nestedScalar = osc(src(opaque)).toGraph();
    expect(directScalar.operations[0].inputs[0].value).toEqual({ kind: 'texture', reference: 'auxiliary' });
    expect(nestedScalar.operations[0].inputs[0].value.graph.operations[0].inputs[0].value)
      .toEqual(directScalar.operations[0].inputs[0].value);
    expect(JSON.parse(JSON.stringify(directScalar))).toEqual(directScalar);
    expect(JSON.parse(JSON.stringify(direct))).toEqual(direct);
    expect(JSON.parse(JSON.stringify(nested))).toEqual(nested);
    expect(osc().blend([1, 0, 0, 1]).toGraph().operations[1].inputs[0].value)
      .toEqual({ kind: 'constant', value: [1, 0, 0, 1] });
    const literal = { 0: 1, 1: 0.25, 2: 0.5 };
    const native = createSignalFactory(transformDefinitions);
    expect(native.generators.solid3(literal).toGraph().operations[0].inputs[0].value)
      .toEqual({ kind: 'constant', value: literal });
    const passThrough = createSignalFactory(transformDefinitions, { textureReference: value => value });
    expect(passThrough.generators.solid3(literal).toGraph().operations[0].inputs[0].value)
      .toEqual({ kind: 'constant', value: literal });
  });
});

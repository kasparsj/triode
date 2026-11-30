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

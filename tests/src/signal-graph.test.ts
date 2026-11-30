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

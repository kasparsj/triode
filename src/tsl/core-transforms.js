// SPDX-License-Identifier: AGPL-3.0-only
import { fract, mix, vec4 } from 'three/tsl';

const scalar = (name, value) => ({ name, type: 'float', default: value });
const signal = { name: 'texture', type: 'vec4', default: [0, 0, 0, 0] };

export const coreTransforms = [
  {
    name: 'solid', type: 'src',
    inputs: [scalar('r', 0), scalar('g', 0), scalar('b', 0), scalar('a', 1)],
    node: (_, r, g, b, a) => vec4(r, g, b, a),
  },
  {
    name: 'src', type: 'src',
    inputs: [{ name: 'tex', type: 'sampler2D', default: null }],
    node: (st, sample) => sample(fract(st)),
  },
  {
    name: 'blend', type: 'combine',
    inputs: [signal, scalar('amount', 0.5)],
    node: (a, b, amount) => mix(a, b, amount),
  },
  {
    name: 'layer', type: 'combine',
    inputs: [signal],
    node: (a, b) => vec4(mix(a.rgb, b.rgb, b.a), a.a.add(b.a).clamp(0, 1)),
  },
];

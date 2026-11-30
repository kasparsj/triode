// SPDX-License-Identifier: AGPL-3.0-only
// Derived in part from Hydra / hydra-synth transform definitions.
const specs = [
  ['noise', 'src', [['scale', 10], ['offset', 0.1]]],
  ['snoise', 'src', [['scale', 10], ['offset', 0, 'vec3']]],
  ['pnoise', 'src', [['scale', 10], ['offset', 0, 'vec3'], ['rep', 1, 'vec4'], ['uv', 1]]],
  ['wnoise', 'src', [['size', 10], ['offset', 0, 'vec2']]],
  ['cnoise', 'src', [['size', 10], ['offset', 0, 'vec2']]],
  ['fbm', 'src', [['scale', 10], ['offset', 0, 'vec3'], ['octaves', 6, 'int']]],
  ['voronoi', 'src', [['scale', 5], ['speed', 0.3], ['blending', 0.3]]],
  ['osc', 'src', [['frequency', 60], ['sync', 0.1], ['offset', 0]]],
  ['shape', 'src', [['sides', 3], ['radius', 0.3], ['smoothing', 0.01]]],
  ['gradient', 'src', [['speed', 0]]],
  ['src', 'src', [['tex', null, 'sampler2D']]],
  ['solid', 'src', [['r', 0], ['g', 0], ['b', 0], ['a', 1]]],
  ['solid2', 'src', [['rg', 0, 'vec2'], ['b', 0], ['a', 1]]],
  ['solid3', 'src', [['rgb', 0, 'vec3'], ['a', 1]]],
  ['hex', 'src', [['rgb', 0, 'int'], ['a', 1]]],
  ['rotate', 'coord', [['angle', 10], ['speed', 0]]],
  ['rotateDeg', 'coord', [['angle', 10], ['speed', 0]]],
  ['rotateRad', 'coord', [['angle', 0.174533], ['speed', 0]]],
  ['scale', 'coord', [['amount', 1.5], ['xMult', 1], ['yMult', 1], ['offsetX', 0.5], ['offsetY', 0.5]]],
  ['pixelate', 'coord', [['pixelX', 20], ['pixelY', 20]]],
  ['posterize', 'color', [['bins', 3], ['gamma', 0.6]]],
  ['shift', 'color', [['r', 0.5], ['g', 0], ['b', 0], ['a', 0]]],
  ['repeat', 'coord', [['repeatX', 3], ['repeatY', 3], ['offsetX', 0], ['offsetY', 0]]],
  ['modulateRepeat', 'combineCoord', [['repeatX', 3], ['repeatY', 3], ['offsetX', 0.5], ['offsetY', 0.5]]],
  ['repeatX', 'coord', [['reps', 3], ['offset', 0]]],
  ['modulateRepeatX', 'combineCoord', [['reps', 3], ['offset', 0.5]]],
  ['repeatY', 'coord', [['reps', 3], ['offset', 0]]],
  ['modulateRepeatY', 'combineCoord', [['reps', 3], ['offset', 0.5]]],
  ['kaleid', 'coord', [['nSides', 4]]],
  ['modulateKaleid', 'combineCoord', [['nSides', 4]]],
  ['scroll', 'coord', [['scrollX', 0.5], ['scrollY', 0.5], ['speedX', 0], ['speedY', 0]]],
  ['scrollX', 'coord', [['scrollX', 0.5], ['speed', 0]]],
  ['modulateScrollX', 'combineCoord', [['scrollX', 0.5], ['speed', 0]]],
  ['scrollY', 'coord', [['scrollY', 0.5], ['speed', 0]]],
  ['modulateScrollY', 'combineCoord', [['scrollY', 0.5], ['speed', 0]]],
  ['add', 'combine', [['amount', 1]]],
  ['sub', 'combine', [['amount', 1]]],
  ['layer', 'combine', []],
  ['blend', 'combine', [['amount', 0.5]]],
  ['mult', 'combine', [['amount', 1]]],
  ['diff', 'combine', []],
  ['modulate', 'combineCoord', [['amount', 0.1]]],
  ['modulateScale', 'combineCoord', [['multiple', 1], ['offset', 1]]],
  ['modulatePixelate', 'combineCoord', [['multiple', 10], ['offset', 3]]],
  ['modulateRotate', 'combineCoord', [['multiple', 1], ['offset', 0]]],
  ['modulateHue', 'combineCoord', [['amount', 1]]],
  ['invert', 'color', [['amount', 1]]],
  ['contrast', 'color', [['amount', 1.6]]],
  ['brightness', 'color', [['amount', 0.4]]],
  ['mask', 'combine', []],
  ['luma', 'color', [['threshold', 0.5], ['tolerance', 0.1]]],
  ['thresh', 'color', [['threshold', 0.5], ['tolerance', 0.04]]],
  ['color', 'color', [['r', 1], ['g', 1], ['b', 1], ['a', 1]]],
  ['saturate', 'color', [['amount', 2]]],
  ['hue', 'color', [['hue', 0.4]]],
  ['colorama', 'color', [['amount', 0.005]]],
  ['prev', 'src', []],
  ['sum', 'color', [['scale', 1, 'vec4']]],
  ['r', 'color', [['scale', 1], ['offset', 0]]],
  ['g', 'color', [['scale', 1], ['offset', 0]]],
  ['b', 'color', [['scale', 1], ['offset', 0]]],
  ['a', 'color', [['scale', 1], ['offset', 0]]],
  ['map', 'genType', [['start1', [0, 0, 0, 0], 'vec4'], ['stop1', [1, 1, 1, 1], 'vec4'], ['start2', 0, 'vec4'], ['stop2', 1, 'vec4']], [['start1', [0, 0], 'vec2'], ['stop1', [1, 1], 'vec2'], ['start2', 0, 'vec2'], ['stop2', 1, 'vec2']]],
  ['sin', 'genType', [['freq', 1, 'vec3'], ['amp', 1, 'vec3']], [['freq', 1, 'vec2'], ['amp', 0.5, 'vec2']]],
  ['cos', 'genType', [['freq', 1, 'vec3'], ['amp', 1, 'vec3']], [['freq', 1, 'vec2'], ['amp', 0.5, 'vec2']]],
  ['tan', 'genType', [['freq', 1, 'vec3'], ['amp', 1, 'vec3']], [['freq', 1, 'vec2'], ['amp', 0.5, 'vec2']]],
  ['atan', 'genType', [['freq', 1, 'vec3'], ['amp', 1, 'vec3']], [['freq', 1, 'vec2'], ['amp', 0.5, 'vec2']]],
  ['pow', 'genType', [['power', 2, 'vec3']], [['power', 2, 'vec2']]],
];

const toInputs = specs => specs.map(([name, value, type = 'float']) => ({name, type, default: value}));
const combineInput = { name: 'color', type: 'vec4', default: [0, 0, 0, 0] };

export function withCombineOperand(type, inputs) {
  if (type !== 'combine' && type !== 'combineCoord') return inputs;
  const first = inputs[0];
  if (first?.type === 'vec4' && (first.name === 'color' || first.name === 'signal')) return inputs;
  return [{ ...combineInput, default: [...combineInput.default] }, ...inputs];
}

export const transformDefinitions = specs.map(([name, type, inputSpecs, coordSpecs]) => ({
  name,
  type,
  inputs: withCombineOperand(type, toInputs(inputSpecs)),
  ...(coordSpecs && { coordInputs: toInputs(coordSpecs) }),
}));

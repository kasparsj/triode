// SPDX-License-Identifier: AGPL-3.0-only
import { abs, atan, dot, float, floor, fract, max, min, mix, smoothstep, step, vec2, vec3, vec4 } from 'three/tsl';
import { transformDefinitions } from '../graph/index.js';
import { fbm, perlin, positiveMod, simplex, voronoi } from './pattern-noise.js';

const opaque = gray => vec4(vec3(gray), 1);
const luminance = c => dot(c, vec3(0.2125, 0.7154, 0.0721));
const threshold = (c, level, tolerance) => {
  const band = tolerance.add(0.0000001);
  return smoothstep(level.sub(band), level.add(band), luminance(c.rgb));
};

function rotate(st, angle) {
  const p = st.sub(0.5);
  const s = angle.sin();
  const c = angle.cos();
  return vec2(c.mul(p.x).add(s.mul(p.y)), c.mul(p.y).sub(s.mul(p.x))).add(0.5);
}

function kaleid(st, sides, extra = 0) {
  const p = st.sub(0.5);
  const sector = float(6.2832).div(sides);
  const a = abs(positiveMod(atan(p.y, p.x), sector).sub(sector.div(2)));
  return vec2(a.cos(), a.sin()).mul(p.length().add(extra));
}

const pixelate = (st, cells) => floor(st.mul(cells)).add(0.5).div(cells);
const stripe = v => step(1, positiveMod(v, 2));
const white = (cell, offset) => fract(positiveMod(dot(cell, offset.add(vec2(12.9898, 78.233))), Math.PI).sin().mul(43758.5453));
const cells = (st, size, resolution) => floor(st.mul(resolution).div(size));
const remap = (v, from, to, start, end) => v.sub(from).div(to.sub(from)).mul(end.sub(start)).add(start);
const trig = (op, period) => ({
  coord: (st, freq, amp) => st.mul(period, freq)[op]().mul(amp),
  color: (c, freq, amp) => vec4(c.rgb.mul(period, freq)[op]().mul(amp), c.a),
});

function hsv(c) {
  const p = mix(vec4(c.bg, -1, 2 / 3), vec4(c.gb, 0, -1 / 3), step(c.b, c.g));
  const q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  const d = q.x.sub(min(q.w, q.y));
  return vec3(abs(q.z.add(q.w.sub(q.y).div(d.mul(6).add(1e-10)))), d.div(q.x.add(1e-10)), q.x);
}

function rgb(c) {
  const p = abs(fract(c.xxx.add(vec3(1, 2 / 3, 1 / 3))).mul(6).sub(3));
  return mix(vec3(1), p.sub(1).clamp(0, 1), c.y).mul(c.z);
}

const degrees = (st, angle, speed, { time }) => rotate(st, angle.mul(Math.PI / 180).add(speed.mul(time)));
const channel = key => (c, scale, offset) => vec4(c[key].mul(scale).add(offset));

const nodes = {
  noise: (st, scale, offset, { time }) => opaque(simplex(vec3(st.mul(scale), offset.mul(time)))),
  snoise: (st, scale, offset) => opaque(simplex(vec3(st.add(offset.xy), offset.z).mul(scale))),
  pnoise: (st, scale, offset, repeats, periodicity) => {
    const sample = vec3(st.add(offset.xy), offset.z).mul(scale);
    return opaque(perlin(sample, repeats.rgb.add(sample.mul(periodicity))));
  },
  wnoise: (st, size, offset, { resolution }) => opaque(white(cells(st, size, resolution), offset)),
  cnoise: (st, size, offset, { resolution }) => {
    const cell = cells(st, size, resolution);
    return vec4(white(cell, offset), white(cell.add(vec2(0.123, 0.567)), offset), white(cell.add(vec2(0.543, 0.905)), offset), 1);
  },
  fbm: (st, scale, offset, octaves) => opaque(fbm(st, scale, offset, octaves)),
  voronoi: (st, scale, speed, blending, { time }) => opaque(voronoi(st, scale, speed, blending, time)),
  osc: (st, frequency, sync, offset, { time }) => {
    const phase = st.x.add(time.mul(sync)).mul(frequency);
    return vec4(vec3(phase.sub(offset), phase, phase.add(offset)).sin().mul(0.5).add(0.5), 1);
  },
  shape: (st, sides, radius, smoothing) => {
    const p = st.mul(2).sub(1);
    const angle = atan(p.x, p.y).add(3.1416);
    const sector = float(6.2832).div(sides);
    const distance = floor(angle.div(sector).add(0.5)).mul(sector).sub(angle).cos().mul(p.length());
    return vec4(smoothstep(radius, radius.add(smoothing, 0.0000001), distance).oneMinus());
  },
  gradient: (st, speed, { time }) => vec4(st, time.mul(speed).sin(), 1),
  src: (st, sample) => sample(fract(st)),
  solid: (_, r, g, b, a) => vec4(r, g, b, a),
  solid2: (_, rg, b, a) => vec4(rg, b, a),
  solid3: (_, rgb, a) => vec4(rgb, a),
  hex: (_, rgb, a) => vec4(vec3(float(rgb.shiftRight(16).bitAnd(255)), float(rgb.shiftRight(8).bitAnd(255)), float(rgb.bitAnd(255))).div(255), a),
  rotate: degrees,
  rotateDeg: degrees,
  rotateRad: (st, angle, speed, { time }) => rotate(st, angle.add(speed.mul(time))),
  scale: (st, amount, x, y, ox, oy) => {
    const center = vec2(ox, oy);
    return st.sub(center).div(vec2(x, y).mul(amount)).add(center);
  },
  pixelate: (st, x, y) => pixelate(st, vec2(x, y)),
  posterize: (c, bins, gamma) => vec4(floor(c.rgb.pow(gamma).mul(bins)).div(bins).pow(gamma.reciprocal()), c.a),
  shift: (c, r, g, b, a) => c.add(fract(vec4(r, g, b, a))),
  repeat(st, x, y, ox, oy) {
    const p = st.mul(vec2(x, y));
    const px = p.x.add(stripe(p.y).mul(ox));
    return fract(vec2(px, p.y.add(stripe(px).mul(oy))));
  },
  modulateRepeat(st, signal, x, y, ox, oy) {
    const p = st.mul(vec2(x, y));
    const px = p.x.add(stripe(p.y), signal.r.mul(ox));
    return fract(vec2(px, p.y.add(stripe(px), signal.g.mul(oy))));
  },
  repeatX: (st, reps, offset) => { const x = st.x.mul(reps); return fract(vec2(x, st.y.add(stripe(x).mul(offset)))); },
  repeatY: (st, reps, offset) => { const y = st.y.mul(reps); return fract(vec2(st.x.add(stripe(y).mul(offset)), y)); },
  modulateRepeatX: (st, c, reps, offset) => { const x = st.x.mul(reps); return fract(vec2(x, st.y.add(stripe(x), c.r.mul(offset)))); },
  modulateRepeatY: (st, c, reps, offset) => fract(vec2(st.x.mul(reps).add(stripe(st.y), c.r.mul(offset)), st.y)),
  kaleid: (st, sides) => kaleid(st, sides),
  modulateKaleid: (st, c, sides) => kaleid(st, sides, c.r),
  scroll: (st, x, y, sx, sy, { time }) => fract(st.add(vec2(x, y), vec2(sx, sy).mul(time))),
  scrollX: (st, x, speed, { time }) => fract(st.add(vec2(x.add(time.mul(speed)), 0))),
  scrollY: (st, y, speed, { time }) => fract(st.add(vec2(0, y.add(time.mul(speed))))),
  modulateScrollX: (st, c, x, speed, { time }) => fract(st.add(vec2(x.mul(c.r).add(time.mul(speed)), 0))),
  modulateScrollY: (st, c, y, speed, { time }) => fract(st.add(vec2(0, y.mul(c.r).add(time.mul(speed))))),
  add: (a, b, amount) => mix(a, a.add(b), amount),
  sub: (a, b, amount) => mix(a, a.sub(b), amount),
  layer: (a, b) => vec4(mix(a.rgb, b.rgb, b.a), a.a.add(b.a).clamp(0, 1)),
  blend: (a, b, amount) => mix(a, b, amount),
  mult: (a, b, amount) => mix(a, a.mul(b), amount),
  diff: (a, b) => vec4(abs(a.rgb.sub(b.rgb)), max(a.a, b.a)),
  modulate: (st, c, amount) => st.add(c.xy.mul(amount)),
  modulateScale: (st, c, multiple, offset) => st.sub(0.5).div(c.rg.mul(multiple).add(offset)).add(0.5),
  modulatePixelate: (st, c, multiple, offset) => pixelate(st, c.xy.mul(multiple).add(offset)),
  modulateRotate: (st, c, multiple, offset) => rotate(st, c.x.mul(multiple).add(offset)),
  modulateHue: (st, c, amount, { resolution }) => st.add(vec2(c.g.sub(c.r), c.b.sub(c.g)).mul(amount).div(resolution)),
  invert: (c, amount) => vec4(mix(c.rgb, c.rgb.oneMinus(), amount), c.a),
  contrast: (c, amount) => vec4(c.rgb.sub(0.5).mul(amount).add(0.5), c.a),
  brightness: (c, amount) => vec4(c.rgb.add(amount), c.a),
  mask: (a, b) => a.mul(luminance(b.rgb)),
  luma: (c, level, tolerance) => {
    const alpha = threshold(c, level, tolerance);
    return vec4(c.rgb.mul(alpha), alpha);
  },
  thresh: (c, level, tolerance) => vec4(vec3(threshold(c, level, tolerance)), c.a),
  color: (c, r, g, b, a) => {
    const tint = vec4(r, g, b, a);
    return mix(c.oneMinus().mul(abs(tint)), c.mul(tint), step(vec4(0), tint));
  },
  saturate: (c, amount) => vec4(mix(vec3(luminance(c.rgb)), c.rgb, amount), c.a),
  hue: (c, hue) => vec4(rgb(hsv(c.rgb).add(vec3(hue, 0, 0))), c.a),
  colorama: (c, amount) => vec4(fract(rgb(hsv(c.rgb).add(amount))), c.a),
  prev: (st, { previous }) => previous(fract(st)),
  sum: (c, scale) => dot(c, scale),
  r: channel('r'),
  g: channel('g'),
  b: channel('b'),
  a: channel('a'),
  map: { coord: remap, color: remap },
  sin: trig('sin', 2 * Math.PI),
  cos: trig('cos', 2 * Math.PI),
  tan: trig('tan', Math.PI),
  atan: trig('atan', Math.PI),
  pow: { coord: (st, exponent) => st.pow(exponent), color: (c, exponent) => vec4(c.rgb.pow(exponent), c.a) },
};

export const tslTransforms = transformDefinitions.map(definition => ({ ...definition, node: nodes[definition.name] }));

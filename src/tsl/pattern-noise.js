// SPDX-License-Identifier: AGPL-3.0-only
// TSL port of the Triode GLSL functions, including the Ashima Arts simplex noise.
import { Fn, If, Loop, abs, dot, float, floor, fract, int, max, min, mix, step, vec2, vec3, vec4 } from 'three/tsl';

export const positiveMod = (value, period) => value.sub(floor(value.div(period)).mul(period));
const permute = x => positiveMod(x.mul(34).add(1).mul(x), 289);
const inverseRoot = v => v.mul(-0.85373472095314).add(1.79284291400159);
const lengthSquared = v => dot(v, v);

export const simplex = Fn(([v]) => {
  const i = floor(v.add(dot(v, vec3(1 / 3)))).toVar();
  const x0 = v.sub(i).add(dot(i, vec3(1 / 6))).toVar();
  const g = step(x0.yzx, x0).toVar();
  const l = g.oneMinus().toVar();
  const i1 = min(g, l.zxy).toVar();
  const i2 = max(g, l.zxy).toVar();
  const x1 = x0.sub(i1).add(1 / 6).toVar();
  const x2 = x0.sub(i2).add(1 / 3).toVar();
  const x3 = x0.sub(0.5).toVar();
  i.assign(positiveMod(i, 289));
  const p = permute(permute(permute(vec4(0, i1.z, i2.z, 1).add(i.z))
    .add(vec4(0, i1.y, i2.y, 1), i.y)).add(vec4(0, i1.x, i2.x, 1), i.x)).toVar();

  const ns = vec3(2, 0.5, 1).mul(1 / 7).sub(vec3(0, 1, 0));
  const j = p.sub(floor(p.mul(ns.z).mul(ns.z)).mul(49)).toVar();
  const ix = floor(j.mul(ns.z)).toVar();
  const iy = floor(j.sub(ix.mul(7))).toVar();
  const x = ix.mul(ns.x).add(ns.y).toVar();
  const y = iy.mul(ns.x).add(ns.y).toVar();
  const h = abs(x).add(abs(y)).oneMinus().toVar();
  const b0 = vec4(x.xy, y.xy).toVar();
  const b1 = vec4(x.zw, y.zw).toVar();
  const sh = step(h, vec4(0)).negate().toVar();
  const a0 = b0.xzyw.add(floor(b0).mul(2).add(1).xzyw.mul(sh.xxyy)).toVar();
  const a1 = b1.xzyw.add(floor(b1).mul(2).add(1).xzyw.mul(sh.zzww)).toVar();
  const p0 = vec3(a0.xy, h.x).toVar();
  const p1 = vec3(a0.zw, h.y).toVar();
  const p2 = vec3(a1.xy, h.z).toVar();
  const p3 = vec3(a1.zw, h.w).toVar();
  const norm = inverseRoot(vec4(lengthSquared(p0), lengthSquared(p1), lengthSquared(p2), lengthSquared(p3)));
  const m = max(vec4(lengthSquared(x0), lengthSquared(x1), lengthSquared(x2), lengthSquared(x3)).negate().add(0.6), 0).toVar();
  m.mulAssign(m);
  return dot(m.mul(m), vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)).mul(norm)).mul(42);
}).setLayout({ name: 'triodeSimplex', type: 'float', inputs: [{ name: 'v', type: 'vec3' }] });

function perlinGradient(index) {
  const nx = index.mul(1 / 7);
  const y = fract(floor(nx).mul(1 / 7)).sub(0.5).toVar();
  const x = fract(nx).toVar();
  const z = abs(x).add(abs(y)).negate().add(0.5).toVar();
  const mask = step(z, vec4(0));
  return [
    x.sub(mask.mul(step(0, x).sub(0.5))),
    y.sub(mask.mul(step(0, y).sub(0.5))),
    z,
  ].map(v => v.toVar());
}

export const perlin = Fn(([p, period]) => {
  const i0 = positiveMod(positiveMod(floor(p), period), 289).toVar();
  const i1 = positiveMod(positiveMod(positiveMod(floor(p), period).add(1), period), 289).toVar();
  const f = fract(p).toVar();
  const ix = vec4(i0.x, i1.x, i0.x, i1.x);
  const iy = vec4(i0.yy, i1.yy);
  const ixy = permute(permute(ix).add(iy)).toVar();
  const plane = (zIndex, zOffset) => {
    const [x, y, z] = perlinGradient(permute(ixy.add(zIndex)).toVar());
    const corner = (channel, dx, dy) => {
      const g = vec3(x[channel], y[channel], z[channel]).toVar();
      return dot(g, f.sub(vec3(dx, dy, zOffset))).mul(inverseRoot(lengthSquared(g)));
    };
    return vec4(corner('x', 0, 0), corner('y', 1, 0), corner('z', 0, 1), corner('w', 1, 1));
  };
  const fade = f.mul(f, f).mul(f.mul(f.mul(6).sub(15)).add(10));
  const nz = mix(plane(i0.z, 0), plane(i1.z, 1), fade.z).toVar();
  const ny = mix(nz.xy, nz.zw, fade.y);
  return mix(ny.x, ny.y, fade.x).mul(2.2);
}).setLayout({ name: 'triodePerlin', type: 'float', inputs: [{ name: 'p', type: 'vec3' }, { name: 'period', type: 'vec3' }] });

export const fbm = Fn(([st, scale, offset, octaves]) => {
  const uv = st.toVar();
  const value = float(0).toVar();
  const amp = float(0.5).toVar();
  Loop({ start: 0, end: min(octaves, int(100)), type: 'int' }, () => {
    value.addAssign(amp.mul(simplex(vec3(uv.add(offset.xy), offset.z).mul(scale))));
    uv.mulAssign(2);
    amp.mulAssign(0.5);
  });
  return value;
}).setLayout({ name: 'triodeFbm', type: 'float', inputs: [
  { name: 'st', type: 'vec2' }, { name: 'scale', type: 'float' },
  { name: 'offset', type: 'vec3' }, { name: 'octaves', type: 'int' },
] });

export const voronoi = Fn(([st, scale, speed, blending, time]) => {
  const uv = st.mul(scale).toVar();
  const tile = floor(uv).toVar();
  const cell = fract(uv).toVar();
  const nearest = float(10).toVar();
  const chosen = vec2(0).toVar();
  Loop({ start: int(-1), end: int(2), type: 'int', name: 'j' }, ({ j }) => {
    Loop({ start: int(-1), end: int(2), type: 'int', name: 'i' }, ({ i }) => {
      const neighbor = vec2(float(i), float(j)).toVar();
      const p = tile.add(neighbor).toVar();
      const hash = fract(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3))).sin().mul(43758.5453));
      const point = time.mul(speed).add(hash.mul(6.2831)).sin().mul(0.5).add(0.5).toVar();
      const distance = neighbor.add(point).sub(cell).length().toVar();
      If(distance.lessThan(nearest), () => { nearest.assign(distance); chosen.assign(point); });
    });
  });
  return dot(chosen, vec2(0.3, 0.6)).mul(nearest.mul(blending).oneMinus());
}).setLayout({ name: 'triodeVoronoi', type: 'float', inputs: [
  { name: 'st', type: 'vec2' }, { name: 'scale', type: 'float' }, { name: 'speed', type: 'float' },
  { name: 'blending', type: 'float' }, { name: 'time', type: 'float' },
] });

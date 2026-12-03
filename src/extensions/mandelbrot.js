// SPDX-License-Identifier: AGPL-3.0-only
// Reimplements the escape-time generator from https://github.com/kasparsj/hy/blob/a9f40c7/src/shaders/mandelbrot.frag.
import { Break, Fn, If, Loop, dot, float, int, min, vec2, vec3, vec4 } from 'three/tsl';

const shadeMandelbrot = Fn(([uv, iterations, zoom, offset]) => {
  const c = uv.sub(0.5).mul(zoom).add(offset);
  const z = c.toVar();
  const shade = float(1).toVar();

  Loop({ start: 0, end: min(iterations, int(1000)), type: 'int' }, ({ i }) => {
    If(dot(z, z).greaterThan(4), () => {
      shade.assign(float(i).div(float(iterations)));
      Break();
    });
    z.assign(vec2(z.x.mul(z.x).sub(z.y.mul(z.y)), z.x.mul(z.y).mul(2)).add(c));
  });

  return vec4(vec3(shade), 1);
});

export const mandelbrotTransform = {
  name: 'mandelbrot',
  type: 'src',
  inputs: [
    { name: 'iterations', type: 'int', default: 100 },
    { name: 'zoom', type: 'float', default: 2 },
    { name: 'offset', type: 'vec2', default: [-1, 0] },
  ],
  node: (uv, iterations, zoom, offset) => shadeMandelbrot(uv, iterations, zoom, offset),
};

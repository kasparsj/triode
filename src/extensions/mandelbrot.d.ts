import type { TriodeTransformDefinition } from '../index.js';

/** Register with setFunction to use mandelbrot(iterations, zoom, offset). */
export const mandelbrotTransform: TriodeTransformDefinition & { name: 'mandelbrot'; type: 'src' };

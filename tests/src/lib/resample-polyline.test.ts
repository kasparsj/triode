import { expect, it } from 'vitest';
import { resamplePolyline } from '../../../src/lib/resample-polyline.js';

const xyz = (x: number, y = 0, z = 0) => ({ x, y, z });
const slots = (count: number) => Array.from({ length: count }, () => xyz(-1, -1, -1));

it('samples an uneven 3D polyline, handles duplicate points and preserves both endpoints', () => {
  const points = [xyz(1), xyz(1), xyz(1, 0, 3), xyz(5, 0, 3), xyz(5, 0, 3)];
  const output = slots(8);
  const distances = new Float64Array(points.length);
  const result = resamplePolyline(points.length, i => points[i], output, distances);

  expect(result).toEqual({ length: 7, count: 8 });
  expect(output).toEqual([xyz(1), xyz(1, 0, 1), xyz(1, 0, 2), xyz(1, 0, 3),
    xyz(2, 0, 3), xyz(3, 0, 3), xyz(4, 0, 3), xyz(5, 0, 3)]);
  expect(Array.from(distances)).toEqual([0, 0, 3, 7, 7]);
});

it('reports valid slots when reused with a shorter or empty path', () => {
  const output = slots(3);
  const distances = new Float32Array(2);
  const points = [xyz(3, 2, 1), xyz(3, 2, 1)];
  const pointAt = (i: number) => points[i];
  expect(resamplePolyline(2, pointAt, output, distances)).toEqual({ length: 0, count: 1 });
  expect(output).toEqual([points[0], xyz(-1, -1, -1), xyz(-1, -1, -1)]);
  expect(resamplePolyline(0, () => { throw new Error('Empty path read'); }, output, distances))
    .toEqual({ length: 0, count: 0 });
});

it('maps samples to the same segments as positions, including repeated points and endpoints', () => {
  const points = [xyz(1), xyz(1), xyz(1, 0, 3), xyz(1, 0, 3), xyz(5, 0, 3), xyz(5, 0, 3)];
  const output = slots(8);
  const mapping = { segments: new Uint16Array(8), fractions: new Float64Array(8) };

  expect(resamplePolyline(points.length, i => points[i], output, new Float32Array(points.length), mapping))
    .toEqual({ length: 7, count: 8 });
  expect(output).toEqual([xyz(1), xyz(1, 0, 1), xyz(1, 0, 2), xyz(1, 0, 3),
    xyz(2, 0, 3), xyz(3, 0, 3), xyz(4, 0, 3), xyz(5, 0, 3)]);
  expect(Array.from(mapping.segments)).toEqual([0, 1, 1, 1, 3, 3, 3, 4]);
  expect(Array.from(mapping.fractions)).toEqual([0, 1 / 3, 2 / 3, 1, 1 / 4, 1 / 2, 3 / 4, 1]);
});

it('writes only valid mapping slots for zero-length and empty paths', () => {
  const output = slots(3);
  const distances = new Float32Array(2);
  const pointAt = () => xyz(3, 2, 1);
  const mapping = {
    segments: new Uint16Array(3).fill(7),
    fractions: new Float64Array(3).fill(-1),
  };

  expect(resamplePolyline(2, pointAt, output, distances, mapping)).toEqual({ length: 0, count: 1 });
  expect(resamplePolyline(1, pointAt, output, distances, mapping)).toEqual({ length: 0, count: 1 });
  expect(resamplePolyline(0, () => { throw new Error('Empty path read'); }, output, distances, mapping))
    .toEqual({ length: 0, count: 0 });
  expect(Array.from(mapping.segments)).toEqual([0, 7, 7]);
  expect(Array.from(mapping.fractions)).toEqual([0, -1, -1]);
});

it('rejects undersized buffers', () => {
  expect(() => resamplePolyline(2, () => xyz(0), slots(2), new Float32Array(1))).toThrow(RangeError);
  expect(() => resamplePolyline(2, () => xyz(0), slots(1), new Float32Array(2))).toThrow(RangeError);
  expect(() => resamplePolyline(2, () => xyz(0), slots(2), new Float32Array(2), {
    segments: new Uint16Array(1), fractions: new Float64Array(2),
  })).toThrow(RangeError);
  expect(() => resamplePolyline(2, () => xyz(0), slots(2), new Float32Array(2), {
    segments: new Uint16Array(2), fractions: new Float64Array(1),
  })).toThrow(RangeError);
});

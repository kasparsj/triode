import { expect, it } from 'vitest';
import { createFixedYZSweep } from '../../../src/lib/fixed-yz-sweep.js';

const point = (x: number, y = 0, z = 0) => ({ x, y, z });

function buffers(slots = 1) {
  const rings = 3;
  const sides = 4;
  const positions = new Float32Array(slots * rings * sides * 3);
  const normals = new Float32Array(positions.length);
  const indices = new Uint16Array(slots * (rings - 1) * sides * 6);
  return { slots, rings, sides, positions, normals, indices };
}

it('writes circular YZ sections and outward normals along a straight sweep', () => {
  const data = buffers();
  const sweep = createFixedYZSweep(data);
  sweep.write(0, [point(0), point(1), point(2)], [2, 2, 2]);

  const vertices = Array.from({ length: 4 }, (_, side) =>
    Array.from(data.positions.slice(12 + side * 3, 15 + side * 3)));
  const expected = [[1, 2, 0], [1, 0, 2], [1, -2, 0], [1, 0, -2]];
  vertices.forEach((v, side) => v.forEach((value, axis) => expect(value).toBeCloseTo(expected[side][axis])));
  expect(Array.from(data.normals.slice(12, 15))).toEqual([-0, 1, 0]);
  expect(sweep.sectionY(2)).toBe(-1);
});

it('keeps normals finite and unit length at grazing and collapsed sections', () => {
  const data = buffers();
  const sweep = createFixedYZSweep(data);
  const collapsed = point(2, 3, 4);
  sweep.write(0, [collapsed, collapsed, point(2, 4, 5)], [0, 0, 1]);

  for (let i = 0; i < 24; i += 3) {
    expect(Array.from(data.positions.slice(i, i + 3))).toEqual([2, 3, 4]);
  }
  for (let i = 0; i < data.normals.length; i += 3) {
    expect(Math.hypot(...data.normals.slice(i, i + 3))).toBeCloseTo(1, 6);
  }
});

it('keeps index winding and geometry writes within adjacent slots', () => {
  const data = buffers(2);
  const sweep = createFixedYZSweep(data);
  expect(Array.from(data.indices.slice(0, 6))).toEqual([0, 1, 4, 1, 5, 4]);
  expect(Array.from(data.indices.slice(18, 24))).toEqual([3, 0, 7, 0, 4, 7]);
  expect(Array.from(data.indices.slice(48, 54))).toEqual([12, 13, 16, 13, 17, 16]);
  expect(data.indices.slice(0, 48).every(index => index < 12)).toBe(true);
  expect(data.indices.slice(48).every(index => index >= 12 && index < 24)).toBe(true);

  sweep.write(0, [point(0), point(1), point(2)], [1, 1, 1]);
  const firstPositions = data.positions.slice(0, 36);
  const firstNormals = data.normals.slice(0, 36);
  sweep.write(1, [point(3), point(4), point(5)], [0, 1, 0]);
  expect(data.positions.slice(0, 36)).toEqual(firstPositions);
  expect(data.normals.slice(0, 36)).toEqual(firstNormals);
  expect(Array.from(data.positions.slice(36, 39))).toEqual([3, 0, 0]);
  expect(() => sweep.write(2, [point(0), point(1), point(2)], [1, 1, 1])).toThrow(RangeError);
});

it('rejects short buffers and index types that cannot address all slots', () => {
  const data = buffers();
  expect(() => createFixedYZSweep({ ...data, positions: new Float32Array(1) })).toThrow(RangeError);
  expect(() => createFixedYZSweep({ ...data, normals: new Float32Array(1) })).toThrow(RangeError);
  expect(() => createFixedYZSweep({ ...data, indices: new Uint16Array(1) })).toThrow(RangeError);
  const large = buffers(5462);
  expect(() => createFixedYZSweep(large)).toThrow(RangeError);
  expect(() => createFixedYZSweep({ ...large, indices: new Uint32Array(large.indices.length) })).not.toThrow();
});

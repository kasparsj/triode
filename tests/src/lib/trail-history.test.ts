import { expect, it } from 'vitest';
import { createTrailHistory } from '../../../src/lib/trail-history.js';

const sample = (x: number) => ({ x, y: -x, z: x / 2, scale: x / 3, age: x / 10 });

it('keeps only the newest samples and reuses slots when it wraps', () => {
  const history = createTrailHistory(3);
  expect(history.size).toBe(0);
  expect(() => history.newestAt(0)).toThrow(RangeError);
  history.append(sample(1));
  const firstSlot = history.newestAt(0);
  history.append(sample(2));
  history.append(sample(3));
  history.append(sample(4));

  expect(history.size).toBe(3);
  expect(history.newestAt(0)).toBe(firstSlot);
  expect([history.newestAt(0), history.newestAt(1), history.newestAt(2)])
    .toEqual([sample(4), sample(3), sample(2)]);
  expect(() => history.newestAt(3)).toThrow(RangeError);
  expect(() => history.newestAt(-1)).toThrow(RangeError);
  expect(() => history.newestAt(0.5)).toThrow(RangeError);
});

it('copies mutable inputs and supports a single-slot history', () => {
  const history = createTrailHistory(1);
  const input = sample(1);
  history.append(input);
  Object.assign(input, sample(3));
  expect(history.newestAt(0)).toEqual(sample(1));
  history.append(input);
  expect(history.size).toBe(1);
  expect(history.newestAt(0)).toEqual(sample(3));
});

it('makes prior-life samples inaccessible after resetting a full history', () => {
  const history = createTrailHistory(3);
  for (const x of [1, 2, 3, 4]) history.append(sample(x));
  const birth = sample(0);
  history.reset(birth);
  Object.assign(birth, sample(9));
  expect(history.size).toBe(1);
  expect(history.newestAt(0)).toEqual(sample(0));
  expect(() => history.newestAt(1)).toThrow(RangeError);
  history.append(sample(5));
  expect(history.size).toBe(2);
  expect([history.newestAt(0), history.newestAt(1)]).toEqual([sample(5), sample(0)]);
  expect(() => history.newestAt(2)).toThrow(RangeError);
});

it('rejects invalid capacities', () => {
  for (const capacity of [0, -1, 1.5, Infinity]) {
    expect(() => createTrailHistory(capacity)).toThrow(RangeError);
  }
});

// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Keep a bounded trail of XYZ, scale and age samples. Writes copy the sample
 * fields into preallocated storage. Reads return a borrowed, read-only view
 * that may be overwritten by a subsequent append or reset.
 */
export function createTrailHistory(capacity) {
  if (!Number.isSafeInteger(capacity) || capacity < 1) {
    throw new RangeError('Trail history capacity must be a positive integer');
  }
  const samples = Array.from({ length: capacity }, () => ({ x: 0, y: 0, z: 0, scale: 0, age: 0 }));
  let newest = capacity - 1;
  let size = 0;

  function append({ x, y, z, scale, age }) {
    newest = (newest + 1) % capacity;
    const sample = samples[newest];
    sample.x = x;
    sample.y = y;
    sample.z = z;
    sample.scale = scale;
    sample.age = age;
    size = Math.min(capacity, size + 1);
  }

  return {
    get size() { return size; },
    append,
    newestAt(offset) {
      if (!Number.isInteger(offset) || offset < 0 || offset >= size) {
        throw new RangeError('Trail history offset is outside the stored samples');
      }
      return samples[(newest - offset + capacity) % capacity];
    },
    reset(sample) {
      newest = capacity - 1;
      size = 0;
      append(sample);
    },
  };
}

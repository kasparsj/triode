// SPDX-License-Identifier: AGPL-3.0-only

const orderedSources = new WeakMap();

function assertCount(value, name, minimum = 1) {
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new RangeError(`${name} must be an integer of at least ${minimum}`);
  }
}

export function pathCoordinates(count = 10, endpoint = true) {
  assertCount(count, 'Path count');
  const coordinates = new Float32Array(count * 3);
  const span = Math.max(1, count - Number(endpoint));
  for (let i = 0; i < count; i++) coordinates[3 * i] = i / span;
  return coordinates;
}

export function createSamples(count, { position, color, endpoint = true } = {}) {
  if (typeof endpoint !== 'boolean') throw new TypeError('samples endpoint must be a boolean');
  const source = Object.freeze({});
  orderedSources.set(source, { coordinates: pathCoordinates(count, endpoint), position, color });
  return source;
}

export function readSamples(source) {
  const samples = orderedSources.get(source);
  if (!samples) throw new TypeError('Expected an ordered source from samples()');
  return samples;
}

export function fieldCoordinates(width = 1, height = 1) {
  assertCount(width, 'PointField width');
  assertCount(height, 'PointField height');
  const coordinates = new Float32Array(width * height * 3);
  for (let i = 0; i < width * height; i++) {
    const offset = 3 * i;
    coordinates[offset] = ((offset + 1) / 3 % width) / width;
    coordinates[offset + 1] = (Math.floor(i / width) + 0.5) / height;
  }
  return coordinates;
}

export function segmentCoordinates(columns = 0, rows = 0) {
  assertCount(columns, 'Segments columns', 0);
  assertCount(rows, 'Segments rows', 0);
  const coordinates = new Float32Array(6 * (columns + rows));
  // Keep the original edge inset and half-cell offsets, including row order
  // when columns and rows are drawn together.
  for (let i = 0; i < columns; i++) {
    const offset = 6 * i;
    const x = ((i + 0.5) % columns) / columns;
    coordinates.set([x, 0.0001, 0, x, 0.9999, 0], offset);
  }
  for (let i = columns; i < columns + rows; i++) {
    const offset = 6 * i;
    const y = ((i + 0.5) % rows) / rows;
    coordinates.set([0.0001, y, 0, 0.9999, y, 0], offset);
  }
  return coordinates;
}

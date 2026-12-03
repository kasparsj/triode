// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Sample an open 3D polyline at equal arc-length intervals, including endpoints.
 * pointAt(i) returns a stable, finite { x, y, z } for each input index. Output
 * contains writable XYZ objects distinct from the input. Supply one scratch
 * distance per input point.
 * Only the first count output slots are valid. A zero-length path yields one
 * point when the input is nonempty.
 */
export function resamplePolyline(pointCount, pointAt, output, distances) {
  if (!Number.isSafeInteger(pointCount) || pointCount < 0 || distances.length < pointCount) {
    throw new RangeError('Scratch distances must cover the input points');
  }
  if (output.length < 2) throw new RangeError('Resampling requires at least two output slots');
  if (pointCount === 0) return { length: 0, count: 0 };

  const first = pointAt(0);
  let previous = first;
  distances[0] = 0;
  for (let i = 1; i < pointCount; i++) {
    const next = pointAt(i);
    const x = next.x - previous.x;
    const y = next.y - previous.y;
    const z = next.z - previous.z;
    distances[i] = distances[i - 1] + Math.sqrt(x * x + y * y + z * z);
    previous = next;
  }

  const last = pointCount - 1;
  const length = distances[last];
  setPoint(output[0], first);
  if (length === 0) return { length, count: 1 };

  let segment = 1;
  const intervals = output.length - 1;
  for (let i = 1; i < intervals; i++) {
    const target = length * i / intervals;
    while (segment < last && distances[segment] < target) segment++;
    const start = distances[segment - 1];
    const span = distances[segment] - start;
    const t = span > 0 ? (target - start) / span : 0;
    const a = pointAt(segment - 1);
    const b = pointAt(segment);
    const point = output[i];
    point.x = a.x + (b.x - a.x) * t;
    point.y = a.y + (b.y - a.y) * t;
    point.z = a.z + (b.z - a.z) * t;
  }
  setPoint(output[intervals], previous);
  return { length, count: output.length };
}

function setPoint(target, source) {
  target.x = source.x;
  target.y = source.y;
  target.z = source.z;
}

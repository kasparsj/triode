import { describe, expect, it } from 'vitest';
import { Line, LineSegments } from 'three';
import { createSignalFactory } from '../../src/graph/index.js';
import { createSignalGrid } from '../../src/tsl/scene-material.js';
import { tslTransforms } from '../../src/tsl/transforms.js';

const generator = createSignalFactory(tslTransforms);

function makeLine(style: string, width: number, height = 1) {
  return createSignalGrid({ generator }, {
    style, width, height, positionSignal: generator.generators.noise(1),
    colorSignal: generator.generators.solid(1), output: undefined,
  });
}

describe('TriodeGrid line topology', () => {
  it('connects each adjacent strip vertex and samples both ends once', () => {
    const strip = makeLine('strip', 3);
    try {
      expect(strip.object).toBeInstanceOf(Line);
      expect(strip.object).not.toBeInstanceOf(LineSegments);
      const positions = strip.object.geometry.getAttribute('position');
      expect(Array.from(positions.array)).toEqual([0, 0, 0, 0.5, 0, 0, 1, 0, 0]);
      expect(positions.count - 1).toBe(2);
    } finally {
      strip.dispose();
    }
  });

  it('emits one finite sample and zero segments for a one-point strip', () => {
    const strip = makeLine('strip', 1);
    try {
      const positions = strip.object.geometry.getAttribute('position');
      expect(Array.from(positions.array)).toEqual([0, 0, 0]);
      expect(positions.count - 1).toBe(0);
    } finally {
      strip.dispose();
    }
  });

  it('retains loop closure and independent line pairs', () => {
    const loop = makeLine('loop', 3);
    const segments = makeLine('lines', 0, 3);
    try {
      expect(loop.object).toBeInstanceOf(Line);
      expect(loop.object).not.toBeInstanceOf(LineSegments);
      const positions = loop.object.geometry.getAttribute('position');
      expect(positions.count).toBe(4);
      expect(positions.getX(1)).toBeCloseTo(1 / 3);
      expect(positions.getX(2)).toBeCloseTo(2 / 3);
      expect(Array.from(positions.array.slice(-3))).toEqual(Array.from(positions.array.slice(0, 3)));
      expect(segments.object).toBeInstanceOf(LineSegments);
      expect(segments.object.geometry.getAttribute('position').count).toBe(6);
    } finally {
      loop.dispose();
      segments.dispose();
    }
  });
});

it.each([[undefined, true], [false, false]])('uses depthTest=%s for points', (depthTest, expected) => {
  const points = createSignalGrid({ generator }, {
    style: 'dots', width: 1, height: 1, positionSignal: generator.generators.noise(1),
    colorSignal: generator.generators.solid(1), output: undefined, depthTest,
  });
  try {
    expect(points.object.material.depthTest).toBe(expected);
  } finally {
    points.dispose();
  }
});

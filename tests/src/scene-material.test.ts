import { describe, expect, it, vi } from 'vitest';
import { DataTexture, Line, LineSegments, RenderTarget } from 'three';
import { vec4 } from 'three/tsl';
import { createSignalFactory } from '../../src/graph/index.js';
import { createSamples, fieldCoordinates, pathCoordinates, readSamples, segmentCoordinates } from '../../src/lib/drawing-samples.js';
import { createDisplacedMaterial, createMaterialTexture, createSignalDrawing } from '../../src/tsl/scene-material.js';
import { tslTransforms } from '../../src/tsl/transforms.js';

const generator = createSignalFactory(tslTransforms);
const position = generator.generators.gradient();
const frame = { time: 0.5, width: 800, height: 600 };

function markerCoordinates(points) {
  let coordinates;
  points.object.material.positionNode.traverse((node) => {
    if (node.attribute?.isInstancedBufferAttribute) coordinates = node.attribute;
  });
  return coordinates;
}

describe('drawing coordinates and connectivity', () => {
  it.each([
    [3, [0, 0, 0, 0.5, 0, 0, 1, 0, 0]],
    [1, [0, 0, 0]],
  ])('samples an open %s-point path with its ends once', (count, expected) => {
    const strip = createSignalDrawing({ generator }, 'path', { coordinates: pathCoordinates(count), position });
    try {
      expect(strip.object).toBeInstanceOf(Line);
      expect(strip.object).not.toBeInstanceOf(LineSegments);
      expect(strip.object.geometry.index).toBeNull();
      const positions = strip.object.geometry.getAttribute('position');
      expect(positions.array).toEqual(new Float32Array(expected));
      expect(positions.count - 1).toBe(count - 1);
    } finally {
      strip.dispose();
    }
  });

  it.each([3, 5])('closes a %s-point shared source without making an extra marker', (count) => {
    const source = createSamples(count, { position, endpoint: false });
    const input = readSamples(source);
    const loop = createSignalDrawing({ generator }, 'path', input, { closed: true });
    const markers = createSignalDrawing({ generator }, 'points', input);
    try {
      expect(loop.object).toBeInstanceOf(Line);
      expect(loop.object.geometry.getAttribute('position').array).toBe(input.coordinates);
      expect(markerCoordinates(markers).array).toBe(input.coordinates);
      expect(loop.object.geometry.getAttribute('position')).not.toBe(markerCoordinates(markers));
      expect(markers.object.count).toBe(count);
      expect(Array.from(loop.object.geometry.index.array))
        .toEqual([...Array.from({ length: count }, (_, i) => i), 0]);
      const coordinates = [...input.coordinates];
      expect(coordinates).toEqual([...Float32Array.from({ length: count * 3 }, (_, i) => i % 3 === 0 ? i / 3 / count : 0)]);
    } finally {
      loop.dispose();
      markers.dispose();
    }
  });

  it('does not resample an explicit source that includes its endpoint', () => {
    const input = readSamples(createSamples(3, { position }));
    const loop = createSignalDrawing({ generator }, 'path', input, { closed: true });
    try {
      expect(Array.from(loop.object.geometry.getAttribute('position').array)).toEqual([0, 0, 0, 0.5, 0, 0, 1, 0, 0]);
      expect(Array.from(loop.object.geometry.index.array)).toEqual([0, 1, 2, 0]);
    } finally {
      loop.dispose();
    }
  });

  it('preserves the rectangular point lattice', () => {
    expect(fieldCoordinates(3, 2)).toEqual(new Float32Array([
      1 / 9, 0.25, 0, 4 / 9, 0.25, 0, 7 / 9, 0.25, 0,
      1 / 9, 0.75, 0, 4 / 9, 0.75, 0, 7 / 9, 0.75, 0,
    ]));
  });

  const columns = [
    0.25, 0.0001, 0, 0.25, 0.9999, 0,
    0.75, 0.0001, 0, 0.75, 0.9999, 0,
  ];
  const firstRow = [0.0001, 1 / 6, 0, 0.9999, 1 / 6, 0];
  const secondRow = [0.0001, 0.5, 0, 0.9999, 0.5, 0];
  const thirdRow = [0.0001, 5 / 6, 0, 0.9999, 5 / 6, 0];
  it.each([
    [2, 0, columns],
    [0, 3, [...firstRow, ...secondRow, ...thirdRow]],
    [2, 3, [...columns, ...thirdRow, ...firstRow, ...secondRow]],
  ])('preserves independent endpoint pairs for %s columns and %s rows', (width, height, expected) => {
    const segments = createSignalDrawing({ generator }, 'segments', {
      coordinates: segmentCoordinates(width, height), position,
    });
    try {
      expect(segments.object).toBeInstanceOf(LineSegments);
      expect(segments.object.geometry.getAttribute('position').array).toEqual(new Float32Array(expected));
    } finally {
      segments.dispose();
    }
  });
});

it.each([[undefined, true], [false, false]])('uses depthTest=%s for points', (depthTest, expected) => {
  const points = createSignalDrawing({ generator }, 'points', {
    coordinates: fieldCoordinates(), position,
  }, { depthTest });
  try {
    expect(points.object.material.depthTest).toBe(expected);
  } finally {
    points.dispose();
  }
});

it('keeps callable point colors and size scales alongside signal ownership observation', () => {
  const observed: string[] = [];
  const color = vi.fn(coordinates => vec4(coordinates, 0, 1));
  const points = createSignalDrawing({ generator }, 'points', {
    coordinates: fieldCoordinates(), position, color,
  }, {
    size: generator.generators.solid(1), sizeScale: 2, depthTest: false,
    observeSignal(graph, registry) {
      expect(registry).toBe(generator.registry);
      observed.push(graph.operations[0].name);
    },
  });
  try {
    expect(color).toHaveBeenCalledTimes(1);
    expect(observed).toEqual(['gradient', 'solid']);
    expect(points.object.material.depthTest).toBe(false);
    expect(points.object.material.sizeNode.bNode.value).toBe(2);
  } finally {
    points.dispose();
  }
});

it('keeps signal updates and disposal local to each consumer of the same source', () => {
  const live = vi.fn(({ time }) => time);
  const input = readSamples(createSamples(3, {
    position: position.add(generator.generators.solid(live, 0, 0)), color: generator.generators.solid(1),
  }));
  const observePath = vi.fn();
  const observePoints = vi.fn();
  const loop = createSignalDrawing({ generator }, 'path', input, { observeSignal: observePath });
  const points = createSignalDrawing({ generator }, 'points', input, { observeSignal: observePoints, shape: 'square' });
  const disposePath = vi.fn();
  const disposeMarkers = vi.fn();
  const disposeMarkerCoordinates = vi.fn();
  loop.object.geometry.addEventListener('dispose', disposePath);
  points.object.material.addEventListener('dispose', disposeMarkers);
  markerCoordinates(points).addEventListener('dispose', disposeMarkerCoordinates);
  try {
    expect(observePath).toHaveBeenCalledTimes(2);
    expect(observePoints).toHaveBeenCalledTimes(2);
    expect(points.object.material.alphaTest).toBe(0);
    loop.update(frame);
    points.update(frame);
    expect(live).toHaveBeenCalledTimes(2);
    loop.dispose();
    expect(disposePath).toHaveBeenCalledTimes(1);
    expect(disposeMarkers).not.toHaveBeenCalled();
    expect(disposeMarkerCoordinates).not.toHaveBeenCalled();
    points.update(frame);
    expect(live).toHaveBeenCalledTimes(3);
  } finally {
    points.dispose();
  }
  expect(disposeMarkers).toHaveBeenCalledTimes(1);
  expect(disposeMarkerCoordinates).toHaveBeenCalledTimes(1);
});

it('refreshes a live material sample while retaining its UV mapping', () => {
  const first = new RenderTarget(2, 2);
  const resized = new RenderTarget(4, 8);
  const data = new DataTexture();
  let current = first.texture;
  const source = { getTexture: () => current };
  try {
    const { node, update } = createMaterialTexture(source);
    const originalUV = node.uvNode;
    expect(node.value).toBe(first.texture);
    expect(node.updateMatrix).toBe(false);
    expect(originalUV.nodes[1]).toMatchObject({ method: 'oneMinus' });
    expect(createMaterialTexture(source, { flipY: false }).node.uvNode.nodes[1]).toMatchObject({ components: 'y' });
    expect(createMaterialTexture(data).node.uvNode.nodes[1]).toMatchObject({ components: 'y' });

    current = resized.texture;
    update();
    expect(node.value).toBe(resized.texture);
    expect(node.uvNode).toBe(originalUV);
  } finally {
    first.dispose();
    resized.dispose();
    data.dispose();
  }
});

it('samples live height and color textures independently', () => {
  const heightTarget = new RenderTarget(2, 2);
  const colorTarget = new RenderTarget(2, 2);
  const heightNext = new RenderTarget(2, 2);
  const colorNext = new RenderTarget(2, 2);
  let height = heightTarget.texture;
  let color = colorTarget.texture;
  const source = { getTexture: () => height };
  const paint = { getTexture: () => color };
  const unpainted = createDisplacedMaterial(source, 1, true, undefined, true);
  const { material, update } = createDisplacedMaterial(source, 1, false, paint);
  function readTextures(node) {
    const textures = new Set();
    node.traverse((child) => { if (child.isTextureNode) textures.add(child.value); });
    return [...textures];
  }
  try {
    expect(unpainted.material.colorNode).toBeNull();
    expect(unpainted.material.wireframe).toBe(true);
    expect(unpainted.material.flatShading).toBe(true);
    expect(readTextures(material.positionNode)).toEqual([height]);
    expect(readTextures(material.colorNode)).toEqual([color]);
    height = heightNext.texture;
    color = colorNext.texture;
    update();
    expect(readTextures(material.positionNode)).toEqual([heightNext.texture]);
    expect(readTextures(material.colorNode)).toEqual([colorNext.texture]);
  } finally {
    unpainted.material.dispose();
    material.dispose();
    for (const target of [heightTarget, colorTarget, heightNext, colorNext]) target.dispose();
  }
});

it('rejects invalid displacement inputs without substituting a texture', () => {
  const target = new RenderTarget(2, 2);
  try {
    expect(() => createDisplacedMaterial(undefined, 1, false)).toThrow(/source must be a texture or output/);
    expect(() => createDisplacedMaterial(target, 1, false, 123)).toThrow(/color must be a texture or output/);
  } finally {
    target.dispose();
  }
});

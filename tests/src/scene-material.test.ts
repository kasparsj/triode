import { describe, expect, it } from 'vitest';
import { Line, LineSegments, RenderTarget } from 'three';
import { vec4 } from 'three/tsl';
import { createSignalFactory } from '../../src/graph/index.js';
import { createDisplacedMaterial, createSignalGrid } from '../../src/tsl/scene-material.js';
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

it('keeps callable point colors and size scales alongside signal ownership observation', () => {
  const observed: string[] = [];
  let colorCalls = 0;
  const points = createSignalGrid({ generator }, {
    style: 'dots', width: 1, height: 1, positionSignal: generator.generators.noise(1),
    size: generator.generators.solid(1), sizeScale: 2, output: undefined, depthTest: false,
    colorSignal(coordinates) {
      colorCalls++;
      return vec4(coordinates, 0, 1);
    },
    observeSignal(graph, registry) {
      expect(registry).toBe(generator.registry);
      observed.push(graph.operations[0].name);
    },
  });
  try {
    expect(colorCalls).toBe(1);
    expect(observed).toEqual(['noise', 'solid']);
    expect(points.object.material.depthTest).toBe(false);
    expect(points.object.material.sizeNode.bNode.value).toBe(2);
  } finally {
    points.dispose();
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

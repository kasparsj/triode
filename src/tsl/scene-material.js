// SPDX-License-Identifier: AGPL-3.0-only
import {
  BufferGeometry, Float32BufferAttribute, InstancedBufferAttribute, Line, LineSegments,
  NoBlending, Sprite,
} from 'three';
import { LineBasicNodeMaterial, MeshBasicNodeMaterial, MeshPhongNodeMaterial, PointsNodeMaterial } from 'three/webgpu';
import { attribute, instancedBufferAttribute, normalLocal, positionLocal, smoothstep, texture, uv, varying, vec2, vec3, vec4 } from 'three/tsl';
import { GridGeometry } from '../lib/GridGeometry.js';
import { resolveTexture } from '../output.js';
import { Signal } from '../graph/index.js';
import { asColor, compileSignal, samplerColor } from './signal-node.js';

function bindSignal(runtime, signal, coordinates, output, observeSignal) {
  const graph = signal.toGraph();
  const registry = signal.factory?.registry ?? runtime.generator.registry;
  observeSignal?.(graph, registry);
  return compileSignal(graph, registry, {
    resolveTexture, coordinates, previousOutput: output,
  });
}

export function createHydraMaterial(runtime, signal, { lighting, output, observeSignal } = {}) {
  const compiled = bindSignal(runtime, signal, uv(), output, observeSignal);
  const color = asColor(compiled);
  const Material = lighting === 'phong' ? MeshPhongNodeMaterial : MeshBasicNodeMaterial;
  const material = new Material({ depthTest: true, blending: NoBlending, toneMapped: false });
  material.colorNode = color.rgb;
  material.opacityNode = color.a;
  return { material, update: compiled.update };
}

function displacementTexture(source, input) {
  const image = source?.getTexture?.() ?? source?.texture ?? source;
  if (!image?.isTexture) throw new TypeError(`DisplacedMaterial ${input} must be a texture or output`);
  return image;
}

function materialTexture(source, input) {
  const image = displacementTexture(source, input);
  const coordinates = uv();
  const y = image.isRenderTargetTexture || image.isFramebufferTexture ? coordinates.y.oneMinus() : coordinates.y;
  return texture(image, vec2(coordinates.x, y)).setUpdateMatrix(false);
}

export function createDisplacedMaterial(source, amount, wireframe, color, flatShading = false) {
  const height = materialTexture(source, 'source');
  const paint = color == null ? null : materialTexture(color, 'color');
  const material = new MeshPhongNodeMaterial({ wireframe: Boolean(wireframe), flatShading });
  material.positionNode = positionLocal.add(normalLocal.normalize().mul(height.x.mul(amount)));
  if (paint) material.colorNode = samplerColor(paint, paint.value.format).rgb;
  return {
    material,
    update() {
      height.value = displacementTexture(source, 'source');
      if (paint) paint.value = displacementTexture(color, 'color');
    },
  };
}

function closeLoop(position) {
  const closed = new Float32Array(position.array.length + 3);
  closed.set(position.array);
  closed.set(position.array.subarray(0, 3), position.array.length);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(closed, 3));
  return geometry;
}

export function createSignalGrid(runtime, {
  style, width, height, positionSignal, size = 1, sizeScale = 1, colorSignal, output, depthTest = true, observeSignal,
}) {
  const points = style === 'dots' || style === 'squares';
  const continuous = style === 'loop' || style === 'strip';
  let primitive = points ? 'points' : 'lines';
  if (continuous) primitive = style === 'loop' ? 'lineloop' : 'linestrip';
  const grid = new GridGeometry(primitive, width, height);
  let geometry = grid;
  if (style === 'loop') {
    geometry = closeLoop(grid.getAttribute('position'));
    grid.dispose();
  }
  const input = geometry.getAttribute('position');
  const coordinates = points
    ? instancedBufferAttribute(new InstancedBufferAttribute(input.array, 3)).xy
    : attribute('position', 'vec3').xy;
  const position = bindSignal(runtime, positionSignal, coordinates, output, observeSignal);
  const color = typeof colorSignal === 'function' ? null : bindSignal(runtime, colorSignal, coordinates, output, observeSignal);
  const sizeSignal = size instanceof Signal ? bindSignal(runtime, size, coordinates, output, observeSignal) : null;
  const pos = asColor(position).rgb;
  const rgba = varying(color ? asColor(color) : vec4(colorSignal(coordinates)));
  const material = points
    ? new PointsNodeMaterial({ sizeAttenuation: false, alphaToCoverage: false, depthTest })
    : new LineBasicNodeMaterial();
  material.positionNode = vec3(pos.xy.mul(2).sub(1), pos.z);
  material.colorNode = rgba.rgb;
  material.opacityNode = rgba.a;
  material.toneMapped = false;
  let object;
  if (points) {
    material.sizeNode = (sizeSignal ? asColor(sizeSignal).x : vec3(size).x).mul(sizeScale);
    if (style === 'dots') {
      material.opacityNode = rgba.a.mul(smoothstep(0.45, 0.5, uv().sub(0.5).length()).oneMinus());
      material.alphaTest = 0.005;
    }
    object = new Sprite(material);
    object.count = input.count;
  } else {
    object = continuous ? new Line(geometry, material) : new LineSegments(geometry, material);
  }
  object.frustumCulled = false;
  return {
    object,
    update(frame) { position.update(frame); color?.update(frame); sizeSignal?.update(frame); },
    dispose() { material.dispose(); geometry.dispose(); },
  };
}

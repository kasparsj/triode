// SPDX-License-Identifier: AGPL-3.0-only
import {
  BufferGeometry, Float32BufferAttribute, InstancedBufferAttribute, LineSegments,
  NoBlending, Sprite,
} from 'three';
import { LineBasicNodeMaterial, MeshBasicNodeMaterial, MeshPhongNodeMaterial, PointsNodeMaterial } from 'three/webgpu';
import { attribute, instancedBufferAttribute, normalLocal, positionLocal, smoothstep, texture, uv, varying, vec2, vec3 } from 'three/tsl';
import { GridGeometry } from '../lib/GridGeometry.js';
import { resolveTexture } from '../output.js';
import { Signal } from '../graph/index.js';
import { asColor, compileSignal } from './signal-node.js';

function bindSignal(runtime, signal, coordinates, output, registry = runtime.generator.registry) {
  return compileSignal(signal.toGraph(), signal.factory?.registry ?? registry, {
    resolveTexture, coordinates, previousOutput: output,
  });
}

export function createHydraMaterial(runtime, signal, { lighting, output } = {}) {
  const compiled = bindSignal(runtime, signal, uv(), output);
  const color = asColor(compiled);
  const Material = lighting === 'phong' ? MeshPhongNodeMaterial : MeshBasicNodeMaterial;
  const material = new Material({ depthTest: true, blending: NoBlending, toneMapped: false });
  material.colorNode = color.rgb;
  material.opacityNode = color.a;
  return { material, update: compiled.update };
}

export function createDisplacedMaterial(source, amount, wireframe) {
  const material = new MeshPhongNodeMaterial({ wireframe: Boolean(wireframe) });
  const coordinates = uv();
  const height = texture(source.getTexture(), vec2(coordinates.x, coordinates.y.oneMinus()))
    .setUpdateMatrix(false);
  material.positionNode = positionLocal.add(normalLocal.normalize().mul(height.x.mul(amount)));
  return { material, update() { height.value = source.getTexture(); } };
}

function closeLoop(position) {
  const closed = new Float32Array(position.count * 6);
  for (let i = 0; i < position.count; i++) {
    const next = (i + 1) % position.count;
    closed.set(position.array.subarray(i * 3, i * 3 + 3), i * 6);
    closed.set(position.array.subarray(next * 3, next * 3 + 3), i * 6 + 3);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(closed, 3));
  return geometry;
}

export function createSignalGrid(runtime, { style, width, height, positionSignal, size = 1, colorSignal, output }) {
  const points = style === 'dots' || style === 'squares';
  const primitive = points ? 'points' : style === 'loop' ? 'lineloop' : 'lines';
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
  const position = bindSignal(runtime, positionSignal, coordinates, output);
  const color = bindSignal(runtime, colorSignal, coordinates, output);
  const sizeSignal = size instanceof Signal ? bindSignal(runtime, size, coordinates, output) : null;
  const pos = asColor(position).rgb;
  const rgba = varying(asColor(color));
  const material = points
    ? new PointsNodeMaterial({ sizeAttenuation: false, alphaToCoverage: false })
    : new LineBasicNodeMaterial();
  material.positionNode = vec3(pos.xy.mul(2).sub(1), pos.z);
  material.colorNode = rgba.rgb;
  material.opacityNode = rgba.a;
  material.toneMapped = false;
  let object;
  if (points) {
    material.sizeNode = sizeSignal ? asColor(sizeSignal).x : vec3(size).x;
    if (style === 'dots') {
      material.opacityNode = rgba.a.mul(smoothstep(0.45, 0.5, uv().sub(0.5).length()).oneMinus());
      material.alphaTest = 0.005;
    }
    object = new Sprite(material);
    object.count = input.count;
  } else {
    object = new LineSegments(geometry, material);
  }
  object.frustumCulled = false;
  return {
    object,
    update(frame) { position.update(frame); color.update(frame); sizeSignal?.update(frame); },
    dispose() { material.dispose(); geometry.dispose(); },
  };
}

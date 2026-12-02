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

function readDisplacementTexture(source, input) {
  const resolved = source?.getTexture?.() ?? source;
  if (!resolved?.isTexture) throw new TypeError(`DisplacedMaterial ${input} expects an output or texture`);
  return resolved;
}

export function createDisplacedMaterial(source, amount, wireframe, colorSource, flatShading = false) {
  const coordinates = vec2(uv().x, uv().y.oneMinus());
  const height = texture(readDisplacementTexture(source, 'source'), coordinates).setUpdateMatrix(false);
  const color = colorSource === undefined
    ? null
    : texture(readDisplacementTexture(colorSource, 'colorSource'), coordinates).setUpdateMatrix(false);
  const material = new MeshPhongNodeMaterial({ wireframe: Boolean(wireframe), flatShading });
  if (color) material.colorNode = color.rgb;
  material.positionNode = positionLocal.add(normalLocal.normalize().mul(height.x.mul(amount)));
  return {
    material,
    update() {
      height.value = readDisplacementTexture(source, 'source');
      if (color) color.value = readDisplacementTexture(colorSource, 'colorSource');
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

export function createSignalGrid(runtime, { style, width, height, positionSignal, size = 1, sizeScale = 1, colorSignal, output }) {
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
  const color = typeof colorSignal === 'function' ? null : bindSignal(runtime, colorSignal, coordinates, output);
  const sizeSignal = size instanceof Signal ? bindSignal(runtime, size, coordinates, output) : null;
  const pos = asColor(position).rgb;
  const rgba = varying(color ? asColor(color) : vec4(colorSignal(coordinates)));
  const material = points
    ? new PointsNodeMaterial({ sizeAttenuation: false, alphaToCoverage: false })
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
    object = style === 'loop' ? new Line(geometry, material) : new LineSegments(geometry, material);
  }
  object.frustumCulled = false;
  return {
    object,
    update(frame) { position.update(frame); color?.update(frame); sizeSignal?.update(frame); },
    dispose() { material.dispose(); geometry.dispose(); },
  };
}

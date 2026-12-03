// SPDX-License-Identifier: AGPL-3.0-only
import {
  BufferAttribute, BufferGeometry, InstancedBufferAttribute, Line, LineSegments,
  NoBlending, Sprite,
} from 'three';
import { LineBasicNodeMaterial, MeshBasicNodeMaterial, MeshPhongNodeMaterial, PointsNodeMaterial } from 'three/webgpu';
import { attribute, instancedBufferAttribute, normalLocal, positionLocal, smoothstep, texture, uv, varying, vec2, vec3, vec4 } from 'three/tsl';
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

export function createMaterialTexture(source, { label = 'Texture source', flipY } = {}) {
  const read = view => {
    const image = resolveTexture(source, view, null);
    if (!image?.isTexture) throw new TypeError(`${label} must be a texture or output`);
    return image;
  };
  const image = read();
  const coordinates = uv();
  const invertV = flipY ?? (image.isRenderTargetTexture || image.isFramebufferTexture);
  const y = invertV ? coordinates.y.oneMinus() : coordinates.y;
  const node = texture(image, vec2(coordinates.x, y)).setUpdateMatrix(false);
  return { node, update(_, view) { node.value = read(view); } };
}

export function createDisplacedMaterial(source, amount, wireframe, color, flatShading = false) {
  const height = createMaterialTexture(source, { label: 'DisplacedMaterial source' });
  const paint = color == null ? null : createMaterialTexture(color, { label: 'DisplacedMaterial color' });
  const material = new MeshPhongNodeMaterial({ wireframe: Boolean(wireframe), flatShading });
  material.positionNode = positionLocal.add(normalLocal.normalize().mul(height.node.x.mul(amount)));
  if (paint) material.colorNode = samplerColor(paint.node, paint.node.value.format).rgb;
  return {
    material,
    update(frame, view) {
      height.update(frame, view);
      paint?.update(frame, view);
    },
  };
}

export function createSignalDrawing(runtime, kind, { coordinates, position, color }, {
  closed = false, shape = 'dot', size = 1, sizeScale = 1, output, depthTest = true, observeSignal,
} = {}) {
  if (!(position instanceof Signal)) throw new TypeError('Drawing expects a position signal');
  const points = kind === 'points';
  if (points && shape !== 'dot' && shape !== 'square') {
    throw new TypeError('PointField shape must be "dot" or "square"');
  }
  const input = points
    ? new InstancedBufferAttribute(coordinates, 3)
    : new BufferAttribute(coordinates, 3);
  const st = points ? instancedBufferAttribute(input).xy : attribute('position', 'vec3').xy;
  const bind = (signal) => bindSignal(runtime, signal, st, output, observeSignal);
  const displacement = bind(position);
  const paint = color instanceof Signal ? bind(color) : null;
  if (color !== undefined && !paint && typeof color !== 'function') {
    throw new TypeError('Drawing color must be a signal or TSL callback');
  }
  const sizeSignal = points && size instanceof Signal ? bind(size) : null;
  const pos = asColor(displacement).rgb;
  const rgba = varying(paint ? asColor(paint) : vec4(color === undefined ? 1 : color(st)));
  const material = points
    ? new PointsNodeMaterial({ sizeAttenuation: false, alphaToCoverage: false, depthTest })
    : new LineBasicNodeMaterial();
  material.positionNode = vec3(pos.xy.mul(2).sub(1), pos.z);
  material.colorNode = rgba.rgb;
  material.opacityNode = rgba.a;
  material.toneMapped = false;
  let geometry;
  let object;
  if (points) {
    material.sizeNode = (sizeSignal ? asColor(sizeSignal).x : vec3(size).x).mul(sizeScale);
    if (shape === 'dot') {
      material.opacityNode = rgba.a.mul(smoothstep(0.45, 0.5, uv().sub(0.5).length()).oneMinus());
      material.alphaTest = 0.005;
    }
    object = new Sprite(material);
    object.count = input.count;
  } else {
    geometry = new BufferGeometry().setAttribute('position', input);
    if (kind === 'path' && closed) {
      geometry.setIndex(Array.from({ length: input.count + 1 }, (_, i) => i % input.count));
    }
    object = kind === 'path' ? new Line(geometry, material) : new LineSegments(geometry, material);
  }
  object.frustumCulled = false;
  return {
    object,
    update(frame, view) {
      displacement.update(frame, view);
      paint?.update(frame, view);
      sizeSignal?.update(frame, view);
    },
    dispose() {
      material.dispose();
      if (geometry) geometry.dispose();
      else input.dispose();
    },
  };
}

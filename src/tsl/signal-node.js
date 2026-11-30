// SPDX-License-Identifier: AGPL-3.0-only
import { Vector2, Vector3, Vector4 } from 'three';
import { float, texture, uniform, vec2, vec3, vec4 } from 'three/tsl';
import arrayUtils from '../lib/array-utils.js';
import { signalGraphVersion } from '../graph/signal.js';

const vector = { vec2, vec3, vec4 };
const Vector = { vec2: Vector2, vec3: Vector3, vec4: Vector4 };

function convert(node, type) {
  if (type === 'float') return float(node);
  return vector[type]?.(node) ?? node;
}

function literal(type, value, fallback) {
  if (type === 'float') {
    const number = typeof value === 'string' && value.trim() ? Number(value) : value;
    return typeof number === 'number' && Number.isFinite(number) ? number : (fallback ?? 0);
  }
  if (type in vector) {
    const length = Number(type.at(-1));
    if (value?.toArray) return value.toArray().slice(0, length);
    if (typeof value === 'number') return Array(length).fill(value);
    const data = value ?? fallback ?? [];
    return Array.from({ length }, (_, index) => data[index] ?? (index === 3 ? 1 : 0));
  }
  return value;
}

function assignUniform(node, value) {
  if (Array.isArray(value)) node.value.fromArray(value);
  else node.value = value;
}

export function compileSignal(graph, registry, { resolveTexture, coordinates }) {
  const updates = [];
  const textureNodes = new Map();
  function sample(reference) {
    if (!textureNodes.has(reference)) {
      const base = texture(resolveTexture(reference)).setUpdateMatrix(false);
      textureNodes.set(reference, base);
      updates.push(() => { base.value = resolveTexture(reference); });
    }
    return st => textureNodes.get(reference).sample(vec2(st.x, st.y.oneMinus()));
  }

  function build(signal) {
    if (signal.version !== signalGraphVersion) throw new TypeError('Unsupported signal graph version');
    let expression;
    for (const operation of signal.operations) {
      const { name, type, inputs } = operation;
      const definition = registry.get(name);
      if (typeof definition?.node !== 'function') throw new TypeError(`No TSL implementation for ${name}`);
      const previous = expression;
      const argumentsFor = inputs.map(({ type: argType, value }) => {
        if (value.kind === 'texture') {
          const lookup = sample(value.reference);
          return () => lookup;
        }
        if (value.kind === 'signal') {
          const subexpression = build(value.graph);
          return (st, frame) => convert(subexpression(st, frame), argType);
        }
        if (value.kind === 'dynamic' || value.kind === 'sequence') {
          const fallback = literal(argType, value.fallback);
          const node = uniform(Array.isArray(fallback) ? new Vector[argType](...fallback) : fallback, argType);
          const get = value.kind === 'dynamic'
            ? value.evaluate
            : arrayUtils.getValue(Object.assign(value.values.slice(), value.settings));
          updates.push(frame => assignUniform(node, literal(argType, get(frame), fallback)));
          return () => node;
        }
        const constant = literal(argType, value.value);
        const node = Array.isArray(constant) ? vector[argType](...constant) : convert(constant, argType);
        return () => node;
      });
      const args = (st, frame) => argumentsFor.map(fn => fn(st, frame));
      const call = (frame, ...nodes) => definition.node(...nodes, frame);
      if (type === 'src') expression = (st, frame) => call(frame, st, ...args(st, frame));
      else if (type === 'coord' || (type === 'genType' && !previous)) {
        expression = (st, frame) => {
          const transformed = call(frame, st, ...args(st, frame));
          return previous ? previous(transformed, frame) : transformed;
        };
      } else if (type === 'combineCoord') {
        expression = (st, frame) => previous(call(frame, st, ...args(st, frame)), frame);
      } else {
        expression = (st, frame) => call(frame, previous(st, frame), ...args(st, frame));
      }
    }
    if (!expression) throw new TypeError('Cannot compile an empty signal');
    return (st, frame) => {
      const result = expression(st, frame);
      return signal.swizzle ? result[signal.swizzle] : result;
    };
  }

  const clock = uniform(0);
  const resolution = uniform(new Vector2(1, 1));
  updates.push(frame => {
    clock.value = frame.time;
    resolution.value.set(frame.width, frame.height);
  });
  const node = build(graph)(coordinates, { time: clock, resolution });
  return { node, update: frame => updates.forEach(update => update(frame)) };
}

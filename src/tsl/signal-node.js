// SPDX-License-Identifier: AGPL-3.0-only
import { RedFormat, RedIntegerFormat, RGFormat, RGIntegerFormat, RGBFormat, Vector2, Vector3, Vector4 } from 'three';
import { float, int, texture, uniform, vec2, vec3, vec4 } from 'three/tsl';
import arrayUtils from '../lib/array-utils.js';
import { signalGraphVersion } from '../graph/signal.js';

const vector = { vec2, vec3, vec4 };
const Vector = { vec2: Vector2, vec3: Vector3, vec4: Vector4 };
const signalNodeReaders = new WeakMap();

export function observeSignalNodes(graph, read) {
  signalNodeReaders.set(graph, read);
}

function convert(node, type, actual = type, alpha = 0) {
  if (type === 'int') return int(actual === 'int' || actual === 'float' ? node : node.x);
  if (type === 'float') return float(actual === 'float' ? node : node.x);
  if (type === 'vec4') {
    if (actual === 'float') return vec4(node, 0, 0, alpha);
    if (actual === 'vec2') return vec4(node, 0, alpha);
    if (actual === 'vec3') return vec4(node, alpha);
  }
  if (type === 'vec3' && actual === 'vec2') return vec3(node, 0);
  return vector[type]?.(node) ?? node;
}

export function asColor({ node, type }) {
  return convert(node, 'vec4', type, 1);
}

export function samplerColor(node, format) {
  // TSL uses the texture's component count. Hydra sampler2D reads RGBA.
  if (format === RedFormat || format === RedIntegerFormat) return vec4(node.x, 0, 0, 1);
  if (format === RGFormat || format === RGIntegerFormat) return vec4(node.xy, 0, 1);
  if (format === RGBFormat) return vec4(node.xyz, 1);
  return node;
}

function literal(type, value, fallback) {
  if (type === 'float' || type === 'int') {
    const number = typeof value === 'string' && value.trim() ? Number(value) : value;
    const valid = typeof number === 'number' && Number.isFinite(number) ? number : (fallback ?? 0);
    return type === 'int' ? Math.trunc(valid) : valid;
  }
  if (type in vector) {
    const length = Number(type.at(-1));
    if (value?.toArray) return value.toArray().slice(0, length);
    if (typeof value === 'number') return Array(length).fill(value);
    const data = value ?? fallback ?? [];
    return Array.from({ length }, (_, index) => literal('float', data[index], Array.isArray(fallback) ? fallback[index] : fallback));
  }
  return value;
}

function assignUniform(node, value) {
  if (Array.isArray(value)) node.value.fromArray(value);
  else node.value = value;
}

export function compileSignal(graph, registry, {
  resolveTexture, coordinates, previousOutput, transformPrevious, frame: hostFrame, sampleReference, resolveConstant,
}) {
  const readNode = signalNodeReaders.get(graph);
  const updates = [];
  const textureNodes = new Map();
  function sampleTexture(reference) {
    if (!resolveTexture) throw new TypeError('Signal texture references require a sampler binding');
    if (!textureNodes.has(reference)) {
      const base = texture(resolveTexture(reference)).setUpdateMatrix(false);
      textureNodes.set(reference, base);
      updates.push(() => { base.value = resolveTexture(reference); });
    }
    const base = textureNodes.get(reference);
    const { format, isRenderTargetTexture, isFramebufferTexture } = base.value;
    return st => {
      const uv = vec2(st.x, isRenderTargetTexture || isFramebufferTexture ? st.y.oneMinus() : st.y);
      const color = samplerColor(base.sample(uv), format);
      return reference === previousOutput && transformPrevious ? transformPrevious(color) : color;
    };
  }
  const sample = sampleReference ?? sampleTexture;
  const requireRuntime = () => {
    if (hostFrame) throw new TypeError('Dynamic signal inputs require runtime uniform updates');
  };

  function build(signal) {
    if (signal.version !== signalGraphVersion) throw new TypeError('Unsupported signal graph version');
    let expression;
    let resultType;
    for (const operation of signal.operations) {
      const { name, type, inputs } = operation;
      const definition = registry.get(name);
      const implementation = typeof definition?.node === 'function' ? definition.node : definition?.node?.[type];
      if (typeof implementation !== 'function') throw new TypeError(`No TSL implementation for ${name}`);
      const previous = expression;
      const previousType = resultType;
      const argumentsFor = inputs.map(({ type: argType, value }) => {
        if (value.kind === 'texture') {
          const lookup = sample(value.reference);
          return argType === 'sampler2D' || argType === 'sampler2DArray'
            ? () => lookup
            : st => convert(lookup(st), argType, 'vec4');
        }
        if (value.kind === 'signal') {
          const nested = build(value.graph);
          return (st, frame) => convert(nested.expression(st, frame), argType, nested.type);
        }
        if (value.kind === 'dynamic' || value.kind === 'sequence') {
          requireRuntime();
          const fallback = literal(argType, value.fallback);
          const node = uniform(Array.isArray(fallback) ? new Vector[argType](...fallback) : fallback, argType);
          const get = value.kind === 'dynamic'
            ? value.evaluate
            : arrayUtils.getValue(Object.assign(value.values.slice(), value.settings));
          updates.push(frame => {
            let value;
            try { value = get(frame); }
            catch (error) { console.warn('[triode] dynamic input failed', error); }
            assignUniform(node, literal(argType, value, fallback));
          });
          return () => node;
        }
        if (argType in vector && Array.isArray(value.value) &&
            value.value.some(item => typeof item === 'function' || Array.isArray(item))) {
          requireRuntime();
          const components = value.value.map(item => Array.isArray(item) ? arrayUtils.getValue(item) : item);
          const initial = literal(argType, value.value);
          const node = uniform(new Vector[argType](...initial), argType);
          updates.push(frame => {
            const next = components.map((component, index) => {
              try { return typeof component === 'function' ? component(frame) : component; }
              catch (error) { console.warn('[triode] dynamic input failed', error); return initial[index]; }
            });
            assignUniform(node, literal(argType, next, initial));
          });
          return () => node;
        }
        const bound = resolveConstant?.(value.value, argType);
        if (bound !== undefined) return () => bound;
        const constant = literal(argType, value.value);
        const node = Array.isArray(constant) ? vector[argType](...constant) : convert(constant, argType);
        return () => node;
      });
      const args = (st, frame) => argumentsFor.map(fn => fn(st, frame));
      const call = (frame, ...nodes) => {
        const node = implementation(...nodes, frame);
        readNode?.(definition, node);
        return node;
      };
      const typeOfOperation = definition.returnType ?? (type === 'coord' || type === 'combineCoord' ? 'vec2' : name === 'sum' ? 'float' : 'vec4');
      resultType = (type === 'coord' || type === 'combineCoord') && previous ? previousType : typeOfOperation;
      if (type === 'src') expression = (st, frame) => call(frame, st, ...args(st, frame));
      else if (type === 'coord') {
        expression = (st, frame) => {
          const transformed = call(frame, st, ...args(st, frame));
          return previous ? previous(transformed, frame) : transformed;
        };
      } else if (type === 'combineCoord') {
        expression = (st, frame) => previous(call(frame, st, ...args(st, frame)), frame);
      } else {
        expression = (st, frame) => call(frame, convert(previous(st, frame), 'vec4', previousType, 1), ...args(st, frame));
      }
    }
    if (!expression) throw new TypeError('Cannot compile an empty signal');
    return {
      expression(st, frame) {
        const result = expression(st, frame);
        return signal.swizzle ? result[signal.swizzle] : result;
      },
      type: signal.swizzle ? (signal.swizzle.length === 1 ? 'float' : `vec${signal.swizzle.length}`) : resultType,
    };
  }

  let frame = hostFrame;
  if (!frame) {
    const time = uniform(0);
    const resolution = uniform(new Vector2(1, 1));
    updates.push(current => {
      time.value = current.time;
      resolution.value.set(current.width, current.height);
    });
    frame = { time, resolution };
  }
  const expression = build(graph);
  const hasPreviousOutput = sampleReference ? previousOutput != null : Boolean(previousOutput);
  const previous = graph.operations.some(operation => operation.name === 'prev') || hasPreviousOutput
    ? sample(previousOutput) : undefined;
  const node = expression.expression(coordinates, { ...frame, previous });
  return { node, type: expression.type, update: frame => updates.forEach(update => update(frame)) };
}

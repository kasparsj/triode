// SPDX-License-Identifier: AGPL-3.0-only
import { withCombineOperand } from './definitions.js';

export const signalGraphVersion = 1;
const identityTextureReference = value => value;

export class Signal {
  constructor(definition, args, factory) {
    this.factory = factory;
    this.steps = [{ definition, args }];
    this.swizzle = null;
    this.options = {};
  }

  append(definition, args) {
    this.steps.push({ definition, args });
    return this;
  }

  toGraph() {
    return buildGraph(this, new Set());
  }

  _prepareOutput(destination, options) {
    const normalized = normalizeOutput(destination, options);
    const output = normalized.output ?? this.factory.defaultOutput;
    if (!output?.prepareGraph) throw new TypeError('out() requires an output from this host');
    return { output, graph: output.prepareGraph(this.toGraph(), { ...this.options, ...normalized.options }, this.factory.registry) };
  }

  out(destination, options) {
    const normalized = normalizeOutput(destination, options);
    const output = normalized.output ?? this.factory.defaultOutput;
    if (!output?.setGraph) throw new TypeError('out() requires an output from this host');
    output.setGraph(this.toGraph(), { ...this.options, ...normalized.options }, this.factory.registry);
    this.output = output;
    return this;
  }

  render(destination, options) {
    return this.out(destination, options);
  }

  tex(destination, options) {
    const normalized = normalizeOutput(destination, options);
    const output = normalized.output ?? this.output ?? this.factory.defaultOutput;
    if (!output?.renderTexture) throw new TypeError('tex() requires a rendering output');
    return output.renderTexture(this.toGraph(), { ...this.options, ...normalized.options }, this.factory.registry);
  }

  texture(destination, options) {
    return this.tex(destination, options);
  }

  autoClear(amount = 1, color = 0, options = {}) {
    this.options.autoClear = { amount, color, ...options };
    return this;
  }

  clear(amount, color, options) {
    return this.autoClear(amount, color, options);
  }

  viewport(x, y, width, height) {
    this.options.viewport = { x, y, width, height };
    return this;
  }

  st(signal) {
    const steps = signal.steps.map(({ definition, args }) => {
      if (definition.type === 'coord' || definition.type === 'combineCoord') return { definition, args };
      if (definition.type === 'genType') {
        return { definition: { ...definition, type: 'coord', inputs: definition.coordInputs }, args };
      }
      throw new TypeError('st() accepts coordinate transforms');
    });
    for (const { definition, args } of steps) this.append(definition, args);
    return this;
  }
}

for (const components of ['x', 'y', 'z', 'w', 'xy', 'xz', 'yx', 'yz', 'zx', 'zy', 'xyz', 'xyzw', 'xxx', 'yyy', 'zzz']) {
  Object.defineProperty(Signal.prototype, components, {
    get() {
      this.swizzle = components;
      return this;
    },
  });
}

const renderOptions = new Set(['to', 'output', 'target', 'renderTarget', 'fx', 'layers', 'autoClear']);

export function normalizeOutput(output, options) {
  if (!output || typeof output !== 'object' || typeof output.setGraph === 'function' ||
      !Object.keys(output).some(key => renderOptions.has(key))) return { output, options };
  const { to, output: destination, target, renderTarget, ...rest } = output;
  return {
    output: to ?? destination,
    options: { ...rest, renderTarget: renderTarget ?? target, ...options },
  };
}

function buildGraph(signal, active) {
  if (active.has(signal)) throw new TypeError('A signal cannot contain itself. Use an output reference for feedback.');
  active.add(signal);
  try {
    const operations = signal.steps.map(({ definition, args }, index) => {
      const coordOverload = definition.type === 'genType' && index === 0;
      const inputs = coordOverload ? definition.coordInputs : definition.inputs;
      const type = definition.type === 'genType' ? (coordOverload ? 'coord' : 'color') : definition.type;
      return {
        name: definition.name,
        type,
        inputs: inputs.map((input, index) => {
          const fallback = typeof input.default === 'function' ? input.default() : input.default;
          const arg = args[index] ?? fallback;
          const value = typeof arg === 'number' && !Number.isFinite(arg) ? fallback : arg;
          return {
            name: input.name,
            type: input.type,
            value: encodeInput(signal.factory, input, value, fallback, active),
          };
        }),
      };
    });
    return { version: signalGraphVersion, operations, swizzle: signal.swizzle };
  } finally {
    active.delete(signal);
  }
}

function encodeInput(factory, input, value, fallback, active) {
  const isSampler = input.type === 'sampler2D' || input.type === 'sampler2DArray';
  if (value instanceof Signal) {
    if (isSampler) throw new TypeError(`Input "${input.name}" requires a texture reference`);
    return { kind: 'signal', graph: buildGraph(value, active) };
  }
  if (isSampler ||
      typeof value?.setGraph === 'function' || typeof value?.getTexture === 'function' ||
      value?.isTexture || value?.isRenderTarget) {
    return { kind: 'texture', reference: factory.textureReference(value) };
  }
  if (factory.textureReference !== identityTextureReference && value !== null && typeof value === 'object' &&
      !Array.isArray(value) && !ArrayBuffer.isView(value) && typeof value.toArray !== 'function') {
    const reference = factory.textureReference(value);
    if (reference != null && reference !== value) return { kind: 'texture', reference };
  }
  if (typeof value === 'function') return { kind: 'dynamic', evaluate: value, fallback: snapshotArrays(fallback) };
  if (Array.isArray(value) && input.type === 'float') {
    return {
      kind: 'sequence',
      values: Array.from(value, snapshotArrays),
      settings: sequenceSettings(value),
      fallback: snapshotArrays(fallback),
    };
  }
  if (ArrayBuffer.isView(value)) return { kind: 'constant', value: Array.from(value) };
  if (!Array.isArray(value) && typeof value?.toArray === 'function') value = value.toArray();
  return { kind: 'constant', value: snapshotArrays(value) };
}

function sequenceSettings(sequence) {
  return Object.fromEntries(['_speed', '_smooth', '_ease', '_offset']
    .filter(key => key in sequence).map(key => [key, sequence[key]]));
}

function snapshotArrays(value) {
  if (!Array.isArray(value)) return value;
  return Object.assign(Array.from(value, snapshotArrays), sequenceSettings(value));
}

export function createSignalFactory(definitions, {
  defaultOutput,
  textureReference = identityTextureReference,
  changeListener = () => {},
  onTransform = () => {},
} = {}) {
  const registry = new Map();
  const generators = Object.create(null);
  const factory = { generators, registry, defaultOutput, textureReference, setFunction };
  class Chain extends Signal {}

  function setFunction(definition) {
    const { name, type, inputs = [] } = definition;
    if (typeof name !== 'string' || !/^[a-zA-Z_$][\w$]*$/.test(name) ||
        name in Signal.prototype ||
        !['src', 'coord', 'color', 'combine', 'combineCoord', 'genType'].includes(type)) {
      throw new TypeError(`Invalid signal transform: ${name}`);
    }
    const entry = { ...definition, inputs: withCombineOperand(type, inputs) };
    registry.set(name, entry);
    const startsChain = ['src', 'coord', 'genType'].includes(type);
    if (startsChain) generators[name] = (...args) => new Chain(entry, args, factory);
    else delete generators[name];
    Object.defineProperty(Chain.prototype, name, {
      configurable: true,
      value(...args) {
        if (type === 'src') throw new TypeError(`${name} must start a signal chain`);
        onTransform(name);
        return this.append(entry, args);
      },
    });
    changeListener({ type: startsChain ? 'add' : 'remove', method: name, synth: factory });
    return generators[name];
  }

  for (const definition of definitions) setFunction(definition);
  return factory;
}

// SPDX-License-Identifier: AGPL-3.0-only

export const signalGraphVersion = 1;

export class Signal {
  constructor(definition, args, factory) {
    this.factory = factory;
    this.steps = [{ definition, args }];
    this.swizzle = null;
  }

  append(definition, args) {
    this.steps.push({ definition, args });
    return this;
  }

  toGraph() {
    return buildGraph(this, new Set());
  }

  out(output = this.factory.defaultOutput) {
    output.setGraph(this.toGraph());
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

function buildGraph(signal, active) {
  if (active.has(signal)) throw new TypeError('A signal cannot contain itself. Use an output reference for feedback.');
  active.add(signal);
  try {
    const operations = signal.steps.map(({ definition, args }) => ({
      name: definition.name,
      type: definition.type,
      inputs: definition.inputs.map((input, index) => {
        const fallback = typeof input.default === 'function' ? input.default() : input.default;
        const arg = args[index] ?? fallback;
        const value = typeof arg === 'number' && !Number.isFinite(arg) ? fallback : arg;
        return {
          name: input.name,
          type: input.type,
          value: encodeInput(signal.factory, input, value, fallback, active),
        };
      }),
    }));
    return { version: signalGraphVersion, operations, swizzle: signal.swizzle };
  } finally {
    active.delete(signal);
  }
}

function encodeInput(factory, input, value, fallback, active) {
  if (value instanceof Signal) return { kind: 'signal', graph: buildGraph(value, active) };
  if (input.type === 'sampler2D' || input.type === 'sampler2DArray') {
    return { kind: 'texture', reference: factory.textureReference(value) };
  }
  if (typeof value === 'function') return { kind: 'dynamic', evaluate: value, fallback };
  if (Array.isArray(value) && input.type === 'float') {
    return {
      kind: 'sequence',
      values: Array.from(value),
      settings: Object.fromEntries(['_speed', '_smooth', '_ease', '_offset'].filter(key => key in value).map(key => [key, value[key]])),
      fallback,
    };
  }
  return { kind: 'constant', value: Array.isArray(value) ? value.slice() : value };
}

export function createSignalFactory(definitions, {
  defaultOutput,
  textureReference = value => value,
  changeListener = () => {},
} = {}) {
  const registry = new Map();
  const generators = Object.create(null);
  const factory = { generators, registry, defaultOutput, textureReference, setFunction };
  class Chain extends Signal {}

  function setFunction(definition) {
    const { name, type, inputs = [] } = definition;
    if (typeof name !== 'string' || !/^[a-zA-Z_$][\w$]*$/.test(name) ||
        name in Signal.prototype ||
        !['src', 'coord', 'color', 'combine', 'combineCoord', 'genType', 'vert'].includes(type)) {
      throw new TypeError(`Invalid signal transform: ${name}`);
    }
    const entry = { ...definition, inputs };
    registry.set(name, entry);
    const startsChain = ['src', 'coord', 'genType', 'vert'].includes(type);
    if (startsChain) generators[name] = (...args) => new Chain(entry, args, factory);
    else delete generators[name];
    Object.defineProperty(Chain.prototype, name, {
      configurable: true,
      value(...args) {
        if (type === 'src' || type === 'vert') throw new TypeError(`${name} must start a signal chain`);
        return this.append(entry, args);
      },
    });
    changeListener({ type: startsChain ? 'add' : 'remove', method: name, synth: factory });
    return generators[name];
  }

  for (const definition of definitions) setFunction(definition);
  return factory;
}

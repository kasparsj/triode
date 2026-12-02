// SPDX-License-Identifier: AGPL-3.0-only
import { WebGLCoordinateSystem, WebGPUCoordinateSystem } from 'three';
import { Fn, getCurrentStack, setCurrentStack } from 'three/tsl';
import {
  AssignNode, ConditionalNode, ConstNode, ContextNode, ConvertNode, ExpressionNode, FunctionCallNode, FunctionNode,
  GLSLNodeBuilder, JoinNode, LoopNode, MathNode, Node, OperatorNode, ParameterNode, SplitNode, StackNode, VarNode,
  WGSLNodeBuilder,
} from 'three/webgpu';
import { signalGraphVersion } from '../graph/signal.js';
import { fbm, perlin, simplex, voronoi } from './pattern-noise.js';
import { asColor, compileSignal } from './signal-node.js';
import { tslTransforms } from './transforms.js';

const stockRegistry = new Map(tslTransforms.map(transform => [transform.name, transform]));
const stockHelpers = new Set([fbm, perlin, simplex, voronoi].map(fn => fn.shaderNode));
const shaderPrototype = Fn(() => {}).shaderNode;
const ShaderNode = shaderPrototype.constructor;
const ShaderCallNode = shaderPrototype.call([]).constructor;
const valueNodes = new Set([
  AssignNode, ConditionalNode, ConstNode, ConvertNode, FunctionCallNode, JoinNode, MathNode, OperatorNode,
  ParameterNode, ShaderCallNode, ShaderNode, SplitNode, StackNode, VarNode,
]);

const identifier = /^[A-Za-z_]\w*$/;
const reservedName = /^(?:nodeVar|nodeConst|nodeCode|triode)/;
const validName = name => typeof name === 'string' && identifier.test(name) &&
  !reservedName.test(name) && name !== '__proto__';

function validateLayout(layout) {
  if (!validName(layout?.name) || layout.type !== 'vec4' || !Array.isArray(layout.inputs)) {
    throw new TypeError('Signal function requires a valid named vec4 layout');
  }
  const names = new Set([layout.name]);
  const inputs = [];
  for (const input of layout.inputs) {
    if (!validName(input?.name) || names.has(input.name)) {
      throw new TypeError(`Invalid, reserved or duplicate signal function input name: ${input?.name}`);
    }
    if (input.type !== 'float' && input.type !== 'vec2') {
      throw new TypeError('Signal function inputs must use float or vec2');
    }
    names.add(input.name);
    inputs.push({ name: input.name, type: input.type });
  }
  return { name: layout.name, type: 'vec4', inputs };
}

function resolveRegistry(overrides) {
  if (overrides === undefined) return stockRegistry;
  const registry = new Map(stockRegistry);
  for (const [name, override] of overrides) {
    const stock = stockRegistry.get(name);
    if (stock && override?.node === stock.node && override.returnType === stock.returnType) continue;
    if (name !== 'src' || typeof override?.node !== 'function' ||
        (override.returnType !== undefined && override.returnType !== 'vec4')) {
      throw new TypeError(`Unsupported signal function registry entry: ${name}`);
    }
    registry.set(name, { ...stock, node: override.node });
  }
  return registry;
}

function validateGraph(graph, previousOutput, active = new Set()) {
  if (graph?.version !== signalGraphVersion) throw new TypeError('Unsupported signal graph version');
  if (!Array.isArray(graph.operations) || !graph.operations.length || active.has(graph) ||
      (graph.swizzle !== null && (typeof graph.swizzle !== 'string' || !/^[xyzw]{1,4}$/.test(graph.swizzle)))) {
    throw new TypeError('Invalid signal function graph');
  }
  const nested = active.size > 0;
  active.add(graph);
  for (const [index, operation] of graph.operations.entries()) {
    const stock = stockRegistry.get(operation?.name);
    const type = operation?.type;
    const inputs = stock?.type === 'genType'
      ? (type === 'coord' ? stock.coordInputs : type === 'color' ? stock.inputs : undefined)
      : (type === stock?.type ? stock?.inputs : undefined);
    const invalidPosition = index === 0 ? !['src', 'coord'].includes(type) : type === 'src';
    if (!inputs || invalidPosition || !Array.isArray(operation.inputs) || operation.inputs.length !== inputs.length) {
      throw new TypeError(`Unsupported signal function operation: ${operation?.name}`);
    }
    if (nested && operation.name === 'prev' && previousOutput == null) {
      throw new TypeError('Nested prev requires a previousOutput binding');
    }
    for (const [index, input] of operation.inputs.entries()) {
      if (input?.name !== inputs[index].name || input.type !== inputs[index].type) {
        throw new TypeError(`Invalid signal function input for ${operation.name}`);
      }
      switch (input.value?.kind) {
        case 'signal':
          validateGraph(input.value.graph, previousOutput, active);
          break;
        case 'texture':
        case 'constant':
          break;
        case 'dynamic':
        case 'sequence':
          throw new TypeError('Dynamic signal inputs require runtime uniform updates');
        default:
          throw new TypeError(`Invalid signal function input for ${operation.name}`);
      }
    }
  }
  active.delete(graph);
}

function unsupported(feature) {
  return new TypeError(`Unsupported fragment feature in signal function: ${feature}`);
}

function validateSampler(builder, node, language, layout) {
  if (node?.constructor !== FunctionNode || node.language !== language || node.includes.length !== 0) {
    throw unsupported('expected a native history sampler for the target language without includes');
  }
  let signature;
  try {
    signature = builder.parser.parseFunction(node.code);
  } catch (cause) {
    throw new TypeError('Invalid native history sampler signature', { cause });
  }
  const [input] = signature.inputs;
  if (signature.type !== 'vec4' || signature.inputs.length !== 1 || input.type !== 'vec2' ||
      input.count !== null || input.qualifier === 'out' || input.qualifier === 'inout') {
    throw unsupported('native history sampler must take a vec2 value and return vec4');
  }
  if (!validName(signature.name) || signature.name === layout.name ||
      layout.inputs.some(parameter => parameter.name === signature.name)) {
    throw unsupported('invalid, reserved or colliding native history sampler name');
  }
}

function isWritableLocal(node) {
  while (node.constructor === SplitNode) node = node.node;
  return node.constructor === VarNode && node.readOnly === false;
}

function restrictBuilder(builder, language, layout, parameters) {
  const generated = new Set();
  let sampler;
  const getDataFromNode = builder.getDataFromNode.bind(builder);
  const flowShaderNode = builder.flowShaderNode.bind(builder);
  builder.flowShaderNode = shader => {
    const savedLayout = shader.layout;
    if (stockHelpers.has(shader)) generated.add(builder.currentFunctionNode);
    try {
      return flowShaderNode(shader);
    } finally {
      // Three temporarily clears the layout while building a named function.
      shader.layout = savedLayout;
    }
  };

  function admitFunction(node) {
    if (generated.has(node) || (sampler !== undefined && node === sampler)) return;
    if (sampler !== undefined) throw unsupported('only one native history sampler is supported');
    validateSampler(builder, node, language, layout);
    sampler = node;
  }

  // Three requests node data for both its ordinary setup and special Fn/stack paths,
  // including when it asks for a type before setup.
  builder.getDataFromNode = (node, ...args) => {
    const kind = node.constructor;
    const inStockHelper = generated.has(builder.currentFunctionNode);
    if (kind === FunctionNode) {
      admitFunction(node);
    } else if (kind === ExpressionNode || kind === LoopNode) {
      // Stock noise helpers lower loop counters to native expression nodes.
      if (!inStockHelper) throw unsupported(node.type);
    } else if (kind === ContextNode) {
      if (!inStockHelper && (node.value.assign !== true || Object.keys(node.value).length !== 1)) {
        throw unsupported(node.type);
      }
    } else if (!valueNodes.has(kind)) {
      throw unsupported(node.type);
    } else if (kind === FunctionCallNode) {
      admitFunction(node.functionNode);
    } else if (kind === AssignNode && !isWritableLocal(node.targetNode)) {
      throw unsupported('TSL assignments require a writable local');
    } else if (kind === ParameterNode && !inStockHelper && !parameters.has(node)) {
      throw unsupported('unbound TSL parameter');
    } else if (kind === VarNode && node.name != null) {
      throw unsupported('explicitly named TSL local');
    } else if (kind === ShaderNode || kind === ShaderCallNode) {
      const shader = kind === ShaderNode ? node : node.shaderNode;
      if (shader.layout && !stockHelpers.has(shader)) throw unsupported('host named TSL function');
    }
    return getDataFromNode(node, ...args);
  };
}

function requireNode(node, label) {
  if (!(node instanceof Node)) throw new TypeError(`Signal function requires a TSL node for ${label}`);
  return node;
}

function validateBindings(host) {
  requireNode(host?.coordinates, 'coordinates');
  requireNode(host.frame?.time, 'frame.time');
  requireNode(host.frame?.resolution, 'frame.resolution');
  const { previousOutput, sampleReference, resolveConstant } = host;
  if ((sampleReference !== undefined && typeof sampleReference !== 'function') ||
      (resolveConstant !== undefined && typeof resolveConstant !== 'function')) {
    throw new TypeError('Signal function sampling and constant bindings must be functions');
  }
  return {
    coordinates: host.coordinates, frame: { time: host.frame.time, resolution: host.frame.resolution }, previousOutput,
    sampleReference: sampleReference && (reference => {
      const sample = sampleReference(reference);
      if (typeof sample !== 'function') throw new TypeError('Signal function requires a sampler callback');
      return coordinates => requireNode(sample(coordinates), 'history sample');
    }),
    resolveConstant: resolveConstant && ((value, type) => {
      const constant = resolveConstant(value, type);
      return constant === undefined ? undefined : requireNode(constant, 'resolved constant');
    }),
  };
}

// The host supplies its shader ABI through the function layout and node bindings.
export function emitSignalFunction(graph, { language, layout, registry, bindings }) {
  if (language !== 'glsl' && language !== 'wgsl') {
    throw new TypeError('Signal function language must be glsl or wgsl');
  }
  const checkedLayout = validateLayout(layout);
  const checkedRegistry = resolveRegistry(registry);
  if (typeof bindings !== 'function') throw new TypeError('Signal function requires a bindings callback');
  const Builder = language === 'glsl' ? GLSLNodeBuilder : WGSLNodeBuilder;
  const coordinateSystem = language === 'glsl' ? WebGLCoordinateSystem : WebGPUCoordinateSystem;
  const builder = new Builder(null, { coordinateSystem, backend: {}, debug: { diagnostics: { keywords: false } } });
  const layoutParameters = new Set();
  restrictBuilder(builder, language, checkedLayout, layoutParameters);
  builder.setShaderStage('fragment');

  const shader = Fn(parameters => {
    for (const { name } of checkedLayout.inputs) layoutParameters.add(parameters[name]);
    const host = validateBindings(bindings(parameters));
    validateGraph(graph, host.previousOutput);
    const compiled = compileSignal(graph, checkedRegistry, host);
    requireNode(compiled.node, 'graph result');
    return asColor(compiled);
  }).setLayout(checkedLayout);

  const incomingStack = getCurrentStack();
  try {
    const code = builder.buildFunctionCode(shader.shaderNode);
    const usesBuiltins = Object.values(builder.builtins).some(stage => (stage.size ?? stage.length) > 0);
    if (builder.shaderStage !== 'fragment' || builder.structs.fragment.length || builder.uniforms.fragment.length ||
        builder.getAttributesArray().length || builder.varyings.length || usesBuiltins) {
      throw unsupported('struct, resource or renderer stage input');
    }
    return builder.getCodes('fragment') + code;
  } finally {
    // Three keeps the active TSL stack in module state while building a function.
    setCurrentStack(incomingStack);
  }
}

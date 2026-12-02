// SPDX-License-Identifier: AGPL-3.0-only
import { WebGLCoordinateSystem, WebGPUCoordinateSystem } from 'three';
import { Fn, getCurrentStack, setCurrentStack } from 'three/tsl';
import {
  AssignNode, CodeNode, ConditionalNode, ConstNode, ContextNode, ConvertNode, ExpressionNode, FunctionCallNode, FunctionNode,
  GLSLNodeBuilder, JoinNode, LoopNode, MathNode, Node, OperatorNode, ParameterNode, PropertyNode, SplitNode, StackNode, VarNode,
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

// The enumerable constants on pinned Three MathNode are its built-in fragment methods.
const mathMethods = new Set(Object.values(MathNode));
const valueOperators = new Set([
  '+', '-', '*', '/', '%', '==', '!=', '<', '>', '<=', '>=', '&&', '||', '!', '^^',
  '&', '|', '^', '~', '<<', '>>',
]);
const valueType = /^(?:bool|int|uint|float|color|[biu]?vec[234]|mat[234])$/;
const swizzle = /^[xyzw]{1,4}$/;

const identifier = /^[A-Za-z_]\w*$/;
const reservedName = /^(?:nodeVar|nodeConst|nodeCode|triode|tsl_)/;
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

function resolveRegistry(overrides, builder) {
  if (overrides === undefined) return stockRegistry;
  const registry = new Map(stockRegistry);
  for (const [name, override] of overrides) {
    const stock = stockRegistry.get(name);
    if (stock && override?.node === stock.node && override.returnType === stock.returnType) continue;
    if (name !== 'src' || typeof override?.node !== 'function' ||
        (override.returnType !== undefined && override.returnType !== 'vec4')) {
      throw new TypeError(`Unsupported signal function registry entry: ${name}`);
    }
    const transform = override.node;
    registry.set(name, { ...stock, node: (...args) => requireColor(builder, transform(...args), 'src override') });
  }
  return registry;
}

function validateGraph(graph, previousOutput, active = new Set()) {
  if (graph?.version !== signalGraphVersion) throw new TypeError('Unsupported signal graph version');
  if (!Array.isArray(graph.operations) || !graph.operations.length || active.has(graph) ||
      (graph.swizzle !== null && (typeof graph.swizzle !== 'string' || !swizzle.test(graph.swizzle)))) {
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
          if (input.type === 'sampler2D' || input.type === 'sampler2DArray') {
            throw new TypeError(`Input "${input.name}" requires a texture reference`);
          }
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
  // Three's GLSL parser reports null count for unsized arrays.
  const arrayParameter = language === 'glsl' &&
    signature.inputsCode.replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, '').includes('[');
  if (signature.type !== 'vec4' || signature.inputs.length !== 1 || input.type !== 'vec2' ||
      input.count !== null || arrayParameter || input.qualifier === 'out' || input.qualifier === 'inout') {
    throw unsupported('native history sampler must take a vec2 value and return vec4');
  }
  if (!validName(signature.name) || signature.name === layout.name ||
      layout.inputs.some(parameter => parameter.name === signature.name)) {
    throw unsupported('invalid, reserved or colliding native history sampler name');
  }
  return input.name;
}

function validateValueNode(node, kind) {
  // These node fields select shader syntax even though the constructors are allowed.
  if ((node.nodeType != null && node.nodeType !== 'void' && !valueType.test(node.nodeType)) ||
      (kind === ConvertNode && !node.convertTo.split('|').every(type => valueType.test(type))) ||
      (kind === SplitNode && !swizzle.test(node.components)) ||
      (kind === ConstNode && typeof node.value === 'string') ||
      (kind === MathNode && !mathMethods.has(node.method)) ||
      (kind === OperatorNode && !valueOperators.has(node.op))) {
    throw unsupported('unsupported value or selector on ' + node.type);
  }
}

function isWritableLocal(node) {
  while (node.constructor === SplitNode) node = node.node;
  return node.constructor === VarNode && node.readOnly === false;
}

function restrictBuilder(builder, language, layout, parameters) {
  const generated = new Set();
  const conditionalLocals = new WeakSet();
  const nativeCalls = new WeakSet();
  const backendHelpers = new WeakSet();
  let includingBackendHelper = false;
  if (language === 'wgsl') {
    // Three keeps its math polyfills in a private table of CodeNodes.
    const include = builder._include.bind(builder);
    builder._include = name => {
      const wasIncluding = includingBackendHelper;
      includingBackendHelper = true;
      try {
        return include(name);
      } finally {
        includingBackendHelper = wasIncluding;
      }
    };
  }
  const registerDeclaration = builder.registerDeclaration.bind(builder);
  builder.registerDeclaration = node => {
    // Shader identifiers do not share the JavaScript object prototype.
    builder.declarations[builder.shaderStage] ??= Object.create(null);
    registerDeclaration(node);
  };
  let sampler;
  let samplerParameter;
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

  function admitSamplerCall(call) {
    const { functionNode, parameters } = call;
    if (generated.has(functionNode) || nativeCalls.has(call)) return;
    if (sampler !== undefined && functionNode !== sampler) {
      throw unsupported('only one native history sampler is supported');
    }
    if (sampler === undefined) {
      samplerParameter = validateSampler(builder, functionNode, language, layout);
      sampler = functionNode;
    }
    const key = Array.isArray(parameters) ? 0 : samplerParameter;
    const argument = parameters?.[key];
    if (!parameters || Object.keys(parameters).length !== 1 || !Object.hasOwn(parameters, key) ||
        !(argument instanceof Node) || argument.getNodeType(builder) !== 'vec2') {
      throw unsupported('native history sampler requires one vec2 argument');
    }
    nativeCalls.add(call);
  }

  const addChain = builder.addChain.bind(builder);
  builder.addChain = node => {
    if (node.constructor === FunctionNode && !generated.has(node) &&
        (builder.currentNode?.constructor !== FunctionCallNode || builder.currentNode.functionNode !== node)) {
      throw unsupported('native history sampler must be called');
    }
    addChain(node);
  };

  // Three requests node data for both its ordinary setup and special Fn/stack paths,
  // including when it asks for a type before setup.
  builder.getDataFromNode = (node, ...args) => {
    const kind = node.constructor;
    const isValueNode = valueNodes.has(kind);
    const inStockHelper = generated.has(builder.currentFunctionNode);
    if (kind === FunctionNode) {
      if (!generated.has(node) && node !== sampler) throw unsupported('native history sampler must be called');
    } else if (kind === CodeNode) {
      if (!includingBackendHelper && !backendHelpers.has(node)) throw unsupported(node.type);
      backendHelpers.add(node);
    } else if (kind === PropertyNode) {
      // ConditionalNode.generate creates an anonymous scratch lvalue for the branch result.
      if (!conditionalLocals.has(node)) {
        if (builder.buildStage !== 'generate' || builder.currentNode?.constructor !== ConditionalNode ||
            node.name !== null || node.varying) throw unsupported(node.type);
        conditionalLocals.add(node);
      }
    } else if (kind === ExpressionNode || kind === LoopNode) {
      // Stock noise helpers lower loop counters to native expression nodes.
      if (!inStockHelper) throw unsupported(node.type);
    } else if (kind === ContextNode) {
      if (!inStockHelper && (node.value.assign !== true || Object.keys(node.value).length !== 1)) {
        throw unsupported(node.type);
      }
    } else if (!isValueNode) {
      throw unsupported(node.type);
    } else if (kind === FunctionCallNode) {
      admitSamplerCall(node);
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
    if (isValueNode) validateValueNode(node, kind);
    return getDataFromNode(node, ...args);
  };
}

function requireNode(node, label) {
  if (!(node instanceof Node)) throw new TypeError(`Signal function requires a TSL node for ${label}`);
  return node;
}

function requireColor(builder, node, label) {
  requireNode(node, label);
  if (node.getNodeType(builder) !== 'vec4') throw new TypeError(`Signal function requires a vec4 ${label}`);
  return node;
}

function validateBindings(host, builder) {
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
      return coordinates => requireColor(builder, sample(coordinates), 'history sample');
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
  if (typeof bindings !== 'function') throw new TypeError('Signal function requires a bindings callback');
  const Builder = language === 'glsl' ? GLSLNodeBuilder : WGSLNodeBuilder;
  const coordinateSystem = language === 'glsl' ? WebGLCoordinateSystem : WebGPUCoordinateSystem;
  const builder = new Builder(null, { coordinateSystem, backend: {}, debug: { diagnostics: { keywords: false } } });
  const checkedRegistry = resolveRegistry(registry, builder);
  const layoutParameters = new Set();
  restrictBuilder(builder, language, checkedLayout, layoutParameters);
  builder.setShaderStage('fragment');

  const shader = Fn(parameters => {
    for (const { name } of checkedLayout.inputs) layoutParameters.add(parameters[name]);
    const host = validateBindings(bindings(parameters), builder);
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

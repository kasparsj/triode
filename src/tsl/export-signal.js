// SPDX-License-Identifier: AGPL-3.0-only
import { WebGLCoordinateSystem, WebGPUCoordinateSystem } from 'three';
import { Fn, getCurrentStack, setCurrentStack } from 'three/tsl';
import { GLSLNodeBuilder, WGSLNodeBuilder } from 'three/webgpu';
import { asColor, compileSignal } from './signal-node.js';
import { tslTransforms } from './transforms.js';

const defaultRegistry = new Map(tslTransforms.map(transform => [transform.name, transform]));
const structValueType = /^(?:bool|int|uint|float|color|[biu]?vec[234]|mat[234])$/;
const shaderTokens = /\/\*|\*\/|\/\/|\r\n|[\r\n]|[A-Za-z_]\w*|[^\s]/g;

function nativeStructs(code, language) {
  // Only identify module-level struct definitions. Native helpers keep their original code and order.
  const tokens = [];
  let blockDepth = 0;
  let lineComment = false;
  let directive = null;
  let continued = false;
  let conditionalDepth = 0;
  for (const [token] of code.matchAll(shaderTokens)) {
    if (token.endsWith('\n') || token === '\r') {
      lineComment = false;
      if (!continued) directive = null;
      continued = false;
    } else if (lineComment) {
      continue;
    } else if (blockDepth) {
      if (token === '*/') blockDepth--;
      if (token === '/*' && language === 'wgsl') blockDepth++;
    } else if (token === '//') {
      lineComment = true;
    } else if (token === '/*') {
      blockDepth++;
    } else if (token === '#' && language === 'glsl') {
      directive = '';
    } else if (directive !== null) {
      continued = token === '\\';
      if (directive === '') {
        if (token === 'if' || token === 'ifdef' || token === 'ifndef') conditionalDepth++;
        if (token === 'endif') conditionalDepth--;
        directive = token;
      }
    } else {
      tokens.push({ token, conditional: conditionalDepth > 0 });
    }
  }

  const definitions = new Map();
  let scope = 0;
  for (let index = 0; index < tokens.length; index++) {
    const { token, conditional } = tokens[index];
    if (scope === 0 && token === 'struct' && tokens[index + 2]?.token === '{') {
      let end = index + 3;
      while (end < tokens.length && tokens[end].token !== '}') end++;
      if (end === tokens.length) break;
      const name = tokens[index + 1].token;
      const members = tokens.slice(index + 3, end).map(entry => entry.token).join(' ');
      definitions.set(name, { members, ambiguous: conditional || definitions.has(name) });
      index = end;
    } else if (token === '{') {
      scope++;
    } else if (token === '}') {
      scope--;
    }
  }
  return definitions;
}

function normalizeMembers(members, language) {
  if (language === 'glsl') {
    members = members.replace(/\b(?:highp|mediump|lowp)\b/g, '');
  } else {
    members = members.replace(/:\s*vec\s*([234])([fiu])\b/g, (_, size, type) =>
      `:vec${size}<${{ f: 'f32', i: 'i32', u: 'u32' }[type]}>`,
    ).replace(/:\s*mat\s*([234])x([234])f\b/g, ':mat$1x$2<f32>').replace(/,\s*$/, '');
  }
  return members.replace(/\s+/g, '');
}

function getFunctionStructs(builder, code, language) {
  const structs = builder.structs.fragment;
  if (structs.length === 0) return '';
  // The full GLSL struct section also declares fragment outputs, which belong to the host.
  const native = nativeStructs(code, language);
  const declarations = new Map();
  for (const { name, members } of structs) {
    if (members.length === 0) throw new TypeError(`Signal struct ${name} requires at least one member`);
    const supplied = native.get(name);
    const mappedMembers = members.map(member => {
      if (member.atomic) throw new TypeError(`Signal struct ${name} cannot contain atomic members`);
      if (!supplied && !structValueType.test(member.type) && !declarations.has(member.type)) {
        throw new TypeError(`Signal struct ${name} requires a declared TSL member type: ${member.type}`);
      }
      return { ...member, type: builder.getType(member.type) };
    });
    const memberCode = builder.getStructMembers({ members: mappedMembers });
    if (supplied) {
      if (supplied.ambiguous || normalizeMembers(supplied.members, language) !== normalizeMembers(memberCode, language)) {
        throw new TypeError(`Signal function has conflicting declarations for struct ${name}`);
      }
      continue;
    }
    const declaration = `struct ${name} {\n${memberCode}\n};\n`;
    if (declarations.has(name) && declarations.get(name) !== declaration) {
      throw new TypeError(`Signal function has conflicting declarations for struct ${name}`);
    }
    declarations.set(name, declaration);
  }
  return [...declarations.values()].join('');
}

// The host supplies its shader ABI through the function layout and node bindings.
export function emitSignalFunction(graph, { language, layout, registry = defaultRegistry, bindings }) {
  if (language !== 'glsl' && language !== 'wgsl') {
    throw new TypeError('Signal function language must be glsl or wgsl');
  }
  const Builder = language === 'glsl' ? GLSLNodeBuilder : WGSLNodeBuilder;
  const coordinateSystem = language === 'glsl' ? WebGLCoordinateSystem : WebGPUCoordinateSystem;
  const builder = new Builder(null, { coordinateSystem, backend: {}, debug: { diagnostics: { keywords: false } } });
  const rejectRendererInput = () => {
    throw new TypeError('Signal function must receive renderer inputs through host bindings');
  };
  // AttributeNode otherwise substitutes a constant when geometry is absent.
  builder.hasGeometryAttribute = rejectRendererInput;
  builder.getFragCoord = rejectRendererInput;
  builder.setShaderStage('fragment');

  const shader = Fn(parameters => {
    const host = bindings(parameters);
    if (!host.frame) throw new TypeError('Signal function requires host frame bindings');
    const compiled = compileSignal(graph, registry, host);
    return layout.type === 'vec4' ? asColor(compiled) : compiled.node;
  }).setLayout(layout);

  const incomingStack = getCurrentStack();
  try {
    const code = builder.buildFunctionCode(shader.shaderNode);
    const usesBuiltins = Object.values(builder.builtins).some(stage => (stage.size ?? stage.length) > 0);
    // PointUVNode emits gl_PointCoord directly, bypassing the builder's built-in tracking.
    const usesPointUV = [...builder.nodes].some(node => node.isPointUVNode);
    const usesOutputStruct = builder.structs.fragment.some(struct => struct.output);
    if (builder.uniforms.fragment.length || builder.getAttributesArray().length || builder.varyings.length ||
        usesBuiltins || usesPointUV || usesOutputStruct)
      rejectRendererInput();
    const helpers = builder.getCodes('fragment');
    return getFunctionStructs(builder, helpers, language) + helpers + code;
  } finally {
    // Three keeps the active TSL stack in module state while building a function.
    setCurrentStack(incomingStack);
  }
}

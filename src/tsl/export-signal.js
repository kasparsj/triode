// SPDX-License-Identifier: AGPL-3.0-only
import { WebGLCoordinateSystem, WebGPUCoordinateSystem } from 'three';
import { Fn, getCurrentStack, setCurrentStack } from 'three/tsl';
import { GLSLNodeBuilder, WGSLNodeBuilder } from 'three/webgpu';
import { asColor, compileSignal } from './signal-node.js';
import { tslTransforms } from './transforms.js';

const defaultRegistry = new Map(tslTransforms.map(transform => [transform.name, transform]));
const structValueType = /^(?:bool|int|uint|float|color|[biu]?vec[234]|mat[234])$/;
const shaderTokens = /\/\*|\*\/|\/\/|\r\n|[\r\n]|[A-Za-z_]\w*|[^\s]/g;
const wgslDirectives = new Set(['diagnostic', 'enable', 'requires']);

function nativeTokens(code, language) {
  // Only identify module-level struct definitions. Native helpers keep their original code and order.
  const tokens = [];
  let blockDepth = 0;
  let lineComment = false;
  let directive = null;
  let directiveStart = 0;
  let continued = false;
  for (const match of code.matchAll(shaderTokens)) {
    const [token] = match;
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
      directiveStart = match.index;
    } else if (directive !== null) {
      continued = token === '\\';
      if (directive === '') {
        if (token === 'if' || token === 'ifdef' || token === 'ifndef') {
          tokens.push({ branch: 'if', offset: directiveStart });
        } else if (token === 'elif' || token === 'else' || token === 'endif') {
          tokens.push({ branch: token, offset: directiveStart });
        }
        directive = token;
      }
    } else {
      tokens.push({ token, offset: match.index });
    }
  }
  return tokens;
}

function nativeStructs(tokens) {
  const definitions = new Map();
  const branches = [];
  const failScope = () => { throw new TypeError('Signal function cannot determine native shader struct scope'); };
  let scope = 0;
  for (let index = 0; index < tokens.length; index++) {
    const { token, branch } = tokens[index];
    if (branch === 'if') {
      branches.push({ start: scope, ends: new Set(), hasElse: false });
    } else if (branch) {
      const current = branches.at(-1);
      if (!current) failScope();
      current.ends.add(scope);
      if (branch === 'endif') {
        if (!current.hasElse) current.ends.add(current.start);
        if (current.ends.size !== 1) failScope();
        branches.pop();
      } else {
        if (branch === 'else') current.hasElse = true;
        scope = current.start;
      }
    } else if (scope === 0 && token === 'struct' && tokens[index + 2]?.token === '{') {
      const name = tokens[index + 1].token;
      definitions.set(name, branches.length > 0 || definitions.has(name));
    } else if (token === '{') {
      scope++;
    } else if (token === '}') {
      scope--;
    }
  }
  if (scope !== 0 || branches.length !== 0) failScope();
  return definitions;
}

function prologueEnd(code, tokens, language) {
  if (language === 'glsl') return tokens[0]?.offset ?? code.length;
  let end = 0;
  let index = 0;
  while (wgslDirectives.has(tokens[index]?.token)) {
    while (index < tokens.length && tokens[index].token !== ';') index++;
    if (index === tokens.length) throw new TypeError('Signal function has an unterminated WGSL directive');
    end = tokens[index++].offset + 1;
  }
  return end;
}

function withFunctionStructs(builder, code, language) {
  const structs = builder.structs.fragment;
  if (structs.length === 0) return code;
  // The full GLSL struct section also declares fragment outputs, which belong to the host.
  const tokens = nativeTokens(code, language);
  const native = nativeStructs(tokens);
  const declarations = new Map();
  for (const { name, members } of structs) {
    if (members.length === 0) throw new TypeError(`Signal struct ${name} requires at least one member`);
    if (native.get(name)) throw new TypeError(`Signal function has ambiguous native declarations for struct ${name}`);
    const supplied = native.has(name);
    const mappedMembers = members.map(member => {
      if (member.atomic) throw new TypeError(`Signal struct ${name} cannot contain atomic members`);
      const alreadyDeclared = declarations.has(member.type) && !native.has(member.type);
      if (!supplied && !structValueType.test(member.type) && !alreadyDeclared) {
        throw new TypeError(`Signal struct ${name} requires a declared TSL member type: ${member.type}`);
      }
      return { ...member, type: builder.getType(member.type) };
    });
    const memberCode = builder.getStructMembers({ members: mappedMembers });
    const declaration = `struct ${name} {\n${memberCode}\n};\n`;
    if (declarations.has(name) && declarations.get(name) !== declaration) {
      throw new TypeError(`Signal function has conflicting declarations for struct ${name}`);
    }
    declarations.set(name, declaration);
  }
  const generated = [...declarations].filter(([name]) => !native.has(name)).map(([, declaration]) => declaration).join('');
  if (!generated) return code;
  const end = prologueEnd(code, tokens, language);
  return code.slice(0, end) + (language === 'wgsl' && end > 0 ? '\n' : '') + generated + code.slice(end);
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
    return withFunctionStructs(builder, helpers, language) + code;
  } finally {
    // Three keeps the active TSL stack in module state while building a function.
    setCurrentStack(incomingStack);
  }
}

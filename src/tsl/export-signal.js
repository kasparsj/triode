// SPDX-License-Identifier: AGPL-3.0-only
import { WebGLCoordinateSystem, WebGPUCoordinateSystem } from 'three';
import { Fn, getCurrentStack, setCurrentStack } from 'three/tsl';
import { GLSLNodeBuilder, WGSLNodeBuilder } from 'three/webgpu';
import { asColor, compileSignal } from './signal-node.js';
import { tslTransforms } from './transforms.js';

const defaultRegistry = new Map(tslTransforms.map(transform => [transform.name, transform]));
const structValueType = /^(?:bool|int|uint|float|color|[biu]?vec[234]|mat[234])$/;
const shaderTokens = /\/\*|\*\/|\/\/|\r\n|[\r\n\v\f\u0085\u2028\u2029]|[_\p{XID_Start}]\p{XID_Continue}*|[^\s\p{Pattern_White_Space}]/gu;
const glslNewline = /^(?:\r\n|[\r\n])$/;
const wgslNewline = /^(?:\r\n|[\r\n\v\f\u0085\u2028\u2029])$/;
const wgslDirectives = new Set(['diagnostic', 'enable', 'requires']);
const glslConditionStart = new Set(['if', 'ifdef', 'ifndef']);
const glslConditionChange = new Set(['elif', 'else', 'endif']);
const glslIdentifier = /^[A-Za-z_]\w*$/;
const glslParameterQualifiers = new Set(['const', 'in', 'out', 'inout', 'highp', 'mediump', 'lowp', 'precise']);
const computeIndexScopes = new Set(['invocationLocal', 'invocationSubgroup', 'subgroup']);

function nativeTokens(code, language) {
  // Only identify module-level struct definitions. Native helpers keep their original code and order.
  const tokens = [];
  const splices = [];
  let removed = 0;
  const source = language === 'glsl' ? code.replace(/\\(?:\r\n|[\r\n])/g, (splice, offset) => {
    splices.push({ offset: offset - removed, length: splice.length });
    removed += splice.length;
    return '';
  }) : code;
  const newline = language === 'glsl' ? glslNewline : wgslNewline;
  let spliceIndex = 0;
  let offsetAdjustment = 0;
  let blockDepth = 0;
  let lineComment = false;
  let directive = null;
  for (const match of source.matchAll(shaderTokens)) {
    const [token] = match;
    while (spliceIndex < splices.length && splices[spliceIndex].offset <= match.index) {
      offsetAdjustment += splices[spliceIndex++].length;
    }
    const offset = match.index + offsetAdjustment;
    if (newline.test(token)) {
      if (language === 'glsl' && blockDepth) continue;
      lineComment = false;
      if (directive) {
        tokens.push(directive);
        directive = null;
      }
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
      directive = { words: [], offset };
    } else if (directive) {
      directive.words.push(token);
    } else {
      tokens.push({ token, offset });
    }
  }
  if (directive) tokens.push(directive);
  return tokens;
}

function nativeTypeName(name, macros, strict = true) {
  const chain = new Set();
  while (macros.has(name)) {
    const next = macros.get(name);
    if (!next || chain.has(name)) {
      if (!strict) return undefined;
      throw new TypeError(`Signal function cannot resolve native shader type name: ${name}`);
    }
    chain.add(name);
    name = next;
  }
  return name;
}

function literalGuard(words) {
  let start = 1;
  let end = words.length - 1;
  while (words[start] === '(' && words[end] === ')') {
    start++;
    end--;
  }
  return start === end ? words[start] : undefined;
}

function commonBranchFlag(exits, key) {
  const flag = exits[0][key];
  return exits.every(exit => exit[key] === flag) ? flag : undefined;
}

function nativeTypes(tokens, language) {
  const definitions = new Map();
  const macros = new Map();
  const branches = [];
  const failScope = () => { throw new TypeError('Signal function cannot determine native shader struct scope'); };
  let scope = 0;
  let functionBody = false;
  let afterFunctionHeader = false;
  let parameterDepth = 0;
  let lastPrecision = -1;
  let prior;
  let beforePrior;
  for (let index = 0; index < tokens.length; index++) {
    const entry = tokens[index];
    const { token, words = [] } = entry;
    const active = branches.at(-1)?.active !== false;
    if (token) {
      entry.conditional = branches.length > 0;
      entry.inactive = !active;
      entry.functionBody = functionBody;
      entry.parameterDepth = parameterDepth;
      entry.previousToken = prior?.token;
      entry.macro = macros.has(token);
      if (entry.macro) entry.nativeName = nativeTypeName(token, macros, false);
    }
    const [directive, macro, replacement, extra] = words;
    if (glslConditionStart.has(directive)) {
      // Only rule out branches with a literal guard. Other conditions may be active.
      const literal = directive === 'if' ? literalGuard(words) : undefined;
      branches.push({ start: scope, functionBody, afterFunctionHeader, parameterDepth, prior, beforePrior,
        ends: new Set(), reachableExits: [], hasElse: false,
        parentActive: active, active: active && literal !== '0', mayReachNext: literal !== '1' });
    } else if (glslConditionChange.has(directive)) {
      const current = branches.at(-1);
      if (!current) failScope();
      current.ends.add(scope);
      if (current.active) {
        current.reachableExits.push({ functionBody, afterFunctionHeader, parameterDepth, prior, beforePrior });
      }
      if (directive === 'endif') {
        if (!current.hasElse) current.ends.add(current.start);
        if (current.ends.size !== 1) failScope();
        const exits = current.reachableExits;
        if (!current.hasElse && current.parentActive && current.mayReachNext) {
          const { functionBody, afterFunctionHeader, parameterDepth, prior, beforePrior } = current;
          exits.push({ functionBody, afterFunctionHeader, parameterDepth, prior, beforePrior });
        }
        if (exits.length) {
          functionBody = commonBranchFlag(exits, 'functionBody');
          afterFunctionHeader = commonBranchFlag(exits, 'afterFunctionHeader');
          parameterDepth = commonBranchFlag(exits, 'parameterDepth');
          ({ prior, beforePrior } = exits.at(-1));
        }
        branches.pop();
      } else {
        if (directive === 'else') current.hasElse = true;
        const literal = directive === 'elif' ? literalGuard(words) : undefined;
        current.active = current.parentActive && current.mayReachNext && literal !== '0';
        current.mayReachNext &&= literal !== '1';
        scope = current.start;
        functionBody = current.functionBody;
        afterFunctionHeader = current.afterFunctionHeader;
        parameterDepth = current.parameterDepth;
        prior = current.prior;
        beforePrior = current.beforePrior;
      }
    } else if (active && directive === 'define') {
      macros.set(macro, branches.length === 0 && replacement && !extra && glslIdentifier.test(replacement) ? replacement : null);
    } else if (active && directive === 'undef') {
      if (branches.length === 0) macros.delete(macro);
      else macros.set(macro, null);
    } else if (language === 'glsl' && scope === 0 && token === 'precision') {
      lastPrecision = index;
    }
    if (token) {
      if (language === 'glsl' && scope === 0) {
        if (token === '(' && parameterDepth !== undefined && (parameterDepth ||
            (glslIdentifier.test(prior?.token ?? '') && glslIdentifier.test(beforePrior?.token ?? '')))) parameterDepth++;
        if (token === ')' && parameterDepth > 0) parameterDepth--;
        if (token === ';' || token === '{') parameterDepth = 0;
      }
      if (scope === 0 && (
        (token === '{' && beforePrior?.token === 'struct') ||
        (language === 'wgsl' && token === '=' && beforePrior?.token === 'alias')
      )) {
        if (prior.macro && !prior.nativeName) {
          throw new TypeError(`Signal function cannot resolve native shader type name: ${prior.token}`);
        }
        const name = prior.nativeName ?? prior.token;
        definitions.set(name, {
          offset: prior.offset,
          ambiguous: entry.conditional || prior.conditional || beforePrior.conditional || definitions.has(name),
        });
      }
      if (token === '{') {
        if (scope === 0) functionBody = afterFunctionHeader;
        scope++;
      }
      if (token === '}') {
        scope--;
        if (scope === 0) functionBody = false;
      }
      beforePrior = prior;
      prior = entry;
      afterFunctionHeader = token === ')';
    }
  }
  if (scope !== 0 || branches.length !== 0) failScope();
  return { definitions, macros, lastPrecision };
}

function prologueEnd(code, tokens, language, lastPrecision) {
  if (language === 'glsl') {
    // Code in inactive GLSL branches does not end the active module prologue.
    const lastDirective = tokens.findLastIndex(({ words }) => words?.[0] === 'extension' || words?.[0] === 'version');
    const lastRequired = Math.max(lastDirective, lastPrecision);
    const scopes = [];
    for (let index = 0; index < tokens.length; index++) {
      const { token, words, offset } = tokens[index];
      if (words) {
        if (glslConditionStart.has(words[0])) scopes.push({ offset, index });
        else if (words[0] === 'endif') scopes.pop();
      } else if (index < lastRequired || scopes[0]?.index < lastRequired) {
        continue;
      } else if (token === 'precision') {
        while (index < tokens.length && tokens[index].token !== ';') index++;
      } else {
        return scopes[0]?.offset ?? offset;
      }
    }
    return code.length;
  }
  let end = 0;
  let index = 0;
  while (wgslDirectives.has(tokens[index]?.token)) {
    while (index < tokens.length && tokens[index].token !== ';') index++;
    if (index === tokens.length) throw new TypeError('Signal function has an unterminated WGSL directive');
    end = tokens[index++].offset + 1;
  }
  return end;
}

function changingDeclarationMacro(tokens, declarations, insertionOffset) {
  const dependencies = new Map();
  for (const { words } of tokens) {
    if (words?.[0] !== 'define') continue;
    const [, name, ...replacement] = words;
    const identifiers = dependencies.get(name) ?? new Set();
    for (const word of replacement) {
      if (glslIdentifier.test(word)) identifiers.add(word);
    }
    dependencies.set(name, identifiers);
  }
  const identifiers = new Set(declarations.match(/[A-Za-z_]\w*/g));
  // Set iteration includes newly discovered identifiers, even for cyclic definitions.
  for (const identifier of identifiers) {
    for (const dependency of dependencies.get(identifier) ?? []) identifiers.add(dependency);
  }
  return tokens.find(({ words, offset }) => offset >= insertionOffset &&
    (words?.[0] === 'define' || words?.[0] === 'undef') && identifiers.has(words[1]));
}

function generatedHelperRanges(builder, functions) {
  // Three joins NodeCode objects in this order, adding one newline per object.
  const generated = new Set([...functions].map(fn => builder.getDataFromNode(fn).code));
  let end = 0;
  return (builder.codes.fragment ?? []).flatMap(node => {
    const start = end;
    end += node.code.length + 1;
    return generated.has(node) ? [{ start, end }] : [];
  });
}

function validateNativeStructOrder(tokens, native, names, generatedRanges) {
  const codeTokens = tokens.filter(({ token, inactive }) => token && !inactive);
  let rangeIndex = 0;
  for (let index = 0; index < codeTokens.length; index++) {
    const { token, nativeName, offset, macro, functionBody, parameterDepth, previousToken: previous } = codeTokens[index];
    while (generatedRanges[rangeIndex]?.end <= offset) rangeIndex++;
    const inGeneratedHelper = generatedRanges[rangeIndex]?.start <= offset;
    // Native bodies can shadow module types. Check only their module-scope declarations.
    if (functionBody && !inGeneratedHelper) continue;
    if (macro && !nativeName && !inGeneratedHelper) continue;
    const name = nativeName ?? names.get(token) ?? token;
    const definition = native.get(name);
    if (!definition || offset >= definition.offset || !names.has(name)) continue;
    if (previous === '.' || previous === 'struct') continue;
    // A type can precede a declarator or a constructor argument list, with optional array bounds.
    let next = index + 1;
    while (codeTokens[next]?.token === '[') {
      let brackets = 1;
      for (next++; brackets && next < codeTokens.length; next++) {
        if (codeTokens[next].token === '[') brackets++;
        if (codeTokens[next].token === ']') brackets--;
      }
    }
    const following = codeTokens[next]?.token;
    const parameterPosition = (following === ')' || following === ',') &&
      (previous === '(' || previous === ',' || glslParameterQualifiers.has(previous));
    const unnamedParameter = parameterPosition && (parameterDepth === 1 || parameterDepth === undefined);
    if (unnamedParameter || following === '(' || glslIdentifier.test(following ?? '')) {
      if (!inGeneratedHelper && (functionBody === undefined || (unnamedParameter && parameterDepth === undefined))) {
        throw new TypeError(`Signal function cannot determine native shader struct scope for ${name}`);
      }
      throw new TypeError(`Signal function uses GLSL struct ${name} before its native declaration`);
    }
  }
}

function withFunctionStructs(builder, code, language, generatedFunctions) {
  const structs = builder.structs.fragment;
  if (structs.length === 0) return code;
  // The full GLSL struct section also declares fragment outputs, which belong to the host.
  const tokens = nativeTokens(code, language);
  const { definitions: native, macros, lastPrecision } = nativeTypes(tokens, language);
  const declarations = new Map();
  const nativeNames = new Map();
  for (const { name: tslName, members } of structs) {
    if (builder.getType(tslName) !== tslName) {
      throw new TypeError(`Signal struct ${tslName} conflicts with a backend type name`);
    }
    const name = nativeTypeName(tslName, macros);
    if (native.get(name)?.ambiguous) throw new TypeError(`Signal function has ambiguous native declarations for struct ${name}`);
    const supplied = native.has(name);
    if (supplied) {
      nativeNames.set(tslName, name);
      nativeNames.set(name, name);
    }
    if (!supplied && members.length === 0) throw new TypeError(`Signal struct ${name} requires at least one member`);
    if (!supplied && name !== tslName) throw new TypeError(`Signal function cannot declare a struct through a macro: ${tslName}`);
    const mappedMembers = members.map(member => {
      if (!supplied && member.atomic) throw new TypeError(`Signal struct ${name} cannot contain atomic members`);
      const memberType = nativeTypeName(member.type, macros);
      const alreadyDeclared = declarations.has(memberType) && !native.has(memberType);
      if (!supplied && !structValueType.test(memberType) && !alreadyDeclared) {
        throw new TypeError(`Signal struct ${name} requires a declared TSL member type: ${member.type}`);
      }
      return { ...member, type: builder.getType(memberType) };
    });
    const memberCode = builder.getStructMembers({ members: mappedMembers });
    const declaration = `struct ${name} {\n${memberCode}\n};\n`;
    if (declarations.has(name) && declarations.get(name) !== declaration) {
      throw new TypeError(`Signal function has conflicting declarations for struct ${name}`);
    }
    declarations.set(name, declaration);
  }
  if (language === 'glsl' && nativeNames.size) {
    validateNativeStructOrder(tokens, native, nativeNames, generatedHelperRanges(builder, generatedFunctions));
  }
  const generated = new Map([...declarations].filter(([name]) => !native.has(name)));
  if (generated.size === 0) return code;
  const end = prologueEnd(code, tokens, language, lastPrecision);
  const declarationsSource = [...generated.values()].join('');
  if (language === 'glsl') {
    const earlyUse = tokens.find(({ token, nativeName, offset }) => offset < end && (generated.has(token) || generated.has(nativeName)));
    if (earlyUse) throw new TypeError(`Signal function cannot declare struct ${earlyUse.nativeName ?? earlyUse.token} before its native use`);
    const macroChange = changingDeclarationMacro(tokens, declarationsSource, end);
    if (macroChange) throw new TypeError(`Signal function cannot declare structs across a change to GLSL macro ${macroChange.words[1]}`);
  }
  return code.slice(0, end) + (language === 'wgsl' && end > 0 ? '\n' : '') + declarationsSource + code.slice(end);
}

// The host supplies its shader ABI through the function layout and node bindings.
export function emitSignalFunction(graph, { language, layout, registry = defaultRegistry, bindings }) {
  if (language !== 'glsl' && language !== 'wgsl') {
    throw new TypeError('Signal function language must be glsl or wgsl');
  }
  const Builder = language === 'glsl' ? GLSLNodeBuilder : WGSLNodeBuilder;
  const coordinateSystem = language === 'glsl' ? WebGLCoordinateSystem : WebGPUCoordinateSystem;
  const builder = new Builder(null, { coordinateSystem, backend: {}, debug: { diagnostics: { keywords: false } } });
  const flowShaderNode = builder.flowShaderNode.bind(builder);
  const generatedFunctions = new Set();
  builder.flowShaderNode = shaderNode => {
    const layout = shaderNode.layout;
    if (language === 'glsl' && builder.currentFunctionNode) generatedFunctions.add(builder.currentFunctionNode);
    try {
      return flowShaderNode(shaderNode);
    } finally {
      // Three temporarily clears the layout while building a named function body.
      shaderNode.layout = layout;
    }
  };
  const generateConst = builder.generateConst.bind(builder);
  builder.generateConst = (type, value = null) => {
    // Three's default constructor for omitted matrix members is invalid in GLSL and missing for mat2.
    if (value === null && /^mat[234]$/.test(type)) {
      return `${builder.getType(type)}(${language === 'glsl' ? '0.0' : ''})`;
    }
    return generateConst(type, value);
  };
  const rejectRendererInput = () => {
    throw new TypeError('Signal function must receive renderer inputs through host bindings');
  };
  // AttributeNode otherwise substitutes a constant when geometry is absent.
  builder.hasGeometryAttribute = rejectRendererInput;
  builder.getFragCoord = rejectRendererInput;
  builder.getFragDepth = rejectRendererInput;
  const addNode = builder.addNode.bind(builder);
  builder.addNode = node => {
    // Three can substitute zero or emit an unbound value for compute inputs in fragment code.
    if (node.isViewportDepthNode || node.type === 'ComputeBuiltinNode' || node.isWorkgroupInfoNode ||
        (node.isIndexNode && computeIndexScopes.has(node.scope))) rejectRendererInput();
    addNode(node);
  };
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
    return withFunctionStructs(builder, helpers, language, generatedFunctions) + code;
  } finally {
    // Three keeps the active TSL stack in module state while building a function.
    setCurrentStack(incomingStack);
  }
}

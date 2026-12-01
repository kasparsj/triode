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
const functionLikeMacro = Symbol('function-like macro');
const undefinedMacro = Symbol('locally undefined macro');
const plainTypeName = 1;
const functionMacroName = 2;
const computeIndexScopes = new Set(['invocationLocal', 'invocationSubgroup', 'subgroup']);

function nativeTokens(code, language) {
  // Inspect declarations without changing native helper code or order.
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
  let directiveTokenEnd = 0;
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
      // Only a parenthesis immediately after the name makes a GLSL macro function-like.
      if (directive.words[0] === 'define' && directive.words.length === 2 && token === '(') {
        directive.functionLike = match.index === directiveTokenEnd;
      }
      directive.words.push(token);
      directiveTokenEnd = match.index + token.length;
    } else {
      tokens.push({ token, offset });
    }
  }
  if (directive) tokens.push(directive);
  return tokens;
}

function normalizedAliases(macros) {
  const cached = new Map();
  return name => {
    const chain = new Set();
    let current = name;
    let binding = macros.get(current);
    while (typeof binding === 'string' && !cached.has(current)) {
      if (chain.has(current)) {
        binding = null;
        break;
      }
      chain.add(current);
      current = binding;
      binding = macros.get(current);
    }
    const target = cached.get(current) ?? { name: current, binding };
    for (const alias of chain) cached.set(alias, target);
    cached.set(name, target);
    return target;
  };
}

function reachableAliasJoins(binding, normalized) {
  const joins = new Set();
  const seen = new Set();
  const pending = [binding];
  while (pending.length) {
    const current = pending.pop();
    if (!current?.alternatives || seen.has(current)) continue;
    seen.add(current);
    joins.add(current.join);
    for (const alternative of current.alternatives) {
      pending.push(typeof alternative === 'string' ? normalized(alternative).binding : alternative);
    }
  }
  return [...joins];
}

function macroForms(name, macros) {
  const forms = new Map();
  const visited = new Map();
  const choices = new Map();
  const pending = [];
  const normalized = normalizedAliases(macros);
  const directTarget = (current, binding) => typeof binding === 'string' ? normalized(binding) : { name: current, binding };
  const targetFor = (current, binding) => {
    let target = directTarget(current, binding);
    const visited = new Set();
    while (target.binding?.alternatives && choices.has(target.binding.join)) {
      const { join, alternatives } = target.binding;
      if (visited.has(target.binding)) return { name: current, binding: null };
      visited.add(target.binding);
      target = directTarget(target.name, alternatives[choices.get(join)]);
    }
    return target;
  };
  const add = (value, kind) => forms.set(value, (forms.get(value) ?? 0) | kind);
  const resolve = ({ name: current, binding }) => {
    if (binding?.alternatives) {
      let state = visited.get(binding);
      if (!state) {
        state = { joins: reachableAliasJoins(binding, normalized), active: new Set(), done: new Set() };
        visited.set(binding, state);
      }
      // Earlier choices cannot affect this alias unless it can still reach their joins.
      const key = state.joins.map(join => choices.get(join) ?? '-').join(',');
      if (state.done.has(key)) return;
      if (state.active.has(key)) {
        add(null, plainTypeName);
        return;
      }
      state.active.add(key);
      pending.push(() => {
        state.active.delete(key);
        state.done.add(key);
      });
      const { join, alternatives } = binding;
      const chosen = choices.get(join);
      if (chosen !== undefined) {
        pending.push(() => resolve(targetFor(current, alternatives[chosen])));
      } else {
        const targets = alternatives.map((alternative, arm) => {
          choices.set(join, arm);
          const target = targetFor(current, alternative);
          choices.delete(join);
          return target;
        });
        const first = targets[0];
        if (targets.every(target => target.name === first.name && target.binding === first.binding)) {
          // All arms reach the same target, so resolve it without replaying the join.
          pending.push(() => resolve(first));
        } else {
          for (const [arm, target] of targets.entries()) {
            pending.push(() => {
              choices.set(join, arm);
              pending.push(() => choices.delete(join), () => resolve(target));
            });
          }
        }
      }
    } else if (binding === undefined || binding === undefinedMacro) {
      add(current, plainTypeName);
    } else if (binding === functionLikeMacro) {
      add(current, functionMacroName);
    } else {
      add(null, plainTypeName);
    }
  };
  // Walk only the joins that an alias references. Keep those arm choices paired.
  resolve(normalized(name));
  while (pending.length) pending.pop()();
  return forms;
}

function resolvedAtom(forms) {
  return forms.size === 1 ? forms.keys().next().value ?? undefined : undefined;
}

function nativeTypeName(name, macros) {
  if (!macros.has(name)) return name;
  const resolved = resolvedAtom(macroForms(name, macros));
  if (!glslIdentifier.test(resolved ?? '')) {
    throw new TypeError(`Signal function cannot resolve native shader type name: ${name}`);
  }
  return resolved;
}

function parenthesizedAtom(words, start) {
  let end = words.length - 1;
  while (words[start] === '(' && words[end] === ')') {
    start++;
    end--;
  }
  return start === end ? words[start] : undefined;
}

function literalGuard(words, macros) {
  const word = parenthesizedAtom(words, 1);
  if (!word) return undefined;
  return word === '0' || word === '1' ? word : resolvedAtom(macroForms(word, macros));
}

function commonBranchFlag(exits, key) {
  const flag = exits[0][key];
  return exits.every(exit => exit[key] === flag) ? flag : undefined;
}

function affectsBareMacro(binding) {
  return binding?.alternatives ? binding.affectsBare : binding !== functionLikeMacro && binding !== undefinedMacro;
}

function commonMacros(exits) {
  if (exits.length === 1) return exits[0].macros;
  const join = {};
  const names = new Set(exits.flatMap(({ macros }) => [...macros.keys()]));
  return new Map([...names].map(name => {
    const alternatives = exits.map(({ macros }) => macros.get(name));
    const binding = alternatives[0];
    if (alternatives.every(alternative => alternative === binding)) return [name, binding];
    return [name, { join, alternatives, affectsBare: alternatives.some(affectsBareMacro) }];
  }));
}

function nativeTypes(tokens, language) {
  const definitions = new Map();
  const branches = [];
  let macros = new Map();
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
      if (macros.has(token)) entry.forms = macroForms(token, macros);
    }
    const [directive, macro, replacement, extra] = words;
    if (glslConditionStart.has(directive)) {
      // Fold literal and locally resolved 0/1 guards. Other conditions may be active.
      const literal = directive === 'if' ? literalGuard(words, macros) : undefined;
      entry.reachable = active && literal !== '0';
      branches.push({ start: scope, functionBody, afterFunctionHeader, parameterDepth, prior, beforePrior, macros,
        ends: new Set(), reachableExits: [], hasElse: false,
        parentActive: active, active: entry.reachable, mayReachNext: literal !== '1' });
      macros = new Map(macros);
    } else if (glslConditionChange.has(directive)) {
      const current = branches.at(-1);
      if (!current) failScope();
      current.ends.add(scope);
      if (current.active) {
        current.reachableExits.push({ functionBody, afterFunctionHeader, parameterDepth, prior, beforePrior, macros });
      }
      if (directive === 'endif') {
        if (!current.hasElse) current.ends.add(current.start);
        if (current.ends.size !== 1) failScope();
        const exits = current.reachableExits;
        entry.fallthrough = !current.hasElse && current.parentActive && current.mayReachNext;
        if (entry.fallthrough) exits.push(current);
        if (exits.length) {
          functionBody = commonBranchFlag(exits, 'functionBody');
          afterFunctionHeader = commonBranchFlag(exits, 'afterFunctionHeader');
          parameterDepth = commonBranchFlag(exits, 'parameterDepth');
          ({ prior, beforePrior } = exits.at(-1));
          macros = commonMacros(exits);
        } else {
          macros = current.macros;
        }
        branches.pop();
      } else {
        if (directive === 'else') current.hasElse = true;
        const literal = directive === 'elif' ? literalGuard(words, current.macros) : undefined;
        current.active = current.parentActive && current.mayReachNext && literal !== '0';
        entry.reachable = current.active;
        current.mayReachNext &&= literal !== '1';
        scope = current.start;
        functionBody = current.functionBody;
        afterFunctionHeader = current.afterFunctionHeader;
        parameterDepth = current.parameterDepth;
        prior = current.prior;
        beforePrior = current.beforePrior;
        macros = new Map(current.macros);
      }
    } else if (active && directive === 'define') {
      const atom = parenthesizedAtom(words, 2);
      const alias = replacement && !extra && glslIdentifier.test(replacement);
      entry.affectsBare = !entry.functionLike;
      if (entry.functionLike) macros.set(macro, functionLikeMacro);
      else if (alias) macros.set(macro, replacement);
      else macros.set(macro, atom === '0' || atom === '1' ? atom : null);
    } else if (active && directive === 'undef') {
      entry.affectsBare = affectsBareMacro(macros.get(macro));
      macros.set(macro, undefinedMacro);
    } else if (language === 'glsl' && scope === 0 && token === 'precision') {
      lastPrecision = index;
    }
    if (token) {
      if (language === 'glsl' && scope === 0) {
        if (token === '(' && parameterDepth !== undefined && (parameterDepth ||
            (glslIdentifier.test(prior?.token ?? '') &&
             (glslIdentifier.test(beforePrior?.token ?? '') || beforePrior?.token === ']')))) parameterDepth++;
        if (token === ')' && parameterDepth > 0) parameterDepth--;
        if (token === ';' || token === '{') parameterDepth = 0;
      }
      if (scope === 0 && (
        (token === '{' && beforePrior?.token === 'struct') ||
        (language === 'wgsl' && token === '=' && beforePrior?.token === 'alias')
      )) {
        const name = prior.forms ? resolvedAtom(prior.forms) : prior.token;
        if (!name || (language === 'glsl' && !glslIdentifier.test(name))) {
          throw new TypeError(`Signal function cannot resolve native shader type name: ${prior.token}`);
        }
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
  for (const { words, affectsBare } of tokens) {
    if (words?.[0] !== 'define' || !affectsBare) continue;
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
  return tokens.find(({ words, offset, affectsBare }) => offset >= insertionOffset && affectsBare && identifiers.has(words[1]));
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

function reachableNextTokens(tokens) {
  // Build successor edges from the end of each arm to its shared continuation.
  const successors = new Map();
  const branches = [];
  let next = [];
  for (let index = tokens.length - 1; index >= 0; index--) {
    const entry = tokens[index];
    const directive = entry.words?.[0];
    if (directive === 'endif') {
      branches.push({ continuation: next, starts: new Set(entry.fallthrough ? next : []) });
    } else if (glslConditionStart.has(directive) || directive === 'elif' || directive === 'else') {
      const branch = branches.at(-1);
      if (entry.reachable) for (const token of next) branch.starts.add(token);
      if (glslConditionStart.has(directive)) {
        next = [...branches.pop().starts];
      } else {
        next = branch.continuation;
      }
    } else if (entry.token && !entry.inactive) {
      successors.set(entry, next);
      next = [entry];
    }
  }
  return successors;
}

function declarationLookahead(entry, successors, ignoreMacroInvocation) {
  const following = new Set();
  const visited = new Map();
  const pending = [[entry, 0]];
  while (pending.length) {
    const [current, depth] = pending.pop();
    const depths = visited.get(current) ?? new Set();
    if (depths.has(depth)) continue;
    depths.add(depth);
    visited.set(current, depths);
    for (const next of successors.get(current)) {
      if (current === entry && next.token === '(' && ignoreMacroInvocation) continue;
      if (next.token === '[') pending.push([next, depth + 1]);
      else if (depth) pending.push([next, depth - Number(next.token === ']')]);
      else following.add(next.token);
    }
  }
  return following;
}

function nativeParameterPrefix(entry) {
  if (entry?.token === '(' || entry?.token === ',') return true;
  const possibleNames = entry?.forms?.keys() ?? [entry?.token];
  return [...possibleNames].some(name => glslParameterQualifiers.has(name));
}

function validateNativeStructOrder(tokens, successors, native, names, structNames, generatedRanges) {
  const predecessors = new Map();
  let rangeIndex = 0;
  for (const entry of tokens) {
    const next = successors.get(entry);
    if (!next) continue;
    for (const successor of next) {
      const previous = predecessors.get(successor) ?? [];
      previous.push(entry);
      predecessors.set(successor, previous);
    }
    const { token, forms, offset, functionBody, parameterDepth } = entry;
    while (generatedRanges[rangeIndex]?.end <= offset) rangeIndex++;
    const inGeneratedHelper = generatedRanges[rangeIndex]?.start <= offset;
    // Native bodies can shadow module types. Check only their module-scope declarations.
    if (functionBody && !inGeneratedHelper) continue;
    const previous = predecessors.get(entry) ?? [undefined];
    if (previous.every(predecessor => predecessor?.token === '.' || predecessor?.token === 'struct')) continue;
    for (const [possibleName, kind] of forms ?? [[token, plainTypeName]]) {
      const name = names.get(possibleName) ?? possibleName ?? (inGeneratedHelper ? names.get(token) : undefined);
      if (inGeneratedHelper && (kind & functionMacroName) && structNames.has(name) && next.some(item => item.token === '(')) {
        throw new TypeError(`Signal function cannot call GLSL struct ${name} through a function-like macro`);
      }
      const definition = native.get(name);
      if (!definition || offset >= definition.offset || !names.has(name)) continue;
      // A type can precede a declarator or constructor, with optional array bounds.
      const ignoreInvocation = kind === functionMacroName && !inGeneratedHelper;
      for (const following of declarationLookahead(entry, successors, ignoreInvocation)) {
        const parameterPosition = (following === ')' || following === ',') && previous.some(nativeParameterPrefix);
        const unnamedParameter = parameterPosition && (parameterDepth === 1 || parameterDepth === undefined);
        if (!unnamedParameter && following !== '(' && !glslIdentifier.test(following)) continue;
        if (!inGeneratedHelper && (functionBody === undefined || (unnamedParameter && parameterDepth === undefined))) {
          throw new TypeError(`Signal function cannot determine native shader struct scope for ${name}`);
        }
        throw new TypeError(`Signal function uses GLSL struct ${name} before its native declaration`);
      }
    }
  }
}

function withFunctionStructs(builder, helpers, functionCode, language, generatedFunctions) {
  const code = helpers + functionCode;
  const structs = builder.structs.fragment;
  if (structs.length === 0) return code;
  // The full GLSL struct section also declares fragment outputs, which belong to the host.
  const tokens = nativeTokens(language === 'glsl' ? code : helpers, language);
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
  const successors = language === 'glsl' ? reachableNextTokens(tokens) : undefined;
  if (successors) {
    const generatedRanges = generatedHelperRanges(builder, generatedFunctions);
    generatedRanges.push({ start: helpers.length, end: code.length });
    validateNativeStructOrder(tokens, successors, native, nativeNames, declarations, generatedRanges);
  }
  const generated = new Map([...declarations].filter(([name]) => !native.has(name)));
  if (generated.size === 0) return code;
  const helperTokens = tokens.filter(({ offset }) => offset < helpers.length);
  const end = prologueEnd(helpers, helperTokens, language, lastPrecision);
  const declarationsSource = [...generated.values()].join('');
  if (successors) {
    for (const entry of helperTokens) {
      if (entry.offset >= end) break;
      const next = successors.get(entry);
      if (!next) continue;
      for (const [name, kind] of entry.forms ?? [[entry.token, plainTypeName]]) {
        if (kind === functionMacroName && next.length && next.every(item => item.token === '(')) continue;
        const type = name ?? entry.token;
        if (generated.has(type)) throw new TypeError(`Signal function cannot declare struct ${type} before its native use`);
      }
    }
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
    if (node.isViewportDepthNode || node.type === 'ComputeBuiltinNode' || node.isWorkgroupInfoNode || node.isBarrierNode ||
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
    return withFunctionStructs(builder, helpers, code, language, generatedFunctions);
  } finally {
    // Three keeps the active TSL stack in module state while building a function.
    setCurrentStack(incomingStack);
  }
}

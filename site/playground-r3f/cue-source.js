import { hookNames } from './cue-bindings.js';
import {
  createProgram, createSourceFile, decodeMappings, flattenDiagnosticMessageText, forEachChild, isArrayLiteralExpression,
  isArrowFunction, isBinaryExpression, isBindingElement, isComputedPropertyName,
  isCallExpression, isClassDeclaration, isElementAccessExpression, isExpressionStatement, isFunctionDeclaration, isFunctionExpression,
  isIdentifier, isJsxAttribute,
  isNumericLiteral, isObjectBindingPattern, isObjectLiteralExpression, isParenthesizedExpression, isPropertyAccessExpression,
  isPropertyAssignment, isShorthandPropertyAssignment, isSpreadAssignment, isStringLiteral, isStringLiteralLike, isVariableDeclaration,
  isVariableStatement,
  JsxEmit, NodeFlags, ScriptKind, ScriptTarget, SymbolFlags, SyntaxKind, transpileModule,
} from 'typescript';

function parse(text) {
  return createSourceFile('cue.jsx', text, ScriptTarget.ESNext, false, ScriptKind.JSX);
}

function cueBoundaries(text, parsed) {
  const statementSpans = parsed.statements.map((statement) => [statement.getStart(parsed), statement.end]);
  const inside = (offset) => statementSpans.some(([start, end]) => start < offset && offset < end);
  const hardBoundaries = [...text.matchAll(/^[\t ]*\/\/[\t ]*@cue\b[^\n]*/gm)]
    .map((match) => match.index)
    .filter((index) => parsed.parseDiagnostics.length || !inside(index));
  const blanks = [...text.matchAll(/\n[\t \r]*\n/g)]
    .map((match) => ({ start: match.index + 1, end: match.index + match[0].length }));
  const separators = parsed.parseDiagnostics.length
    ? blanks
    : blanks.filter(({ start }) => !inside(start));

  return [
    ...separators,
    ...hardBoundaries.map((index) => ({ start: index, end: index })),
  ].sort((a, b) => a.start - b.start);
}

function blockRange(text, caret) {
  const boundaries = cueBoundaries(text, parse(text));
  if (boundaries.some(({ start, end }) => start <= caret && caret < end)) return null;

  const before = boundaries.findLast(({ end }) => end <= caret);
  const after = boundaries.find(({ start }) => caret < start);
  return [before?.end ?? 0, after?.start ?? text.length];
}

function cueBlocks(source) {
  const boundaries = cueBoundaries(source, parse(source));
  const blocks = [];
  let start = 0;
  for (const boundary of [...boundaries, { start: source.length }]) {
    const text = source.slice(start, boundary.start);
    if (text.trim()) {
      const label = text.trimStart().match(/^\/\/(?!\s*@cue)\s*([^\n]+)/)?.[1];
      blocks.push({ range: [start, boundary.start], name: label?.split('·')[0].trim() });
    }
    start = boundary.end;
  }
  return blocks;
}

export function cueRange(source, anchor, focus, gesture) {
  if (gesture === 'buffer') return [0, source.length];
  if (anchor !== focus) return [Math.min(anchor, focus), Math.max(anchor, focus)];
  if (gesture === 'line') {
    const start = anchor === 0 ? 0 : source.lastIndexOf('\n', anchor - 1) + 1;
    const newline = source.indexOf('\n', anchor);
    return [start, newline < 0 ? source.length : newline];
  }
  return blockRange(source, anchor);
}

export function cueFailureDetails(source, range, offset) {
  const blocks = cueBlocks(source).filter(({ range: [start, end] }) => range[0] < end && start < range[1]);
  const block = offset === undefined
    ? (blocks.length === 1 ? blocks[0] : undefined)
    : blocks.find(({ range: [start, end] }) => start <= offset && offset < end);
  if (offset === undefined) return { name: block?.name };
  const { line, character } = parse(source).getLineAndCharacterOfPosition(offset);
  return { name: block?.name, line: line + 1, column: character + 1 };
}

function cueChecker(parsed, text) {
  return createProgram(['cue.jsx'], { allowJs: true, noLib: true, noResolve: true }, {
    getSourceFile: name => name === 'cue.jsx' ? parsed : undefined,
    getDefaultLibFileName: () => '', getCurrentDirectory: () => '',
    getCanonicalFileName: name => name, useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n', fileExists: name => name === 'cue.jsx', readFile: () => text,
    writeFile() {},
  }).getTypeChecker();
}

function transformTextureReaders(text, changes) {
  if (!text.includes('setFunction')) return text;
  const parsed = createSourceFile('cue.jsx', text, ScriptTarget.ESNext, true, ScriptKind.JSX);
  if (parsed.parseDiagnostics.length) return text;
  const calls = [];
  function findRegistration(node) {
    if (isCallExpression(node) && isIdentifier(node.expression) && node.expression.text === 'setFunction' &&
        node.arguments.length === 1) calls.push(node);
    forEachChild(node, findRegistration);
  }
  findRegistration(parsed);
  if (!calls.length) return text;

  const checker = cueChecker(parsed, text);
  function constantValue(value, matches, seen = new Set()) {
    while (value && isParenthesizedExpression(value)) value = value.expression;
    if (!value) return;
    if (matches(value)) return value;
    if (!isIdentifier(value)) return;
    const binding = value.parent && isShorthandPropertyAssignment(value.parent) && value.parent.name === value
      ? checker.getShorthandAssignmentValueSymbol(value.parent)?.valueDeclaration
      : checker.getSymbolAtLocation(value)?.valueDeclaration;
    if (!binding || !isVariableDeclaration(binding) || !(binding.parent.flags & NodeFlags.Const) || seen.has(binding)) return;
    seen.add(binding);
    return constantValue(binding.initializer, matches, seen);
  }
  const literalCollection = value => constantValue(value, node =>
    isArrayLiteralExpression(node) || isObjectLiteralExpression(node));
  function literalKey(node) {
    if (!node) return;
    if (isStringLiteralLike(node)) return node.text;
    if (isNumericLiteral(node)) return String(Number(node.text));
  }
  function memberPath(node) {
    const path = [];
    while (node.parent?.expression === node) {
      const { parent } = node;
      if (isPropertyAccessExpression(parent) && isIdentifier(parent.name)) path.push(parent.name.text);
      else if (isElementAccessExpression(parent)) {
        const key = literalKey(parent.argumentExpression);
        if (key === undefined) break;
        path.push(key);
      } else if (!isParenthesizedExpression(parent)) break;
      node = parent;
    }
    return path;
  }
  function memberValue(collection, key) {
    if (isArrayLiteralExpression(collection)) {
      return String(Number(key)) === key ? collection.elements[Number(key)] : undefined;
    }
    const property = collection.properties.findLast(property => {
      const { name } = property;
      return name && (isIdentifier(name) ? name.text : literalKey(name)) === key;
    });
    if (property && isPropertyAssignment(property)) return property.initializer;
    if (property && isShorthandPropertyAssignment(property)) return property.name;
  }
  function isTslExpression(node) {
    if (!node) return false;
    if (isParenthesizedExpression(node) || isCallExpression(node) || isPropertyAccessExpression(node)) {
      return isTslExpression(node.expression);
    }
    return isIdentifier(node) && node.text === 'TSL' && !checker.getSymbolAtLocation(node)?.valueDeclaration;
  }
  function callbackFor(definition, seen = new Set()) {
    if (seen.has(definition)) return definition;
    seen.add(definition);
    if (isParenthesizedExpression(definition)) return callbackFor(definition.expression, seen);
    if (isIdentifier(definition)) {
      const binding = checker.getSymbolAtLocation(definition)?.valueDeclaration;
      if (binding && isVariableDeclaration(binding) && binding.initializer) {
        return callbackFor(binding.initializer, seen);
      }
    }
    if (isObjectLiteralExpression(definition)) {
      const property = definition.properties.findLast(property => {
        const { name } = property;
        return isSpreadAssignment(property) || (name &&
          (isIdentifier(name) || isStringLiteralLike(name)) && name.text === 'node');
      });
      if (property && isPropertyAssignment(property)) return property.initializer;
      if (property && isSpreadAssignment(property)) return callbackFor(property.expression, seen);
      if (property) return property;
    }
    return definition;
  }
  const registrations = [];
  const marked = new Set();
  for (const call of calls) {
    if (checker.getSymbolAtLocation(call.expression)?.valueDeclaration) continue;
    const [definition] = call.arguments;
    const seen = new Set();
    const seenNodes = new Set();
    const readers = new Set();
    function trace(node) {
      if (isIdentifier(node)) {
        const { parent } = node;
        const symbol = isShorthandPropertyAssignment(parent) && parent.name === node
          ? checker.getShorthandAssignmentValueSymbol(parent)
          : checker.getSymbolAtLocation(node);
        const binding = symbol?.valueDeclaration;
        if (binding && binding.getSourceFile() === parsed &&
            checker.resolveName(node.text, call, SymbolFlags.Value, false) === symbol) {
          const name = node.getText(parsed);
          const initializer = isVariableDeclaration(binding) ? binding.initializer : undefined;
          const tsl = initializer && (binding.parent.flags & NodeFlags.Const) && isTslExpression(initializer);
          let collection = literalCollection(node);
          if (collection) {
            const path = memberPath(node);
            let inspect = '';
            for (const [index, key] of path.entries()) {
              const value = memberValue(collection, key);
              collection = literalCollection(value);
              if (collection) {
                if (index < path.length - 1) marked.add(collection);
                continue;
              }
              const shader = constantValue(value, isTslExpression);
              if (shader) {
                path.length = index + 1;
                inspect = ', true';
                marked.add(shader);
                if (!seenNodes.has(shader)) {
                  seenNodes.add(shader);
                  trace(shader);
                }
              }
              break;
            }
            if (path.length) readers.add(`[() => ${name}, ${JSON.stringify(path)}${inspect}]`);
          } else {
            readers.add(tsl ? `[() => ${name}, void 0, true]` : `[() => ${name}]`);
          }
          if (!seen.has(binding)) {
            seen.add(binding);
            if (isFunctionDeclaration(binding)) trace(binding);
            if (initializer && (tsl || isArrowFunction(initializer) ||
                isFunctionExpression(initializer) || isIdentifier(initializer))) {
              trace(initializer);
            }
          }
        }
      }
      forEachChild(node, trace);
    }
    trace(callbackFor(definition));
    if (readers.size) registrations.push([definition.end, `, [${[...readers].join(', ')}]`]);
  }
  const insertions = [];
  let markerArgument = '';
  if (marked.size) {
    let mark = '__cueMarkTextureLiteral';
    let containers = '__cueTextureLiterals';
    while (text.includes(mark) || text.includes(containers)) {
      mark += '_';
      containers += '_';
    }
    const entry = parsed.statements.find(statement =>
      !isExpressionStatement(statement) || !isStringLiteral(statement.expression));
    insertions.push([entry.getStart(parsed), `const ${containers} = [];
const ${mark} = value => { ${containers}[${containers}.length] = value; return value; };
`]);
    for (const literal of marked) {
      insertions.push([literal.getStart(parsed), `${mark}(`], [literal.end, ')']);
    }
    markerArgument = `, ${containers}`;
  }
  for (const [offset, readers] of registrations) insertions.push([offset, readers + markerArgument]);
  return insertCueText(text, insertions, changes);
}

function transformParameterKeys(text, plan, changes) {
  if (!plan?.computed.length) return text;
  const insertions = plan.computed.flatMap(({ id, start, end }) => [
    [start, `${plan.recorder}(${id}, (`], [end, '))'],
  ]);
  return insertCueText(text, insertions, changes);
}

function insertCueText(text, insertions, changes) {
  for (const [offset, insertion] of insertions.sort(([a], [b]) => b - a)) {
    text = text.slice(0, offset) + insertion + text.slice(offset);
    changes?.push([offset, insertion.length]);
  }
  return text;
}

export function compileCue(source, range, gesture, parameterPlan, tracking) {
  const [start, end] = range;
  const text = source.slice(start, end);
  const changes = tracking ? [] : undefined;
  const input = transformTextureReaders(transformParameterKeys(text, parameterPlan, changes), changes);
  const options = {
    fileName: 'cue.jsx',
    reportDiagnostics: true,
    compilerOptions: { jsx: JsxEmit.React, target: ScriptTarget.ESNext, sourceMap: Boolean(tracking) },
  };
  const { outputText, diagnostics, sourceMapText } = transpileModule(input, options);
  if (diagnostics.length) {
    const [diagnostic] = input === text ? diagnostics : transpileModule(text, options).diagnostics;
    if (!diagnostic) throw new Error('Unable to prepare cue bindings');
    const absoluteOffset = start + (diagnostic.start ?? 0);
    const { line, character } = parse(source).getLineAndCharacterOfPosition(absoluteOffset);
    const message = flattenDiagnosticMessageText(diagnostic.messageText, '\n');
    const suggestion = gesture === 'line' ? ' Try Block Run (Alt+Enter).' : '';
    const error = new Error(`${line + 1}:${character + 1} ${message}${suggestion}`);
    error.stage = 'Parse';
    throw error;
  }
  if (!tracking) return outputText;

  const mappings = new Map();
  for (const mapping of decodeMappings(JSON.parse(sourceMapText).mappings)) {
    if (!mappings.has(mapping.generatedLine)) mappings.set(mapping.generatedLine, []);
    mappings.get(mapping.generatedLine).push(mapping);
  }
  const lineStarts = parse(input).getLineStarts();
  tracking.sourceOffset = (line, column) => {
    const mapping = mappings.get(line)?.findLast(({ generatedCharacter }) => generatedCharacter <= column);
    if (mapping?.sourceLine === undefined) return undefined;
    let offset = lineStarts[mapping.sourceLine] + mapping.sourceCharacter;
    for (let i = changes.length - 1; i >= 0; i--) {
      const [at, count] = changes[i];
      if (offset >= at) offset -= Math.min(count, offset - at);
    }
    return start + offset;
  };
  return outputText.slice(0, outputText.lastIndexOf('//# sourceMappingURL='));
}

const outputName = /^o[0-3]$/;
const sourceName = /^s[0-3]$/;
const otherDestinations = new Set(['display', 'registry', 'capture', ...hookNames]);

export const heightParameterKey = output => `height:${output}`;
const parameterOutput = /^(height:)?o[0-3]$/;

function readDestinations(text, parsed, root = parsed, heightPublisher, onOutput) {
  const declared = [...text.matchAll(/^[\t ]*\/\/[\t ]*@cue[\t ]+writes[\t ]*=[\t ]*([^\n]+)/gm)]
    .flatMap((match) => match[1].split(',').map((part) => part.trim()));
  const destinations = new Set(declared);
  let unknown = declared.some((name) => !otherDestinations.has(name) && !outputName.test(name) && !sourceName.test(name));
  let unknownHeight = false;

  function destination(node, fallback) {
    if (!node) return fallback;
    if (isIdentifier(node) && outputName.test(node.text)) return node.text;
    if (isObjectLiteralExpression(node)) {
      const option = node.properties.find((property) => isPropertyAssignment(property)
        && ['to', 'output'].includes(property.name.getText(parsed)));
      return option ? destination(option.initializer) : fallback;
    }
  }

  function visit(node) {
    if (isBinaryExpression(node) && isIdentifier(node.left) && hookNames.includes(node.left.text)
      && node.operatorToken.kind >= SyntaxKind.FirstAssignment
      && node.operatorToken.kind <= SyntaxKind.LastAssignment) {
      destinations.add(node.left.text);
    }
    if (isCallExpression(node)) {
      const { expression, arguments: args } = node;
      let target;
      if (isIdentifier(expression) && expression.text === 'renderScene') {
        target = destination(args[1], parsed.parseDiagnostics.length ? undefined : 'o0');
        onOutput?.(target, node);
        if (!target && !declared.length) unknown = true;
      } else if (isIdentifier(expression) && expression.text === 'render') {
        target = 'display';
      } else if (isIdentifier(expression) && expression.text === 'setFunction') {
        target = 'registry';
      } else if (isIdentifier(expression) && expression.text === 'onFrame') {
        target = 'update';
      } else if (isIdentifier(expression) && expression.text === 'screencap') {
        target = 'capture';
      } else if (isPropertyAccessExpression(expression) && isIdentifier(expression.expression)
        && expression.expression.text === 'vidRecorder' && ['start', 'stop'].includes(expression.name.text)) {
        target = 'capture';
      } else if (isPropertyAccessExpression(expression) && isIdentifier(expression.expression)
        && sourceName.test(expression.expression.text)
        && /^(init(Cam|Screen|Video|Image|Canvas|Extension)?|clear)$/.test(expression.name.text)) {
        target = expression.expression.text;
      } else if (isPropertyAccessExpression(expression) && ['out', 'render'].includes(expression.name.text)) {
        target = destination(args[0], 'o0');
        onOutput?.(target, node);
        if (heightPublisher?.(expression.expression)) {
          if (target) target = heightParameterKey(target);
          else unknownHeight = true;
        } else if (!target && !declared.length) {
          unknown = true;
        }
      }
      if (target) destinations.add(target);
    }
    forEachChild(node, visit);
  }
  visit(root);
  return { destinations, declared, unknown, unknownHeight };
}

export function cueDestinations(source, range, gesture) {
  const text = source.slice(...range);
  const parsed = parse(text);
  const { destinations, unknown } = readDestinations(text, parsed);
  if (unknown || destinations.size === 0) {
    const start = parse(source).getLineAndCharacterOfPosition(range[0]);
    const suggestion = gesture === 'line' ? ' Try Block Run (Alt+Enter).' : '';
    const error = new Error(`${start.line + 1}:${start.character + 1} Declare cue destinations with // @cue writes=o2,display.${suggestion}`);
    error.stage = 'Admission';
    throw error;
  }
  return destinations;
}

function directWrite(node) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    switch (parent.kind) {
      case SyntaxKind.SourceFile:
        return true;
      case SyntaxKind.AwaitExpression:
      case SyntaxKind.ExpressionStatement:
      case SyntaxKind.ParenthesizedExpression:
      case SyntaxKind.VariableDeclaration:
      case SyntaxKind.VariableDeclarationList:
      case SyntaxKind.VariableStatement:
        break;
      default:
        return false;
    }
  }
  return false;
}

export function cueProducerLookup(source, range) {
  const candidates = new Map();
  for (const block of cueBlocks(source)) {
    const start = Math.max(range[0], block.range[0]);
    const end = Math.min(range[1], block.range[1]);
    if (start >= end) continue;
    const text = source.slice(start, end);
    const parsed = createSourceFile('cue.jsx', text, ScriptTarget.ESNext, true, ScriptKind.JSX);
    const locations = new Map();
    const { destinations, declared } = readDestinations(text, parsed, parsed, undefined, (target, call) => {
      if (!directWrite(call) || call.questionDotToken || call.expression.questionDotToken) return;
      if (!locations.has(target)) locations.set(target, []);
      locations.get(target).push(call);
    });
    for (const output of destinations) {
      if (!outputName.test(output)) continue;
      if (candidates.has(output)) {
        candidates.set(output, null);
        continue;
      }
      const calls = [...(locations.get(output) ?? []), ...(declared.includes(output) ? locations.get(undefined) ?? [] : [])];
      candidates.set(output, {
        block, start, parsed, calls,
        declared: declared.includes(output),
      });
    }
  }
  return (output, offset) => {
    const candidate = candidates.get(output);
    if (!candidate || offset === undefined) return null;
    const { block, start, parsed, calls, declared } = candidate;
    const contains = node => node.getStart(parsed) <= offset - start && offset - start < node.end;
    if (calls.some(contains)) return block;
    if (!declared) return null;

    // A declared writer can be a directly invoked alias. Keep conditional and
    // nested calls unavailable, even when their enclosing cue declares a slot.
    let node = parsed.statements.find(contains);
    while (node) {
      if (isCallExpression(node) && directWrite(node) && !node.questionDotToken && !node.expression.questionDotToken) {
        return block;
      }
      node = node.forEachChild(child => contains(child) ? child : undefined);
    }
    return null;
  };
}

export function cueParameterFootprints(source, range, destinations) {
  const text = source.slice(...range);
  const footprints = new Map();
  const computed = [];
  let recorder = '__cueParameterKey';
  while (text.includes(recorder)) recorder += '_';
  const plan = { footprints, computed, recorder };
  if (!/\bparams\b/.test(text)) return plan;

  const parsed = createSourceFile('cue.jsx', text, ScriptTarget.ESNext, true, ScriptKind.JSX);
  if (parsed.parseDiagnostics.length) return plan;
  const checker = cueChecker(parsed, text);
  const aliases = new Set();
  const resolvedInitializers = new Set();
  const parameterPatterns = new Set();
  function bindingFor(node) {
    return isShorthandPropertyAssignment(node.parent) && node.parent.name === node
      ? checker.getShorthandAssignmentValueSymbol(node.parent) : checker.getSymbolAtLocation(node);
  }
  function heightPublisher(node, seen = new Set()) {
    if (isParenthesizedExpression(node)) return heightPublisher(node.expression, seen);
    if (isCallExpression(node)) {
      return isIdentifier(node.expression) && node.expression.text === 'deformHeight' && !bindingFor(node.expression);
    }
    if (!isIdentifier(node)) return false;
    const declaration = bindingFor(node)?.valueDeclaration;
    if (!declaration || seen.has(declaration) || !isVariableDeclaration(declaration) ||
        !(declaration.parent.flags & NodeFlags.Const) || !declaration.initializer) return false;
    seen.add(declaration);
    return heightPublisher(declaration.initializer, seen);
  }
  function isParamBinding(node) {
    const declaration = bindingFor(node)?.valueDeclaration;
    return declaration ? aliases.has(declaration) : node.text === 'params';
  }
  function findAliases(node) {
    if (isVariableDeclaration(node)) {
      let initializer = node.initializer;
      while (initializer && isParenthesizedExpression(initializer)) initializer = initializer.expression;
      if (initializer && isIdentifier(initializer) && isParamBinding(initializer)) {
        if (isObjectBindingPattern(node.name)) {
          parameterPatterns.add(node.name);
          resolvedInitializers.add(initializer);
        } else if (isIdentifier(node.name) && (node.parent.flags & NodeFlags.Const)) {
          aliases.add(node);
          resolvedInitializers.add(initializer);
        }
      }
    }
    forEachChild(node, findAliases);
  }
  findAliases(parsed);
  const boundaries = cueBoundaries(text, parsed);
  const admittedOutputs = [...destinations].filter(name => outputName.test(name));
  const declarations = new Map();
  const blocks = new Map();
  function declarationsOf(node) {
    if (!isVariableStatement(node)) return [node];
    return node.declarationList.declarations.flatMap(declaration => parameterPatterns.has(declaration.name)
      ? [...declaration.name.elements] : [declaration]);
  }
  const statements = parsed.statements.flatMap(declarationsOf).map(node => {
    const footprint = readDestinations('', parsed, node, heightPublisher);
    const outputs = [...new Set([
      ...[...footprint.destinations].filter(name => parameterOutput.test(name)),
      ...(footprint.unknown ? admittedOutputs : []),
      ...(footprint.unknownHeight ? admittedOutputs.map(heightParameterKey) : []),
    ])];
    const block = boundaries.findLastIndex(({ end }) => end <= node.getStart(parsed));
    if (!blocks.has(block)) blocks.set(block, new Set());
    for (const output of outputs) blocks.get(block).add(output);
    const info = { block, outputs, names: new Set(), references: new Set(), computed: new Set(), opaque: false,
      parameterBinding: isBindingElement(node) };
    function declare(name) {
      if (isIdentifier(name)) declarations.set(bindingFor(name), info);
      else for (const element of name.elements) if (element.name) declare(element.name);
    }
    if (isVariableDeclaration(node) || isBindingElement(node)) declare(node.name);
    if ((isFunctionDeclaration(node) || isClassDeclaration(node)) && node.name) declare(node.name);
    function recordKey(key) {
      if (isStringLiteralLike(key) || isNumericLiteral(key)) info.names.add(key.text);
      else {
        const id = computed.length;
        info.computed.add(id);
        computed.push({ id, start: key.getStart(parsed), end: key.end });
      }
    }
    function visit(child, parent) {
      if (isBindingElement(child) && parameterPatterns.has(child.parent)) {
        const key = child.propertyName ?? child.name;
        if (child.dotDotDotToken) info.opaque = true;
        else if (isComputedPropertyName(key)) recordKey(key.expression);
        else if (isIdentifier(key) || isStringLiteralLike(key) || isNumericLiteral(key)) info.names.add(key.text);
        else info.opaque = true;
      }
      if (isIdentifier(child)) {
        const propertyName = (parent?.name === child &&
          (isPropertyAccessExpression(parent) || isPropertyAssignment(parent) || isJsxAttribute(parent))) ||
          (isBindingElement(parent) && parent.propertyName === child);
        if (!propertyName && !resolvedInitializers.has(child) && isParamBinding(child)) {
          if (parent && isPropertyAccessExpression(parent) && parent.expression === child) {
            info.names.add(parent.name.text);
          } else if (parent && isElementAccessExpression(parent) && parent.expression === child &&
            parent.argumentExpression) {
            recordKey(parent.argumentExpression);
          } else if (!aliases.has(parent)) info.opaque = true;
        } else if (!propertyName) {
          const symbol = bindingFor(child);
          if (symbol) info.references.add(symbol);
        }
      }
      forEachChild(child, nested => { visit(nested, child); });
    }
    visit(node);
    return info;
  });

  const traced = new Set();
  function attribute(info, outputs) {
    if (!info.names.size && !info.computed.size && !info.opaque) return;
    for (const output of outputs) {
      if (!footprints.has(output)) footprints.set(output, { names: new Set(), computed: new Set(), opaque: false });
      const owner = footprints.get(output);
      for (const name of info.names) owner.names.add(name);
      for (const id of info.computed) owner.computed.add(id);
      owner.opaque ||= info.opaque;
    }
    traced.add(info);
  }
  for (const statement of statements) {
    if (!statement.outputs.length) continue;
    const seen = new Set();
    function trace(info) {
      if (seen.has(info)) return;
      seen.add(info);
      attribute(info, statement.outputs);
      for (const name of info.references) if (declarations.has(name)) trace(declarations.get(name));
    }
    trace(statement);
  }
  const referenced = new Set(statements.flatMap(statement => [...statement.references]
    .map(symbol => declarations.get(symbol)).filter(declaration => declaration && declaration !== statement)));
  for (const statement of statements) {
    // Mutations and dynamic aliases may hide a declaration's readers. Keep
    // those reads within the authored block when it declares outputs.
    if (traced.has(statement) || (statement.parameterBinding && !referenced.has(statement))) continue;
    const outputs = blocks.get(statement.block);
    attribute(statement, outputs.size ? outputs : admittedOutputs);
  }
  return plan;
}

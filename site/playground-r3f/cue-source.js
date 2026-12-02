import { hookNames } from './cue-bindings.js';
import {
  createSourceFile, flattenDiagnosticMessageText, forEachChild, isBinaryExpression, isCallExpression,
  isClassDeclaration, isElementAccessExpression, isFunctionDeclaration, isIdentifier, isJsxAttribute,
  isObjectLiteralExpression, isPropertyAccessExpression, isPropertyAssignment, isStringLiteralLike, isVariableStatement,
  JsxEmit, ScriptKind, ScriptTarget, SyntaxKind, transpileModule,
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

export function cueLocation(source, offset) {
  const { line, character } = parse(source).getLineAndCharacterOfPosition(offset);
  return `${line + 1}:${character + 1}`;
}

export function compileCue(source, range, gesture) {
  const [start, end] = range;
  const text = source.slice(start, end);
  const { outputText, diagnostics } = transpileModule(text, {
    fileName: 'cue.jsx',
    reportDiagnostics: true,
    compilerOptions: { jsx: JsxEmit.React, target: ScriptTarget.ESNext },
  });
  if (diagnostics.length) {
    const [diagnostic] = diagnostics;
    const absoluteOffset = start + (diagnostic.start ?? 0);
    const { line, character } = parse(source).getLineAndCharacterOfPosition(absoluteOffset);
    const message = flattenDiagnosticMessageText(diagnostic.messageText, '\n');
    const suggestion = gesture === 'line' ? ' Try Block Run (Alt+Enter).' : '';
    const error = new Error(`${line + 1}:${character + 1} ${message}${suggestion}`);
    error.stage = 'Parse';
    throw error;
  }
  return outputText;
}

const outputName = /^o[0-3]$/;
const sourceName = /^s[0-3]$/;
const otherDestinations = new Set(['display', 'registry', 'capture', ...hookNames]);

function readDestinations(text, parsed, root = parsed) {
  const declared = [...text.matchAll(/^[\t ]*\/\/[\t ]*@cue[\t ]+writes[\t ]*=[\t ]*([^\n]+)/gm)]
    .flatMap((match) => match[1].split(',').map((part) => part.trim()));
  const destinations = new Set(declared);
  let unknown = declared.some((name) => !otherDestinations.has(name) && !outputName.test(name) && !sourceName.test(name));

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
        && /^(init(Cam|Screen|Video|Image|Canvas)?|clear)$/.test(expression.name.text)) {
        target = expression.expression.text;
      } else if (isPropertyAccessExpression(expression) && ['out', 'render'].includes(expression.name.text)) {
        target = destination(args[0], 'o0');
        if (!target && !declared.length) unknown = true;
      }
      if (target) destinations.add(target);
    }
    forEachChild(node, visit);
  }
  visit(root);
  return { destinations, unknown };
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

export function cueParameterFootprints(source, range, destinations) {
  const text = source.slice(...range);
  const parsed = parse(text);
  const boundaries = cueBoundaries(text, parsed);
  const admittedOutputs = [...destinations].filter(name => outputName.test(name));
  const declarations = new Map();
  const blocks = new Map();
  const statements = parsed.statements.map(node => {
    const footprint = readDestinations('', parsed, node);
    const outputs = footprint.unknown ? admittedOutputs : [...footprint.destinations].filter(name => outputName.test(name));
    const block = boundaries.findLastIndex(({ end }) => end <= node.getStart(parsed));
    if (!blocks.has(block)) blocks.set(block, new Set());
    for (const output of outputs) blocks.get(block).add(output);
    const info = { block, outputs, names: new Set(), references: new Set(), dynamic: false };
    function declare(name) {
      if (isIdentifier(name)) declarations.set(name.text, info);
      else for (const element of name.elements) if (element.name) declare(element.name);
    }
    if (isVariableStatement(node)) for (const declaration of node.declarationList.declarations) declare(declaration.name);
    if ((isFunctionDeclaration(node) || isClassDeclaration(node)) && node.name) declare(node.name);
    function visit(child, parent) {
      if (isIdentifier(child)) {
        const propertyName = parent?.name === child &&
          (isPropertyAccessExpression(parent) || isPropertyAssignment(parent) || isJsxAttribute(parent));
        if (!propertyName && child.text === 'params') {
          if (parent && isPropertyAccessExpression(parent) && parent.expression === child) {
            info.names.add(parent.name.text);
          } else if (parent && isElementAccessExpression(parent) && parent.expression === child &&
            parent.argumentExpression && isStringLiteralLike(parent.argumentExpression)) {
            info.names.add(parent.argumentExpression.text);
          } else info.dynamic = true;
        } else if (!propertyName) info.references.add(child.text);
      }
      forEachChild(child, nested => { visit(nested, child); });
    }
    visit(node);
    return info;
  });

  const footprints = new Map();
  const traced = new Set();
  function attribute(info, outputs) {
    if (!info.names.size && !info.dynamic) return;
    for (const output of outputs) {
      if (!footprints.has(output)) footprints.set(output, { names: new Set(), dynamic: false });
      const owner = footprints.get(output);
      for (const name of info.names) owner.names.add(name);
      owner.dynamic ||= info.dynamic;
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
  for (const statement of statements) {
    // Mutations and dynamic aliases may hide a declaration's readers. Keep
    // those reads within the authored block when it declares outputs.
    if (traced.has(statement)) continue;
    const outputs = blocks.get(statement.block);
    attribute(statement, outputs.size ? outputs : admittedOutputs);
  }
  return footprints;
}

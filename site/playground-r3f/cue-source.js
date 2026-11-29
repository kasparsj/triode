import { hookNames } from './cue-bindings.js';
import {
  createSourceFile, flattenDiagnosticMessageText, forEachChild, isBinaryExpression, isCallExpression, isIdentifier,
  isObjectLiteralExpression, isPropertyAccessExpression, isPropertyAssignment,
  JsxEmit, ScriptKind, ScriptTarget, SyntaxKind, transpileModule,
} from 'typescript';

function parse(text) {
  return createSourceFile('cue.jsx', text, ScriptTarget.ESNext, false, ScriptKind.JSX);
}

function blockRange(text, caret) {
  const parsed = parse(text);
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

  if (separators.some(({ start, end }) => start <= caret && caret < end)) return null;
  const boundaries = [
    ...separators,
    ...hardBoundaries.map((index) => ({ start: index, end: index })),
  ].sort((a, b) => a.start - b.start);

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

export function cueDestinations(source, range, gesture) {
  const text = source.slice(...range);
  const parsed = parse(text);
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
  visit(parsed);

  if (unknown || destinations.size === 0) {
    const start = parse(source).getLineAndCharacterOfPosition(range[0]);
    const suggestion = gesture === 'line' ? ' Try Block Run (Alt+Enter).' : '';
    const error = new Error(`${start.line + 1}:${start.character + 1} Declare cue destinations with // @cue writes=o2,display.${suggestion}`);
    error.stage = 'Admission';
    throw error;
  }
  return destinations;
}

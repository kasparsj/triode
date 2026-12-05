export const suzanneAssetUrl =
  'https://raw.githubusercontent.com/mrdoob/three.js/181e04eea8b569dc09048f9dc644310ed6b745a6/examples/models/json/suzanne_buffergeometry.json';

export function sourceDependencies(source) {
  const references = [...source.matchAll(/(["'`])(https:\/\/[^"'`\s]+)\1/g)].map(([, , url]) => url);
  if (/\bsuzanne\s*\(/.test(source)) references.push(suzanneAssetUrl);
  return [...new Set(references)].sort();
}

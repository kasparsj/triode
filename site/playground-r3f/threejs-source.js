const examplesUrl =
  "https://github.com/mrdoob/three.js/blob/181e04eea8b569dc09048f9dc644310ed6b745a6/examples/";

export function threejsExampleSource(reference) {
  return examplesUrl + encodeURIComponent(reference);
}

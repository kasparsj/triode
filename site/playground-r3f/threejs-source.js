const source = "https://github.com/mrdoob/three.js/blob/181e04eea8b569dc09048f9dc644310ed6b745a6/";
export const threejsExampleLicense = source + "LICENSE";

export function threejsExampleSource(reference) {
  return source + "examples/" + encodeURIComponent(reference);
}

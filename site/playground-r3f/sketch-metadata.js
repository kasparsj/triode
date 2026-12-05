export const archiveRevision = "d8a4d2c56928e287ae580e32d1c45dcb357a039c";

export function projectSourceHref(sourceTreeUrl, source) {
  const tree = sourceTreeUrl.includes("/tree/")
    ? sourceTreeUrl.replace("/tree/", "/blob/")
    : `${sourceTreeUrl}/blob/main`;
  return `${tree}/${source}`;
}

export function sketchMetadata({ id, label, gallery, reference, referenceCredit }) {
  const { technique, description, archive, hosted, componentGuide, kind = "JSX" } = gallery;
  const source = gallery.source ?? (reference
    ? `site/playground-r3f/threejs/${id.slice(0, -4)}.js`
    : "site/playground-r3f/example-ports.js");
  return {
    id, label, technique, description, archive, source, reference, referenceCredit, hosted, componentGuide, kind,
    image: hosted ? `${hosted}preview.webp` : `assets/examples/${id}.webp`,
  };
}

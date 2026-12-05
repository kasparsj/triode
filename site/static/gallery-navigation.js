export function gallerySearch(parameters) {
  const browse = new URLSearchParams();
  const search = parameters.get("q")?.trim();
  const technique = parameters.get("technique")?.trim().toLowerCase();
  if (search) browse.set("q", search);
  if (technique) browse.set("technique", technique);
  if (parameters.has("backend")) browse.set("backend", parameters.get("backend"));
  return browse;
}

export function galleryReference(parameters) {
  const query = gallerySearch(parameters).toString();
  return query ? "index.html?" + query : "index.html";
}

export function galleryStateKey(url) {
  return `triode-gallery:${url.pathname}?${gallerySearch(url.searchParams)}`;
}

export function galleryReturn(base, search) {
  const reference = search.get("return");
  // Accept only this site's homepage with optional browse parameters.
  const parameters = /^index\.html(?:\?([^#]*))?$/.exec(reference ?? "")?.[1];
  const browse = new URLSearchParams(parameters);
  if (search.has("backend")) browse.set("backend", search.get("backend"));
  return new URL(galleryReference(browse), base);
}

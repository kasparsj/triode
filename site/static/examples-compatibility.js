import { galleryReference } from "./gallery-navigation.js";

const parameters = new URLSearchParams(location.search);
const galleryLink = document.querySelector("#compatibility-gallery");
const gallery = galleryReference(parameters);
galleryLink.href = "../" + gallery;

const id = parameters.get("example");
const matching = [...document.querySelectorAll("#examples-compatibility a")]
  .find((link) => link.dataset.sketch === id);
const codeProvided = parameters.has("code");
const editorQuery = parameters.has("params") || parameters.get("new") === "1";

if (matching || codeProvided || (!id && editorQuery)) {
  const destination = codeProvided || !matching
    ? new URL("../playground/index.html", location.href)
    : new URL(matching.href);
  // Preserve the original query bytes, including empty code and parameter JSON.
  destination.search = "?return=" + encodeURIComponent(gallery) + "&" + location.search.slice(1);
  destination.hash = location.hash;
  location.replace(destination);
} else if (id) {
  document.querySelector(".gallery-unavailable h1").hidden = false;
} else {
  location.replace(galleryLink.href + location.hash);
}

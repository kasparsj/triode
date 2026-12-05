import { galleryReference, galleryStateKey } from "./gallery-navigation.js";

const library = document.querySelector("#sketch-library");
const cards = () => [...library.querySelectorAll(".sketch-card")];
const cardLinks = new WeakMap();
function registerCards() {
  for (const card of cards()) {
    const link = card.firstElementChild;
    if (!cardLinks.has(link)) cardLinks.set(link, link.getAttribute("href"));
  }
}
const search = library.querySelector(".sketch-search");
const input = search.elements.q;
const count = library.querySelector(".sketch-count");
const empty = library.querySelector(".gallery-empty");
const filters = [...library.querySelectorAll("[data-filter]")];
const newSketch = library.querySelector("[data-new-sketch]");
const newSketchRoute = newSketch.getAttribute("href");
const searchParams = new URLSearchParams(location.search);
const base = new URL("index.html", location.href);

let technique = "";
let writeSearch;

function readBrowseState() {
  const query = new URLSearchParams(location.search);
  input.value = query.get("q") ?? "";
  const filter = query.get("technique")?.toLowerCase();
  technique = filters.find((button) => button.dataset.filter.toLowerCase() === filter)?.dataset.filter ?? "";
}

function browseReference() {
  const query = new URLSearchParams(searchParams);
  query.set("q", input.value);
  query.set("technique", technique);
  return galleryReference(query);
}

function destination(route, reference) {
  const url = new URL(route, base);
  if (searchParams.has("backend")) url.searchParams.set("backend", searchParams.get("backend"));
  url.searchParams.set("return", reference);
  return url.href;
}

function filterCards() {
  const terms = input.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const reference = browseReference();
  let matches = 0;
  for (const card of cards()) {
    const haystack = card.firstElementChild.textContent.toLowerCase();
    const matchesFilter = technique === "Archive"
      ? card.hasAttribute("data-archive-only")
      : !technique || card.dataset.technique === technique;
    card.hidden = !matchesFilter || !terms.every((term) => haystack.includes(term));
    if (!card.hidden) matches++;
    const link = card.firstElementChild;
    link.href = destination(cardLinks.get(link), reference);
  }
  newSketch.href = destination(newSketchRoute, reference);
  for (const button of filters) button.setAttribute("aria-pressed", String(button.dataset.filter === technique));
  count.textContent = matches === 1 ? "1 sketch" : `${matches} sketches`;
  empty.hidden = matches !== 0;
}

function syncBrowseUrl() {
  clearTimeout(writeSearch);
  const url = new URL(browseReference(), base);
  // Respect the original directory or explicit-index entry path.
  url.pathname = location.pathname;
  url.hash = location.hash;
  if (url.href !== location.href) history.replaceState(history.state, "", url);
}

function changeSearch() {
  filterCards();
  clearTimeout(writeSearch);
  writeSearch = setTimeout(syncBrowseUrl, 120);
}

function restoreSelection() {
  const destination = new URL(browseReference(), base);
  const key = galleryStateKey(destination);
  let snapshot = history.state?.galleryBrowse;
  if (!snapshot) {
    try {
      snapshot = JSON.parse(sessionStorage.getItem(key));
      sessionStorage.removeItem(key);
    } catch {
      // Back can still restore the focus and scroll stored in the history entry.
    }
  }
  if (snapshot?.key !== key) return;
  const card = cards().find((entry) => entry.dataset.sketch === snapshot.id && !entry.hidden);
  const link = snapshot.id ? card?.firstElementChild : newSketch;
  link?.focus({ preventScroll: true });
  requestAnimationFrame(() => scrollTo(0, snapshot.scroll));
}

input.addEventListener("input", changeSearch);
search.addEventListener("submit", (event) => {
  event.preventDefault();
  syncBrowseUrl();
});
for (const button of filters) {
  button.addEventListener("click", () => {
    technique = button.dataset.filter;
    filterCards();
    syncBrowseUrl();
  });
}
library.querySelector("[data-clear-search]").addEventListener("click", () => {
  input.value = "";
  technique = "";
  filterCards();
  syncBrowseUrl();
  input.focus();
});
library.addEventListener("click", (event) => {
  if (event.defaultPrevented || event.button || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const link = event.target.closest("a");
  if (link !== newSketch && !cardLinks.has(link)) return;

  syncBrowseUrl();
  const key = galleryStateKey(new URL(browseReference(), base));
  const snapshot = { key, id: link.closest(".sketch-card")?.dataset.sketch, scroll: scrollY };
  history.replaceState({ ...history.state, galleryBrowse: snapshot }, "");
  try {
    sessionStorage.setItem(key, JSON.stringify(snapshot));
  } catch {
    // The existing history entry still supports Back if storage is unavailable.
  }
});

window.addEventListener("pageshow", () => {
  readBrowseState();
  filterCards();
  restoreSelection();
});
library.addEventListener("triode:publications", () => {
  registerCards();
  filterCards();
  restoreSelection();
});
library.querySelector(".sketch-filters").hidden = false;
registerCards();
readBrowseState();
filterCards();

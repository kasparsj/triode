const navigation = document.querySelector(".doc-navigation");
if (navigation) {
  const narrow = matchMedia("(max-width: 960px)");
  const setNavigation = () => { navigation.open = !narrow.matches; };
  setNavigation();
  narrow.addEventListener("change", setNavigation);
}

const search = document.querySelector(".search-panel");
if (search) initializeSearch(search);

async function initializeSearch(panel) {
  const input = panel.querySelector("#search-query-input");
  const results = panel.querySelector("#search-results");
  const status = panel.querySelector("#search-status");
  input.value = new URLSearchParams(location.search).get("q") || "";

  try {
    const response = await fetch(panel.dataset.indexUrl);
    if (!response.ok) throw new Error("Could not load the search index");
    const { entries } = await response.json();

    function render() {
      const query = input.value.trim();
      const url = new URL(location.href);
      if (query) url.searchParams.set("q", query);
      else url.searchParams.delete("q");
      if (url.href !== location.href) history.replaceState(history.state, "", url);

      results.replaceChildren();
      if (!query) {
        status.textContent = "Enter a query to search docs pages and headings.";
        return;
      }

      const terms = query.toLowerCase().split(/\s+/);
      const matches = entries.filter(({ section, excerpt, page }) => {
        const text = `${section} ${excerpt} ${page}`.toLowerCase();
        return terms.every((term) => text.includes(term));
      });
      status.textContent = matches.length
        ? `${matches.length} result${matches.length === 1 ? "" : "s"}`
        : "No results.";

      for (const { href, section, excerpt, page } of matches.slice(0, 80)) {
        const item = document.createElement("li");
        const link = document.createElement("a");
        link.href = href;
        link.textContent = section;
        const description = document.createElement("p");
        description.textContent = excerpt ? `${page} · ${excerpt}` : page;
        item.append(link, description);
        results.append(item);
      }
    }

    input.addEventListener("input", render);
    render();
  } catch {
    status.textContent = "Search index unavailable.";
  }
}

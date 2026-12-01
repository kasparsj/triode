(() => {
  const storageKey = "triode-theme";
  const system = matchMedia("(prefers-color-scheme: dark)");
  const root = document.documentElement;
  let preference = "system";

  function readPreference() {
    try {
      const value = localStorage.getItem(storageKey);
      return value === "dark" || value === "light" ? value : "system";
    } catch {
      return "system";
    }
  }

  function applyTheme() {
    root.dataset.theme = preference === "system" ? (system.matches ? "dark" : "light") : preference;
  }

  preference = readPreference();
  applyTheme();
  system.addEventListener("change", applyTheme);

  document.addEventListener("DOMContentLoaded", () => {
    const control = document.querySelector(".theme-control");
    if (!control) return;

    const label = control.querySelector("[data-theme-label]");
    const options = control.querySelectorAll("[data-theme-option]");

    function updateControl() {
      applyTheme();
      for (const option of options) {
        const selected = option.dataset.themeOption === preference;
        option.setAttribute("aria-pressed", selected);
        if (selected) label.textContent = option.textContent;
      }
    }

    for (const option of options) {
      option.addEventListener("click", () => {
        preference = option.dataset.themeOption;
        try {
          localStorage.setItem(storageKey, preference);
        } catch {
          // A blocked storage provider still allows the current page to change themes.
        }
        updateControl();
      });
    }

    function restorePreference() {
      preference = readPreference();
      updateControl();
    }

    window.addEventListener("storage", (event) => {
      if (event.key === storageKey || event.key === null) restorePreference();
    });

    window.addEventListener("pageshow", (event) => {
      if (event.persisted) restorePreference();
    });

    updateControl();
    control.hidden = false;
  });
})();

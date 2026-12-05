export function mountPresentation(root, enter, onChange, preserveView) {
  const exit = root.querySelector("[data-exit-presentation]");
  let session;

  function finish() {
    const { siblings, restoreFocus, scroll } = session;
    session = undefined;
    preserveView(() => {
      delete root.dataset.presentation;
      root.removeAttribute("role");
      root.removeAttribute("aria-modal");
      document.removeEventListener("keydown", handleKey);
      for (const sibling of siblings) sibling.inert = false;
      onChange(false);
    });
    if (restoreFocus) {
      window.scrollTo(...scroll);
      enter.focus({ preventScroll: true });
    }
  }

  function close(restoreFocus = true) {
    if (!session) return;
    session.restoreFocus &&= restoreFocus;
    // Keep the layout stable on a user exit. Navigation must release inert
    // siblings immediately so the next route can take focus.
    if (document.fullscreenElement === root) {
      const closing = session;
      if (!restoreFocus) finish();
      if (closing.exiting) return;
      closing.exiting = true;
      void document.exitFullscreen().catch(() => {
        if (session === closing) finish();
      });
    } else finish();
  }

  enter.addEventListener("click", () => {
    if (session) return;
    const siblings = [];
    for (let branch = root; branch !== document.body; branch = branch.parentElement) {
      for (const sibling of branch.parentElement.children) {
        if (sibling === branch || sibling.inert) continue;
        sibling.inert = true;
        siblings.push(sibling);
      }
    }
    session = { siblings, restoreFocus: true, scroll: [window.scrollX, window.scrollY] };
    preserveView(() => {
      root.dataset.presentation = "page";
      root.setAttribute("role", "dialog");
      root.setAttribute("aria-modal", "true");
      document.addEventListener("keydown", handleKey);
      onChange(true);
    });
    exit.focus({ preventScroll: true });
    try {
      // Enter is a user gesture. The page overlay is already usable if denied.
      void root.requestFullscreen?.().catch(() => {});
    } catch {
      // Some environments reject fullscreen synchronously.
    }
  });

  exit.addEventListener("click", () => close());
  document.addEventListener("fullscreenchange", () => {
    if (document.fullscreenElement === root) {
      if (!session) {
        void document.exitFullscreen().catch(() => {});
        return;
      }
      root.dataset.presentation = "native";
      if (!root.contains(document.activeElement)) exit.focus({ preventScroll: true });
    } else if (session && root.dataset.presentation === "native") finish();
  });

  function handleKey(event) {
    if (event.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (event.key === "Tab") {
      const focusable = [...root.querySelectorAll("button, [href], textarea, input, select, [tabindex]")]
        .filter((element) => element.tabIndex >= 0 && !element.disabled &&
          !element.closest("[inert]") && element.getClientRects().length);
      const first = focusable[0];
      const last = focusable.at(-1);
      if (first && (event.shiftKey ? document.activeElement === first : document.activeElement === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    }
  }
  window.addEventListener("pagehide", () => close(false));
  return { close, get active() { return Boolean(session); } };
}

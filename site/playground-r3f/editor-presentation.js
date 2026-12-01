import { colorCode } from "../static/code-color.js";
import { mountPresentation } from "../static/live-presentation.js";
import "../static/live-presentation.css";

export function mountEditorPresentation(page, syncPanel) {
  const editor = page.querySelector("#code-editor");
  const field = editor.parentElement;
  const highlight = field.querySelector(".editor-highlight");
  let composing = false;

  function syncScroll() {
    highlight.scrollTop = editor.scrollTop;
    highlight.scrollLeft = editor.scrollLeft;
  }

  function syncSize() {
    highlight.style.width = editor.clientWidth + "px";
    highlight.style.height = editor.clientHeight + "px";
    syncScroll();
  }

  function updateHighlight() {
    if (composing) return;
    colorCode(highlight, editor.value);
    field.dataset.highlighted = "";
    syncSize();
  }

  editor.addEventListener("input", updateHighlight);
  editor.addEventListener("scroll", syncScroll, { passive: true });
  editor.addEventListener("compositionstart", () => {
    composing = true;
    delete field.dataset.highlighted;
  });
  editor.addEventListener("compositionend", () => {
    composing = false;
    updateHighlight();
  });
  new ResizeObserver(syncSize).observe(editor);
  mountPresentation(page, page.querySelector("[data-enter-presentation]"), syncPanel);
  return updateHighlight;
}

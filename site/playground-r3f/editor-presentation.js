import { colorCode } from "../static/code-color.js";
import { mountPresentation } from "../static/live-presentation.js";
import "../static/live-presentation.css";

export function mountEditorPresentation(page, syncPanel) {
  const editor = page.querySelector("#code-editor");
  const field = editor.parentElement;
  const highlight = field.querySelector(".editor-highlight");
  let composing = false;
  let recordedScroll = { top: 0, left: 0 };
  let width = editor.clientWidth;
  let height = editor.clientHeight;

  function syncScroll() {
    if (editor.clientWidth === width && editor.clientHeight === height) {
      recordedScroll = { top: editor.scrollTop, left: editor.scrollLeft };
    }
    highlight.scrollTop = editor.scrollTop;
    highlight.scrollLeft = editor.scrollLeft;
  }

  function syncSize() {
    width = editor.clientWidth;
    height = editor.clientHeight;
    highlight.style.width = width + "px";
    highlight.style.height = height + "px";
    syncScroll();
  }

  function restoreScroll({ top, left }) {
    field.style.removeProperty("--editor-scroll-tail");
    const tail = top - Math.max(0, editor.scrollHeight - editor.clientHeight);
    // A taller or wider editor can shorten the scroll range near the end of the draft.
    // Keep enough space after the last line to retain the editor's scroll position.
    if (tail > 0) field.style.setProperty("--editor-scroll-tail", tail + "px");
    editor.scrollTop = top;
    editor.scrollLeft = left;
    syncSize();
  }

  function preserveScroll(change) {
    const position = { top: editor.scrollTop, left: editor.scrollLeft };
    change();
    restoreScroll(position);
  }

  function updateHighlight() {
    if (composing) return;
    const tokens = document.createDocumentFragment();
    colorCode(tokens, editor.value);
    const contents = document.createDocumentFragment();
    function appendLine() {
      const line = document.createElement("span");
      line.className = "editor-line";
      contents.append(line);
      return line;
    }

    let line = appendLine();
    for (const token of tokens.childNodes) {
      const lines = token.textContent.split("\n");
      for (const [index, text] of lines.entries()) {
        if (index > 0) {
          contents.append("\n");
          line = appendLine();
        }
        if (!text) continue;
        if (token.nodeType === Node.ELEMENT_NODE) {
          const part = token.cloneNode(false);
          part.textContent = text;
          line.append(part);
        } else {
          line.append(text);
        }
      }
    }
    highlight.replaceChildren(contents);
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
  new ResizeObserver(() => {
    if (editor.clientWidth !== width || editor.clientHeight !== height) restoreScroll(recordedScroll);
  }).observe(editor);
  mountPresentation(page, page.querySelector("[data-enter-presentation]"), syncPanel, preserveScroll);
  return {
    updateHighlight,
    preserveScroll,
    revealRange([start, end]) {
      editor.focus({ preventScroll: true });
      // Collapsing at the start first scrolls the native textarea to the cue.
      editor.setSelectionRange(start, start);
      editor.setSelectionRange(start, end);
      editor.scrollIntoView({ block: "nearest" });
      const line = editor.value.slice(0, start).split("\n").length - 1;
      const offset = highlight.querySelectorAll(".editor-line")[line]?.offsetTop;
      if (Number.isFinite(offset)) editor.scrollTop = Math.max(0, offset - 30);
      syncScroll();
    },
  };
}

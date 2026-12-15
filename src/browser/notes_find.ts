// ⌘F in a task's notes, as in moon: a find bar over the notes; Enter and ⇧Enter step through
// the matches, Escape puts the cursor back in the notes on the match.

import { createElement } from "./dom_helpers.js";

/** Every start offset of `needle` in `text`, case ignored. */
export function findMatchOffsets(text: string, needle: string): number[] {
  if (!needle) return [];
  const haystack = text.toLowerCase();
  const lowered = needle.toLowerCase();
  const offsets: number[] = [];
  for (let at = haystack.indexOf(lowered); at >= 0; at = haystack.indexOf(lowered, at + 1)) offsets.push(at);
  return offsets;
}

/**
 * Returns the find bar (hidden until ⌘F in the notes) and the box that now holds the notes,
 * with a layer over them that marks the current match while the focus is in the bar.
 */
export function attachNotesFind(notes: HTMLTextAreaElement): [HTMLElement, HTMLElement] {
  const highlight = createElement("div", { class: "notes-highlight hidden" });
  const box = createElement("div", { class: "notes-box" }, notes, highlight);
  notes.addEventListener("scroll", () => (highlight.scrollTop = notes.scrollTop));
  // Back in the notes, the real selection shows the match and the text may change under the mark.
  notes.addEventListener("focus", () => highlight.classList.add("hidden"));
  const markMatch = (start: number, length: number) => {
    highlight.replaceChildren(
      notes.value.slice(0, start),
      createElement("mark", {}, notes.value.slice(start, start + length)),
      `${notes.value.slice(start + length)}\n`,
    );
    highlight.style.height = `${notes.offsetHeight}px`;
    highlight.classList.remove("hidden");
    highlight.scrollTop = notes.scrollTop;
  };
  const input = createElement("input", { class: "notes-find-input", placeholder: "find in notes" });
  const count = createElement("span", { class: "subtle notes-find-count" }, "");
  const bar = createElement("div", { class: "notes-find hidden" }, input, count);
  let current = -1;

  const showMatch = (step: 1 | -1 | 0) => {
    const offsets = findMatchOffsets(notes.value, input.value);
    if (!offsets.length) {
      current = -1;
      highlight.classList.add("hidden");
      count.textContent = input.value ? "no match" : "";
      return;
    }
    if (step === 0) {
      // Typing: the first match at or after the cursor.
      const from = notes.selectionStart;
      current = Math.max(0, offsets.findIndex((offset) => offset >= from));
    } else current = (current + step + offsets.length) % offsets.length;
    const start = offsets[current]!;
    notes.setSelectionRange(start, start + input.value.length);
    scrollNotesToOffset(notes, start);
    markMatch(start, input.value.length);
    count.textContent = `${current + 1} of ${offsets.length}`;
  };

  notes.addEventListener("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "f") {
      event.preventDefault();
      event.stopPropagation();
      bar.classList.remove("hidden");
      const selected = notes.value.slice(notes.selectionStart, notes.selectionEnd);
      if (selected && !selected.includes("\n")) input.value = selected;
      input.focus();
      input.select();
      showMatch(0);
    }
  });
  input.addEventListener("input", () => showMatch(0));
  input.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Enter") {
      event.preventDefault();
      showMatch(event.shiftKey ? -1 : 1);
    } else if (event.key === "Escape") {
      event.preventDefault();
      bar.classList.add("hidden");
      highlight.classList.add("hidden");
      const { selectionStart, selectionEnd } = notes;
      notes.focus();
      notes.setSelectionRange(selectionStart, selectionEnd);
    } else if ((event.metaKey || event.ctrlKey) && event.key === "f") {
      event.preventDefault();
      input.select();
    }
  });
  return [bar, box];
}

/** Scrolls the notes box so the line holding `offset` sits a third of the way down. */
function scrollNotesToOffset(notes: HTMLTextAreaElement, offset: number): void {
  const mirror = createElement("div", {});
  const style = getComputedStyle(notes);
  Object.assign(mirror.style, {
    position: "absolute", visibility: "hidden", whiteSpace: "pre-wrap", overflowWrap: "break-word",
    width: `${notes.clientWidth}px`, font: style.font, padding: style.padding, lineHeight: style.lineHeight, letterSpacing: style.letterSpacing,
  });
  mirror.textContent = notes.value.slice(0, offset);
  const marker = createElement("span", {}, "|");
  mirror.append(marker);
  document.body.append(mirror);
  const top = marker.offsetTop;
  mirror.remove();
  notes.scrollTop = Math.max(0, top - notes.clientHeight / 3);
}

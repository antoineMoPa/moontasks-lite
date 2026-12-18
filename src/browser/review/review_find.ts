// ⌘F in the review: a find bar over the diff. It searches the diff's lines, not the page, since
// hunks out of view are not drawn yet; stepping to a match draws its hunk and scrolls to it.
// Enter and ⇧Enter step through the matches, Escape closes the bar.

import type { DiffFile } from "../../board_types.js";
import { createElement } from "../dom_helpers.js";

export interface ReviewMatch {
  hunkId: string;
  line: number;
  start: number;
}

export interface ReviewFindHost {
  diff: HTMLElement;
  /** The files shown: none while the review loads. Folded and binary files are left out of the search. */
  readShownFiles(): DiffFile[];
  /** Draw the hunk's rows now if they wait for the scroll to come near. */
  fillHunk(hunkId: string): void;
}

export interface ReviewFind {
  /** The diff was drawn again, or a hunk filled in: mark the matches in the rows now there. */
  refreshFindMarks(): void;
}

/** Most marks painted at once: past it, a one-letter search over a big diff would stall the page. */
const MOST_PAINTED_MARKS = 2000;

/** Every match of `needle` in the files' lines, case ignored, in the order the diff shows them. */
export function findReviewMatches(files: DiffFile[], needle: string): ReviewMatch[] {
  if (!needle) return [];
  const lowered = needle.toLowerCase();
  const matches: ReviewMatch[] = [];
  for (const file of files) {
    for (const hunk of file.hunks) {
      hunk.lines.forEach((line, index) => {
        const text = line.text.toLowerCase();
        for (let at = text.indexOf(lowered); at >= 0; at = text.indexOf(lowered, at + lowered.length)) {
          matches.push({ hunkId: hunk.id, line: index, start: at });
        }
      });
    }
  }
  return matches;
}

export function installReviewFind(host: ReviewFindHost): ReviewFind {
  const input = createElement("input", { class: "review-find__input", placeholder: "find in diff", spellcheck: "false" });
  const count = createElement("span", { class: "review-find__count" }, "");
  const previous = createElement("button", { class: "btn-quiet", title: "previous match (⇧↩)" }, "↑");
  const next = createElement("button", { class: "btn-quiet", title: "next match (↩)" }, "↓");
  const bar = createElement("div", { class: "review-find hidden" }, input, count, previous, next);
  document.querySelector(".review-page")!.append(bar);
  let matches: ReviewMatch[] = [];
  let current = -1;

  const isOpen = () => !bar.classList.contains("hidden");
  const describeCount = () => {
    count.textContent = !input.value ? "" : matches.length ? `${current + 1} of ${matches.length}` : "no match";
  };
  const paintMarks = () => {
    const all: Range[] = [];
    let currentRange: Range | null = null;
    matches.forEach((match, index) => {
      if (all.length >= MOST_PAINTED_MARKS && index !== current) return;
      const range = findMatchRange(host.diff, match, input.value.length);
      if (!range) return;
      if (index === current) currentRange = range;
      else all.push(range);
    });
    CSS.highlights.set("review-find", new Highlight(...all));
    CSS.highlights.set("review-find-current", currentRange ? new Highlight(currentRange) : new Highlight());
  };
  const clearMarks = () => {
    CSS.highlights.delete("review-find");
    CSS.highlights.delete("review-find-current");
  };
  const showCurrentMatch = () => {
    const match = matches[current];
    if (match) {
      host.fillHunk(match.hunkId);
      findMatchRow(host.diff, match)?.scrollIntoView({ block: "center" });
    }
    describeCount();
    paintMarks();
  };
  const stepMatch = (step: 1 | -1) => {
    if (!matches.length) return;
    current = (current + step + matches.length) % matches.length;
    showCurrentMatch();
  };
  const searchAgain = () => {
    matches = findReviewMatches(host.readShownFiles(), input.value);
    // Typing: the first match from the top of the view down, else the first of all.
    const viewTop = host.diff.getBoundingClientRect().top;
    const below = matches.findIndex((match) => (findHunkRows(host.diff, match.hunkId)?.getBoundingClientRect().bottom ?? -Infinity) > viewTop);
    current = matches.length ? Math.max(0, below) : -1;
    showCurrentMatch();
  };
  const openFindBar = () => {
    bar.classList.remove("hidden");
    const selected = window.getSelection()?.toString() ?? "";
    if (selected && !selected.includes("\n")) input.value = selected;
    input.focus();
    input.select();
    searchAgain();
  };
  const closeFindBar = () => {
    bar.classList.add("hidden");
    clearMarks();
  };

  document.addEventListener("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.code === "KeyF") {
      event.preventDefault();
      event.stopPropagation();
      openFindBar();
    } else if (event.key === "Escape" && isOpen() && event.target !== input && !(event.target instanceof HTMLTextAreaElement)) {
      closeFindBar();
    }
  }, true);
  input.addEventListener("input", searchAgain);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      stepMatch(event.shiftKey ? -1 : 1);
    } else if (event.key === "Escape") {
      event.preventDefault();
      closeFindBar();
    }
  });
  previous.addEventListener("click", () => stepMatch(-1));
  next.addEventListener("click", () => stepMatch(1));

  let refreshQueued = false;
  return {
    refreshFindMarks() {
      if (!isOpen() || refreshQueued) return;
      refreshQueued = true;
      requestAnimationFrame(() => {
        refreshQueued = false;
        // A reload may have changed the lines: search again, but leave the scroll where it is.
        const kept = matches[current];
        matches = findReviewMatches(host.readShownFiles(), input.value);
        const same = kept ? matches.findIndex((match) => match.hunkId === kept.hunkId && match.line === kept.line && match.start === kept.start) : -1;
        current = same >= 0 ? same : Math.min(current, matches.length - 1);
        describeCount();
        paintMarks();
      });
    },
  };
}

function findHunkRows(diff: HTMLElement, hunkId: string): HTMLElement | null {
  return diff.querySelector<HTMLElement>(`.hunk__rows[data-hunk-id="${CSS.escape(hunkId)}"]`);
}

function findMatchRow(diff: HTMLElement, match: ReviewMatch): HTMLElement | null {
  return findHunkRows(diff, match.hunkId)?.querySelector<HTMLElement>(`.diff-row[data-index="${match.line}"]`) ?? null;
}

/** The match's text in its drawn row, across the syntax and word-diff spans; null while the hunk is not drawn. */
function findMatchRange(diff: HTMLElement, match: ReviewMatch, length: number): Range | null {
  const code = findMatchRow(diff, match)?.querySelector(".diff-code");
  if (!code) return null;
  const range = document.createRange();
  const end = match.start + length;
  let seen = 0;
  let started = false;
  const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const size = node.textContent!.length;
    if (!started && match.start < seen + size) {
      range.setStart(node, match.start - seen);
      started = true;
    }
    if (started && end <= seen + size) {
      range.setEnd(node, end - seen);
      return range;
    }
    seen += size;
  }
  return null;
}

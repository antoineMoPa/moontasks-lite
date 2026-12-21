// The diff of a review, as moon draws it: a card per hunk with numbered rows, a selection of
// lines with the accent bar, the speech bubble that opens the composer, and the comments
// under the lines they are on.

import type { CommentTarget, DiffFile, DiffHunk, ReviewComment, ReviewPageData, ReviewSection } from "../../board_types.js";
import { createElement } from "../dom_helpers.js";
import { captureCodeTextSelection, hasSelectedText, restoreCodeTextSelection } from "./code_text_selection.js";
import { isPictureFile, renderPictureCard, startPictureRedraw } from "./review_pictures.js";
import { highlightCodeLine } from "./syntax_tokens.js";
import { findChangedWordsOfHunk, markChangedWords } from "./word_diff.js";

export interface LineSelection {
  path: string;
  hunkId: string;
  first: number;
  last: number;
}

export interface DiffViewState {
  data: ReviewPageData;
  selection: LineSelection | null;
  composerOpen: boolean;
  composerText: string;
  target: CommentTarget;
  collapsedFiles: Set<string>;
}

export interface DiffViewActions {
  selectLines(selection: LineSelection | null, openComposer: boolean): void;
  setComposerText(text: string): void;
  chooseTarget(target: CommentTarget): void;
  submitComment(send: boolean): void;
  cancelComposer(): void;
  resolveComment(comment: ReviewComment): void;
  deleteComment(comment: ReviewComment): void;
  /** Fold or unfold a file, by its fold key (describeFileFoldKey). */
  toggleFile(foldKey: string): void;
  /** Open the file itself in a tab, as ⌘-click on its name does in moon. */
  openFile(file: DiffFile): void;
  /** moon's file menu, at the pointer. */
  showFileMenu(event: MouseEvent, file: DiffFile): void;
}

/** The rows of a hunk, as the minimap folds them: which kind and how long, no DOM read. */
export interface MinimapCard {
  element: HTMLElement;
  lines: { kind: "a" | "r" | "c"; length: number }[];
}
export const ROW_PITCH_PX = 19;
const LAZY_MARGIN_PX = 1500;
let lazyHunks: IntersectionObserver | null = null;
const fillersOfLazyHunks = new WeakMap<Element, () => void>();
let minimapCards: MinimapCard[] = [];
let afterHunkFilled: () => void = () => undefined;

/** Called each time a hunk out of view gets its rows: the find bar marks its matches in them. */
export function setHunkFilledListener(listener: () => void): void {
  afterHunkFilled = listener;
}

/** Draw a hunk's rows now, even far from the view: the find bar scrolls to a match in it. */
export function fillHunkOfId(container: HTMLElement, hunkId: string): void {
  const rows = container.querySelector(`.hunk__rows[data-hunk-id="${CSS.escape(hunkId)}"]`);
  if (rows && fillersOfLazyHunks.has(rows)) fillLazyHunk(rows);
}

/** The hunk cards drawn last, for the minimap to fold from. */
export function listMinimapCards(): MinimapCard[] {
  return minimapCards;
}

/** moon lays out only the hunks on screen (review/search.rs): a hunk out of view is a box of
 * its rows' height, filled when it comes within LAZY_MARGIN_PX of the viewport. */
function watchLazyHunks(container: HTMLElement): void {
  lazyHunks?.disconnect();
  lazyHunks = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) fillLazyHunk(entry.target);
    }
  }, { root: container, rootMargin: `${LAZY_MARGIN_PX}px 0px` });
}

function fillLazyHunk(rows: Element): void {
  lazyHunks?.unobserve(rows);
  const filler = fillersOfLazyHunks.get(rows);
  fillersOfLazyHunks.delete(rows);
  if (!filler) return;
  filler();
  afterHunkFilled();
}

/** A file's key in the folded set: its path, and its section on a page of every review, where a
 * path can stand in several changes. */
export function describeFileFoldKey(file: DiffFile): string {
  return file.section === undefined ? file.path : `${file.section}:${file.path}`;
}

export function renderDiffView(container: HTMLElement, state: DiffViewState, actions: DiffViewActions): void {
  const { files } = state.data.diff;
  const { sections } = state.data;
  const selectedText = captureCodeTextSelection(container);
  minimapCards = [];
  startPictureRedraw();
  watchLazyHunks(container);
  const label = sections
    ? createElement("div", { class: "diff__label" }, "reviews", createElement("b", {}, String(sections.length)), "files", createElement("b", {}, String(files.length)))
    : createElement("div", { class: "diff__label" }, state.data.diff.commit ? (/\.\./.test(state.data.diff.commit) ? "commits" : "commit") : "unstaged", createElement("b", {}, String(files.length)));
  if (!files.length && !sections?.length) {
    container.replaceChildren(label, createElement("div", { class: "empty-review" }, "No changes to review."));
    return;
  }
  const hunkIds = new Set(files.flatMap((file) => file.hunks.map((hunk) => hunk.id)));
  const orphans = state.data.comments.filter((comment) => !hunkIds.has(comment.hunkId) && !comment.resolved);
  container.replaceChildren(
    label,
    orphans.length ? renderOrphanComments(orphans, actions) : "",
    ...(sections
      ? sections.flatMap((section, sectionIndex) => [
        renderSectionBanner(section, sectionIndex),
        ...files.flatMap((file, index) => (file.section === sectionIndex ? [renderFileBlock(file, index, state, actions)] : [])),
      ])
      : files.map((file, index) => renderFileBlock(file, index, state, actions))),
    createElement("div", { style: "height:300px" }),
  );
  // Selected text outlives the redraw that its own release, or a reload, brings.
  if (selectedText && restoreCodeTextSelection(container, selectedText, fillLazyHunk)) return;
  const composer = container.querySelector<HTMLTextAreaElement>(".composer__input");
  if (composer && document.activeElement !== composer) {
    composer.focus();
    composer.setSelectionRange(composer.value.length, composer.value.length);
  }
}

function renderFileBlock(file: DiffFile, index: number, state: DiffViewState, actions: DiffViewActions): HTMLElement {
  const collapsed = state.collapsedFiles.has(describeFileFoldKey(file));
  // The arrow folds the file; the path is text to select and copy, and ⌘-click opens it.
  const arrow = createElement("span", { class: "file-title__toggle", title: collapsed ? "show the file" : "fold the file away" },
    createElement("span", { class: "file-title__arrow", style: collapsed ? "transform: rotate(-90deg)" : "" }));
  arrow.addEventListener("click", () => actions.toggleFile(describeFileFoldKey(file)));
  const path = createElement("span", { class: "file-title__path", title: "⌘-click to open the file" }, file.path);
  path.addEventListener("click", (event) => {
    if (event.metaKey || event.ctrlKey) actions.openFile(file);
  });
  const moved = file.movedFrom ? `moved from ${file.movedFrom}` : file.movedTo ? `moved to ${file.movedTo}` : "";
  const title = createElement(
    "div",
    { class: "file-title" },
    arrow,
    path,
    moved ? createElement("span", { class: "file-title__moved" }, moved) : "",
    file.status === "added" && !file.movedFrom ? createElement("span", { class: "count count--added" }, "new") : "",
    file.status === "deleted" && !file.movedTo ? createElement("span", { class: "count count--removed" }, "deleted") : "",
  );
  title.addEventListener("contextmenu", (event) => {
    // Part of the path selected: the system's own menu copies it.
    if (!hasSelectedText()) actions.showFileMenu(event, file);
  });
  const block = createElement("section", { class: `file-block${file.binary ? " is-binary" : ""}`, id: `file-${index}` }, title);
  if (collapsed) return block;
  if (isPictureFile(file)) {
    const card = renderPictureCard(file, state.data);
    minimapCards.push({ element: card, lines: [] });
    block.append(card);
  } else if (file.binary) {
    block.append(createElement("div", { class: "hunk", "data-card": "" }, "Binary or large file - not shown."));
  }
  for (const hunk of file.hunks) block.append(renderHunk(file, hunk, state, actions));
  return block;
}

/** Where a review's change starts on a page of every review: its repo, branch, commit and pull
 * request, then the subject of each review file that shows it. */
function renderSectionBanner(section: ReviewSection, index: number): HTMLElement {
  const [first] = section.reviews;
  const repoName = section.repoPath.split("/").filter(Boolean).pop() ?? section.repoLabel;
  const prs = [...new Map(section.reviews.filter((review) => review.pr).map((review) => [review.pr!, review.prUrl])).entries()];
  const facts = createElement(
    "div",
    { class: "review-section__facts" },
    createElement("span", { class: "review-section__repo", title: section.repoPath }, repoName),
    first?.branch ? createElement("span", { class: "review-section__branch" }, first.branch) : "",
    createElement("code", {}, section.commit ? shortenCommitLabel(section.commit) : "local changes"),
    ...prs.map(([pr, url]) => {
      const name = /^\d+$/.test(pr) ? `#${pr}` : pr;
      return url ? createElement("a", { class: "review-section__pr", href: url, target: "_blank", rel: "noopener" }, name) : createElement("span", {}, name);
    }),
    createElement("span", { class: "review-section__status" }, [...new Set(section.reviews.map((review) => review.status))].join(", ")),
  );
  return createElement(
    "div",
    { class: "review-section", id: `section-${index}` },
    facts,
    ...section.reviews.map((review) => createElement("div", { class: "review-section__subject" }, review.subject)),
    section.error ? createElement("div", { class: "review-section__error" }, section.error) : "",
  );
}

function renderHunk(file: DiffFile, hunk: DiffHunk, state: DiffViewState, actions: DiffViewActions): HTMLElement {
  const selection = state.selection?.hunkId === hunk.id ? state.selection : null;
  const added = hunk.lines.filter((line) => line.kind === "add").length;
  const removed = hunk.lines.filter((line) => line.kind === "del").length;
  const toolbar = createElement(
    "div",
    { class: "hunk__toolbar" },
    createElement(
      "div",
      { class: "hunk__header" },
      createElement("code", {}, hunk.header),
      added ? createElement("span", { class: "count count--added" }, `+${added}`) : "",
      removed ? createElement("span", { class: "count count--removed" }, `−${removed}`) : "",
    ),
  );
  const rows = createElement("div", { class: "hunk__rows", "data-hunk-id": hunk.id });
  const comments = state.data.comments.filter((comment) => comment.hunkId === hunk.id);
  const card = createElement("div", { class: `hunk${selection ? " is-active" : ""}`, "data-card": "" }, toolbar, rows);
  minimapCards.push({
    element: card,
    lines: hunk.lines.map((line) => ({ kind: line.kind === "add" ? "a" : line.kind === "del" ? "r" : "c", length: line.text.length })),
  });
  const fillRows = () => {
    rows.style.height = "";
    fillHunkRows(rows, file, hunk, comments, selection, state, actions);
  };
  // A hunk with a selection or a comment is drawn now: its height is not just its rows.
  if (selection || comments.length) fillRows();
  else {
    rows.style.height = `${hunk.lines.length * ROW_PITCH_PX}px`;
    fillersOfLazyHunks.set(rows, fillRows);
    lazyHunks?.observe(rows);
  }
  attachLineSelection(rows, file.path, hunk.id, state, actions);
  return card;
}

function fillHunkRows(rows: HTMLElement, file: DiffFile, hunk: DiffHunk, comments: ReviewComment[], selection: LineSelection | null, state: DiffViewState, actions: DiffViewActions): void {
  const changedWords = findChangedWordsOfHunk(hunk.lines);
  hunk.lines.forEach((line, index) => {
    const selected = !!selection && index >= selection.first && index <= selection.last;
    const kind = line.kind === "add" ? "a" : line.kind === "del" ? "r" : "c";
    const code = createElement("code", { class: "diff-code" });
    highlightCodeLine(line.text, code);
    // A blank line with nothing in it would be left out of the copied text.
    if (!line.text) code.append(createElement("br"));
    markChangedWords(code, changedWords.get(index) ?? []);
    const row = createElement(
      "div",
      { class: `diff-row ${line.kind === "add" ? "is-added" : line.kind === "del" ? "is-removed" : "is-context"}${selected ? " is-selected" : ""}`, "data-kind": kind },
      createElement("span", { class: "diff-num diff-num--old" }, line.oldNumber?.toString() ?? ""),
      createElement("span", { class: "diff-num diff-num--new" }, line.newNumber?.toString() ?? ""),
      createElement("span", { class: "diff-mark" }, line.kind === "add" ? "+" : line.kind === "del" ? "−" : " "),
      code,
    );
    row.dataset.index = String(index);
    if (selection && index === selection.last && !state.composerOpen) {
      const bubble = createElement("span", { class: "comment-bubble", title: "comment on these lines" }, createElement("i"), createElement("i"), createElement("i"));
      bubble.addEventListener("pointerdown", (event) => event.stopPropagation());
      bubble.addEventListener("click", () => {
        window.getSelection()?.removeAllRanges();
        actions.selectLines(selection, true);
      });
      row.append(bubble);
    }
    rows.append(row);
    if (selection && index === selection.last && state.composerOpen) rows.append(renderComposer(file, hunk, selection, state, actions));
    for (const comment of comments.filter((candidate) => candidate.lastLine === index)) rows.append(renderInlineComment(comment, actions));
  });
}

/** Click a line, drag across lines, or shift-click to grow the selection - within one hunk.
 * A drag over the code also selects its text, to copy; one down the line numbers selects only lines. */
function attachLineSelection(rows: HTMLElement, path: string, hunkId: string, state: DiffViewState, actions: DiffViewActions): void {
  rows.addEventListener("pointerdown", (down) => {
    const startRow = (down.target as HTMLElement).closest<HTMLElement>(".diff-row");
    // A ctrl-click is macOS's right click: its menu copies the text already selected.
    if (!startRow || down.button !== 0 || down.ctrlKey) return;
    // A press on selected text would drag that text away instead of selecting anew.
    window.getSelection()?.removeAllRanges();
    const selectsText = !down.shiftKey && !(down.target as HTMLElement).closest(".diff-num, .diff-mark");
    const start = Number(startRow.dataset.index);
    const current = state.selection;
    const anchor = down.shiftKey && current?.hunkId === hunkId ? current.first : start;
    let last = start;
    const paintSelection = () => {
      const [first, end] = [Math.min(anchor, last), Math.max(anchor, last)];
      for (const row of rows.querySelectorAll<HTMLElement>(".diff-row")) {
        const index = Number(row.dataset.index);
        row.classList.toggle("is-selected", index >= first && index <= end);
      }
    };
    const extendSelection = (move: PointerEvent) => {
      const row = document.elementFromPoint(move.clientX, move.clientY)?.closest<HTMLElement>(".diff-row");
      if (row && rows.contains(row)) {
        last = Number(row.dataset.index);
        paintSelection();
      }
    };
    const finishSelection = () => {
      window.removeEventListener("pointermove", extendSelection);
      window.removeEventListener("pointerup", finishSelection);
      window.removeEventListener("pointercancel", finishSelection);
      const [first, end] = [Math.min(anchor, last), Math.max(anchor, last)];
      // Text picked in the lines already selected: nothing to redraw.
      if (hasSelectedText() && current?.hunkId === hunkId && current.first === first && current.last === end) return;
      actions.selectLines({ path, hunkId, first, last: end }, false);
    };
    paintSelection();
    window.addEventListener("pointermove", extendSelection);
    window.addEventListener("pointerup", finishSelection);
    window.addEventListener("pointercancel", finishSelection);
    if (!selectsText) down.preventDefault();
  });
}

function renderComposer(file: DiffFile, hunk: DiffHunk, selection: LineSelection, state: DiffViewState, actions: DiffViewActions): HTMLElement {
  const count = selection.last - selection.first + 1;
  const input = createElement("textarea", { class: "composer__input", placeholder: "what should change here?", rows: "3" });
  input.value = state.composerText;
  input.addEventListener("input", () => actions.setComposerText(input.value));
  input.addEventListener("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      actions.submitComment(true);
    }
    if (event.key === "Escape" && !input.value.trim()) actions.cancelComposer();
  });
  const targetLabel = describeTarget(state.target, state.data);
  const send = createElement("button", { class: "btn", title: "⌘↩" }, "terminalId" in state.target ? `send to \`${targetLabel}\`` : `new ${targetLabel} run`);
  send.addEventListener("click", () => actions.submitComment(true));
  const hold = createElement("button", { class: "btn" }, "hold for batch");
  hold.addEventListener("click", () => actions.submitComment(false));
  const cancel = createElement("button", { class: "btn" }, "cancel");
  cancel.addEventListener("click", () => actions.cancelComposer());
  return createElement(
    "div",
    { class: "composer", "data-note": "" },
    createElement("div", { class: "composer__meta" }, `${file.path} ${hunk.header} · ${count} line${count === 1 ? "" : "s"}`),
    input,
    createElement("div", { class: "composer__bar" }, renderTargetSelect(state, actions), send, hold, cancel),
  );
}

/** moon's agent select: the task's running agents, then a new run of an installed agent. */
export function renderTargetSelect(state: DiffViewState, actions: DiffViewActions): HTMLElement {
  const button = createElement("button", { class: "select__button" }, describeTarget(state.target, state.data), createElement("span", { class: "select__chev" }));
  const select = createElement("div", { class: "select" }, button);
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    if (select.querySelector(".menu")) return closeMenu();
    button.classList.add("is-open");
    const item = (label: string, target: CommentTarget) => {
      const chosen = JSON.stringify(target) === JSON.stringify(state.target);
      const element = createElement("div", { class: `menu__item${chosen ? " is-chosen" : ""}` }, label);
      element.addEventListener("click", (click) => {
        click.stopPropagation();
        closeMenu();
        actions.chooseTarget(target);
      });
      return element;
    };
    const menu = createElement(
      "div",
      { class: "menu", role: "listbox" },
      state.data.runningAgents.length ? createElement("div", { class: "menu__label" }, "this task") : "",
      ...state.data.runningAgents.map((agent) => item(`${agent.name} · running`, { terminalId: agent.terminalId })),
      createElement("div", { class: "menu__label" }, "new agent"),
      item("Claude", { agent: "claude" }),
      item("Codex", { agent: "codex" }),
    );
    select.append(menu);
    setTimeout(() => document.addEventListener("click", closeMenu, { once: true }));
  });
  function closeMenu() {
    select.querySelector(".menu")?.remove();
    button.classList.remove("is-open");
  }
  return select;
}

export function describeTarget(target: CommentTarget, data: ReviewPageData): string {
  if ("terminalId" in target) return data.runningAgents.find((agent) => agent.terminalId === target.terminalId)?.name ?? "agent";
  return target.agent === "claude" ? "Claude" : "Codex";
}

function renderInlineComment(comment: ReviewComment, actions: DiffViewActions): HTMLElement {
  const resolve = createElement("button", { class: "btn-quiet" }, comment.resolved ? "reopen" : "resolve");
  resolve.addEventListener("click", () => actions.resolveComment(comment));
  const remove = createElement("button", { class: "btn-quiet btn-quiet--warn" }, "delete");
  remove.addEventListener("click", () => actions.deleteComment(comment));
  const status =
    comment.dispatch.state === "sent" ? `Told \`${comment.dispatch.to}\`.` :
    comment.dispatch.state === "failed" ? `Not sent: ${comment.dispatch.reason}` :
    "held for batch";
  return createElement(
    "div",
    { class: "inline-comment", "data-note": "", style: comment.resolved ? "opacity:.55" : "" },
    createElement(
      "div",
      { class: "inline-comment__head" },
      createElement("span", { class: "inline-comment__tag" }, comment.resolved ? "resolved" : "comment"),
      createElement("span", { class: "inline-comment__status" }, status),
      createElement("span", { class: "inline-comment__actions" }, resolve, remove),
    ),
    createElement("p", { class: "inline-comment__text" }, comment.text),
  );
}

/** Comments whose hunk is gone from the diff: shown on top with the lines they were on. */
function renderOrphanComments(comments: ReviewComment[], actions: DiffViewActions): HTMLElement {
  return createElement(
    "div",
    { class: "orphans" },
    ...comments.map((comment) => {
      const element = renderInlineComment(comment, actions);
      element.append(createElement("pre", {}, comment.patchExcerpt));
      return element;
    }),
  );
}

/** A commit, or each end of a range (`base..tip`, `base...tip`), cut to 7 characters when it is a sha. */
export function shortenCommitLabel(commit: string): string {
  return commit.replace(/\b[0-9a-f]{8,40}\b/g, (sha) => sha.slice(0, 7));
}

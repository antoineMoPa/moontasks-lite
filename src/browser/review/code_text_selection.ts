// The text selected in the diff's code, held as places in the diff (hunk, line, character) and
// not as DOM nodes: the review redraws all its rows on a click or a reload, and the text a
// person is about to copy has to stay selected through it.

interface CodePosition {
  hunkId: string;
  line: string;
  offset: number;
}

export interface CodeTextSelection {
  start: CodePosition;
  end: CodePosition;
  /** Dragged from its end to its start. */
  backward: boolean;
}

export function hasSelectedText(): boolean {
  return !!window.getSelection()?.toString();
}

/** The selection, cut to the code it covers; null when it covers none. */
export function captureCodeTextSelection(container: HTMLElement): CodeTextSelection | null {
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (!range.intersectsNode(container)) return null;
  const codes = [...container.querySelectorAll<HTMLElement>(".diff-row .diff-code")].filter((code) => range.intersectsNode(code));
  const [first, last] = [codes[0], codes[codes.length - 1]];
  if (!first || !last) return null;
  const start = describeCodePosition(first, first.contains(range.startContainer) ? countTextBefore(first, range.startContainer, range.startOffset) : 0);
  const end = describeCodePosition(last, last.contains(range.endContainer) ? countTextBefore(last, range.endContainer, range.endOffset) : last.textContent!.length);
  if (!start || !end) return null;
  return { start, end, backward: selection.anchorNode !== range.startContainer || selection.anchorOffset !== range.startOffset };
}

/** Select the same text in the redrawn rows. `fillHunk` draws a hunk's rows if they are not yet.
 * False when the text is gone from the diff. */
export function restoreCodeTextSelection(container: HTMLElement, selected: CodeTextSelection, fillHunk: (rows: Element) => void): boolean {
  const start = findDomPosition(container, selected.start, fillHunk);
  const end = findDomPosition(container, selected.end, fillHunk);
  if (!start || !end) return false;
  const [anchor, focus] = selected.backward ? [end, start] : [start, end];
  window.getSelection()?.setBaseAndExtent(anchor.node, anchor.offset, focus.node, focus.offset);
  return true;
}

function describeCodePosition(code: HTMLElement, offset: number): CodePosition | null {
  const hunkId = code.closest<HTMLElement>(".hunk__rows")?.dataset.hunkId;
  const line = code.closest<HTMLElement>(".diff-row")?.dataset.index;
  return hunkId !== undefined && line !== undefined ? { hunkId, line, offset } : null;
}

function countTextBefore(code: HTMLElement, node: Node, offset: number): number {
  const before = document.createRange();
  before.selectNodeContents(code);
  before.setEnd(node, offset);
  return before.toString().length;
}

function findDomPosition(container: HTMLElement, position: CodePosition, fillHunk: (rows: Element) => void): { node: Node; offset: number } | null {
  const rows = container.querySelector(`.hunk__rows[data-hunk-id="${CSS.escape(position.hunkId)}"]`);
  if (!rows) return null;
  fillHunk(rows);
  const code = rows.querySelector(`.diff-row[data-index="${position.line}"] .diff-code`);
  if (!code) return null;
  const texts = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
  let left = position.offset;
  for (let text = texts.nextNode(); text; text = texts.nextNode()) {
    const length = text.nodeValue!.length;
    if (left <= length) return { node: text, offset: left };
    left -= length;
  }
  return { node: code, offset: code.childNodes.length };
}

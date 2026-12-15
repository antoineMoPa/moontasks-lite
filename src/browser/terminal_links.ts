// Links in a terminal, as egui_tty's links.rs and pointer.rs do it in moon: an OSC 8 link
// (wterm draws it as `a.term-link`) or a printed http(s) URL, found by reading the row back as
// text. A click that does not drag opens it. The link belongs to the terminal even while the
// program reads the mouse (codex, claude): a press on a link is not reported, nor its release.
// Shift still selects anywhere; ⌘-click keeps the browser's own meaning (a new tab).

import type { WTerm } from "@wterm/dom";

/** What a printed URL starts with to count as one (moon also has file:// and ftp://). */
const SCHEMES = ["https://", "http://"];
/** Trailing characters a URL gives back: a full stop, a closing bracket, a quote. */
const GIVEN_BACK = new Set([".", ",", ";", ":", "!", "?", ")", "]", "}", ">", "'", '"']);
const CLICK_SLOP_PX = 3;

/** The span of the URL covering `at` in a line of text, if there is one. */
export function findUrlInLine(line: string, at: number): { start: number; end: number } | null {
  for (const scheme of SCHEMES) {
    let from = 0;
    for (let start = line.indexOf(scheme, from); start >= 0; start = line.indexOf(scheme, from)) {
      let end = start + scheme.length;
      while (end < line.length && !/[\s\u0000-\u001f]/.test(line[end]!)) end += 1;
      while (end > start + scheme.length && GIVEN_BACK.has(line[end - 1]!)) end -= 1;
      if (end > start + scheme.length && at >= start && at < end) return { start, end };
      from = start + 1;
    }
  }
  return null;
}

/** Listens on the tab around the terminal, in the capture phase, so it runs before wterm. */
export function installTerminalLinks(container: HTMLElement, terminal: WTerm, openLink: (url: string) => void): () => void {
  let pressed: { url: string; x: number; y: number; owned: boolean; outside: boolean } | null = null;
  let openedOnThisClick = false;
  let hoverFrame = 0;

  const reportsMouse = () => (terminal.bridge?.mouseTracking?.() ?? 0) !== 0;

  const onMouseDown = (event: MouseEvent) => {
    openedOnThisClick = false;
    pressed = null;
    if (event.button !== 0 || event.shiftKey || event.altKey || event.detail > 1) return;
    const outside = event.metaKey || event.ctrlKey;
    // wterm hands a ⌘-clicked OSC 8 link to the browser itself.
    if (outside && event.target instanceof Element && event.target.closest("a.term-link")) return;
    const url = findLinkAtPointer(terminal, event);
    if (!url) return;
    // moon: decide ownership on the press and keep it through the release.
    const owned = reportsMouse();
    pressed = { url, x: event.clientX, y: event.clientY, owned, outside };
    if (owned) {
      event.stopPropagation();
      event.preventDefault();
    }
  };
  const onMouseUp = (event: MouseEvent) => {
    const press = pressed;
    pressed = null;
    if (!press || event.button !== 0) return;
    if (press.owned) event.stopPropagation();
    const still = Math.hypot(event.clientX - press.x, event.clientY - press.y) < CLICK_SLOP_PX;
    // A drag that started on a link is a selection, not a click.
    if (!still || (!press.owned && window.getSelection()?.toString())) return;
    openedOnThisClick = true;
    if (press.outside) window.open(press.url, "_blank", "noopener,noreferrer");
    else openLink(press.url);
  };
  const onClick = (event: MouseEvent) => {
    if (!openedOnThisClick) return;
    openedOnThisClick = false;
    event.preventDefault();
    event.stopPropagation();
    terminal.focus();
  };
  const onMouseMove = (event: MouseEvent) => {
    if (hoverFrame || event.buttons) return;
    hoverFrame = requestAnimationFrame(() => {
      hoverFrame = 0;
      terminal.element.classList.toggle("term-link-hover", !!findLinkAtPointer(terminal, event));
    });
  };

  container.addEventListener("mousedown", onMouseDown, true);
  container.addEventListener("mouseup", onMouseUp, true);
  container.addEventListener("click", onClick, true);
  container.addEventListener("mousemove", onMouseMove);
  return () => {
    cancelAnimationFrame(hoverFrame);
    container.removeEventListener("mousedown", onMouseDown, true);
    container.removeEventListener("mouseup", onMouseUp, true);
    container.removeEventListener("click", onClick, true);
    container.removeEventListener("mousemove", onMouseMove);
  };
}

/** The OSC 8 link under the pointer first (it says exactly where it goes), then a printed URL. */
function findLinkAtPointer(terminal: WTerm, event: MouseEvent): string | null {
  if (!(event.target instanceof Element) || !terminal.element.contains(event.target)) return null;
  const anchor = event.target.closest<HTMLAnchorElement>("a.term-link");
  if (anchor?.href) return anchor.href;
  const row = event.target.closest<HTMLElement>(".term-row");
  return row ? findPrintedUrlAtPoint(terminal, row, event.clientX, event.clientY) : null;
}

/**
 * Read the row under the pointer as text, with the rows the terminal soft-wrapped it onto,
 * and find the URL at the pointer's character.
 */
function findPrintedUrlAtPoint(terminal: WTerm, row: HTMLElement, x: number, y: number): string | null {
  const offset = findTextOffsetAtPoint(row, x, y);
  if (offset === null) return null;
  let before = "";
  for (let previous = row.previousElementSibling; isRowLike(previous) && doesRowWrap(terminal, previous); previous = previous.previousElementSibling) {
    before = (previous.textContent ?? "") + before;
  }
  let after = "";
  for (let current: Element = row; doesRowWrap(terminal, current) && isRowLike(current.nextElementSibling);) {
    current = current.nextElementSibling!;
    after += current.textContent ?? "";
  }
  const line = before + (row.textContent ?? "") + after;
  const found = findUrlInLine(line, before.length + offset);
  return found ? line.slice(found.start, found.end) : null;
}

function isRowLike(element: Element | null): element is HTMLElement {
  return element instanceof HTMLElement && element.classList.contains("term-row");
}

/**
 * Whether the terminal carried this row on to the next one (moon's is_wrapped). Live rows ask
 * the core; history rows, which wterm draws padded to the width, wrap when their last cell is
 * not blank.
 */
function doesRowWrap(terminal: WTerm, row: Element): boolean {
  const index = findLiveRowIndex(terminal, row);
  const metadata = index === null ? null : terminal.bridge?.getRowMetadata?.(index);
  if (metadata) return metadata.wrapsToNext;
  const text = row.textContent ?? "";
  return text.length >= terminal.cols && !/\s$/.test(text);
}

/** The screen row (0 at the top) a mounted live row draws, or null for a history row. */
function findLiveRowIndex(terminal: WTerm, row: Element): number | null {
  if (row.classList.contains("term-scrollback-row") || !row.parentElement) return null;
  const live = [...row.parentElement.children].filter((child) => isRowLike(child) && !child.classList.contains("term-scrollback-row"));
  const index = live.indexOf(row) - (live.length - terminal.rows);
  return index >= 0 && index < terminal.rows ? index : null;
}

/** The index, in the row's text, of the character under the point. */
function findTextOffsetAtPoint(row: HTMLElement, x: number, y: number): number | null {
  const caret = document.caretRangeFromPoint?.(x, y);
  if (!caret || !row.contains(caret.startContainer)) return null;
  const node = caret.startContainer;
  let at = caret.startOffset;
  // The caret falls between characters: step back when the pointer is on the left one.
  if (node.nodeType === Node.TEXT_NODE && at > 0) {
    const range = document.createRange();
    range.setStart(node, at - 1);
    range.setEnd(node, at);
    if (range.getBoundingClientRect().right > x) at -= 1;
  }
  const before = document.createRange();
  before.setStart(row, 0);
  before.setEnd(node, at);
  return before.toString().length;
}

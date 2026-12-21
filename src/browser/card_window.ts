// A column draws only the cards in view: the ones its list scrolls past and, sideways, only in
// columns the board shows. Two spacers stand in for the rest, sized from heights measured once a
// card was drawn, so the scrollbar keeps its length.

import { createElement } from "./dom_helpers.js";

/** One row of a column: a card, or the day line above one. */
export interface CardWindowItem {
  key: string;
  /** The task a card row shows; none for a day line. */
  taskId?: string;
  /** The height to assume before the row was ever drawn. */
  estimatedHeight: number;
  render(): HTMLElement;
}

/**
 * What scrolls a list's rows into view: the list itself (a column), or the board around it (a
 * swimlane's cell, as tall as its cards, under the board's own scroll).
 */
export type CardWindowScroller = "list" | "board";

interface CardListWindow {
  items: CardWindowItem[];
  scroller: CardWindowScroller;
  topSpacer: HTMLElement;
  bottomSpacer: HTMLElement;
  /** The rows drawn now, by index. */
  drawn: Map<number, HTMLElement>;
}

/** Rows drawn above and below what the list shows, so a fast scroll does not see them pop in. */
const OVERSCAN_PX = 600;
/** Columns this far beyond the board's sides draw their cards already. */
const COLUMN_OVERSCAN_PX = 300;
/** Passes to settle the listWindow when measured heights differ from the guesses. */
const MAX_SETTLE_PASSES = 3;

/** Heights survive board rebuilds: a card keeps the height it was last drawn at. */
const measuredHeights = new Map<string, number>();
/** Measured heights summed by the guess their rows came with: a better guess for rows of that kind. */
const measuredByGuess = new Map<number, { total: number; count: number }>();
const listWindows = new WeakMap<HTMLElement, CardListWindow>();

/** Give a card list its rows; nothing is drawn until `updateCardListWindow`, once it is on the page. */
export function attachCardListWindow(list: HTMLElement, items: CardWindowItem[], scroller: CardWindowScroller = "list"): void {
  const topSpacer = createElement("div", { class: "card-spacer" });
  const bottomSpacer = createElement("div", { class: "card-spacer" });
  list.prepend(topSpacer, bottomSpacer);
  list.classList.add("card-window");
  listWindows.set(list, { items, scroller, topSpacer, bottomSpacer, drawn: new Map() });
  sizeSpacers(list, listWindows.get(list)!, 0, 0);
  if (scroller === "list") list.addEventListener("scroll", () => updateCardListWindow(list), { passive: true });
}

/** The tasks a list shows, drawn or scrolled away, top to bottom. */
export function listWindowTaskIds(list: HTMLElement): string[] {
  return listWindows.get(list)?.items.flatMap((item) => (item.taskId ? [item.taskId] : [])) ?? [];
}

/** Redraw every list of the board after a sideways scroll or a resize. */
export function updateAllCardListWindows(board: HTMLElement): void {
  for (const list of board.querySelectorAll<HTMLElement>(".card-window")) updateCardListWindow(list);
}

export function updateCardListWindow(list: HTMLElement): void {
  const listWindow = listWindows.get(list);
  if (!listWindow || !list.isConnected) return;
  // A title being typed in a card, or the card a drag started from, must stay on the page.
  if (isDrawnRowHeld(listWindow)) return;
  const board = list.closest<HTMLElement>(".board");
  if (board && !isColumnNearView(list, board)) {
    drawRows(list, listWindow, 0, 0);
    return;
  }
  for (let pass = 0; pass < MAX_SETTLE_PASSES; pass++) {
    const [first, end] = findRowsInView(list, listWindow);
    const unchanged = drawRows(list, listWindow, first, end);
    if (!measureDrawnRows(listWindow) && unchanged) return;
  }
}

function isDrawnRowHeld(listWindow: CardListWindow): boolean {
  const focused = document.activeElement;
  const hasFocus = focused !== null && focused !== document.body;
  return [...listWindow.drawn.values()].some((row) => row.classList.contains("dragging") || (hasFocus && row.contains(focused)));
}

function isColumnNearView(list: HTMLElement, board: HTMLElement): boolean {
  const column = list.closest<HTMLElement>(".column") ?? list;
  const columnRect = column.getBoundingClientRect();
  const boardRect = board.getBoundingClientRect();
  return columnRect.right >= boardRect.left - COLUMN_OVERSCAN_PX && columnRect.left <= boardRect.right + COLUMN_OVERSCAN_PX;
}

function findRowGap(list: HTMLElement): number {
  return parseFloat(getComputedStyle(list).rowGap) || 0;
}

function findRowHeight(item: CardWindowItem): number {
  const measured = measuredHeights.get(item.key);
  if (measured !== undefined) return measured;
  const kind = measuredByGuess.get(item.estimatedHeight);
  return kind ? kind.total / kind.count : item.estimatedHeight;
}

function recordRowHeight(item: CardWindowItem, height: number): void {
  const previous = measuredHeights.get(item.key);
  measuredHeights.set(item.key, height);
  const kind = measuredByGuess.get(item.estimatedHeight) ?? { total: 0, count: 0 };
  if (previous === undefined) kind.count++;
  kind.total += height - (previous ?? 0);
  measuredByGuess.set(item.estimatedHeight, kind);
}

/** [first, end): the rows that cross the list's view, overscan included. */
function findRowsInView(list: HTMLElement, listWindow: CardListWindow): [number, number] {
  const gap = findRowGap(list);
  const [shownTop, shownBottom] = findShownSpan(list, listWindow);
  const viewTop = shownTop - OVERSCAN_PX;
  const viewBottom = shownBottom + OVERSCAN_PX;
  // Anything put above the rows (a new card's input) pushes them down.
  let top = listWindow.topSpacer.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop;
  let first = listWindow.items.length;
  for (let index = 0; index < listWindow.items.length; index++) {
    const bottom = top + findRowHeight(listWindow.items[index]!);
    if (first === listWindow.items.length && bottom >= viewTop) first = index;
    if (top > viewBottom) return [Math.min(first, index), index];
    top = bottom + gap;
  }
  return [first, listWindow.items.length];
}

/** The span of the list's content the person sees, from the content's top. */
function findShownSpan(list: HTMLElement, listWindow: CardListWindow): [number, number] {
  const board = list.closest<HTMLElement>(".board");
  if (listWindow.scroller === "list" || !board) return [list.scrollTop, list.scrollTop + list.clientHeight];
  // A lane's cell shows what both its lane's scroll box and the board let through.
  const listTop = list.getBoundingClientRect().top;
  const boardRect = board.getBoundingClientRect();
  const boxRect = list.closest<HTMLElement>(".lane-cells")?.getBoundingClientRect() ?? boardRect;
  return [Math.max(boardRect.top, boxRect.top) - listTop, Math.min(boardRect.bottom, boxRect.bottom) - listTop];
}

/** Draw rows [first, end) between the spacers. Whether the drawn rows stayed the same. */
function drawRows(list: HTMLElement, listWindow: CardListWindow, first: number, end: number): boolean {
  const unchanged = listWindow.drawn.size === end - first && (end === first || (listWindow.drawn.has(first) && listWindow.drawn.has(end - 1)));
  if (!unchanged) {
    for (const [index, row] of listWindow.drawn) {
      if (index >= first && index < end) continue;
      row.remove();
      listWindow.drawn.delete(index);
    }
    let previous: HTMLElement = listWindow.topSpacer;
    for (let index = first; index < end; index++) {
      let row = listWindow.drawn.get(index);
      if (!row) {
        row = listWindow.items[index]!.render();
        listWindow.drawn.set(index, row);
        previous.after(row);
      } else if (row.previousElementSibling !== previous) {
        previous.after(row);
      }
      previous = row;
    }
  }
  sizeSpacers(list, listWindow, first, end);
  return unchanged;
}

/** Record the drawn rows' heights. Whether any differed from what was assumed. */
function measureDrawnRows(listWindow: CardListWindow): boolean {
  let changed = false;
  for (const [index, row] of listWindow.drawn) {
    const item = listWindow.items[index]!;
    const height = row.getBoundingClientRect().height;
    if (findRowHeight(item) !== height) changed = true;
    if (measuredHeights.get(item.key) !== height) recordRowHeight(item, height);
  }
  return changed;
}

/**
 * Each spacer stands for its undrawn rows and the gaps between them. With none, it keeps its
 * place at zero height and a negative margin takes back the list's gap beside it.
 */
function sizeSpacers(list: HTMLElement, listWindow: CardListWindow, first: number, end: number): void {
  const gap = findRowGap(list);
  const sumRows = (from: number, to: number): number => {
    let total = 0;
    for (let index = from; index < to; index++) total += findRowHeight(listWindow.items[index]!) + gap;
    return total - gap;
  };
  sizeSpacer(listWindow.topSpacer, "marginBottom", first > 0 ? sumRows(0, first) : null, gap);
  sizeSpacer(listWindow.bottomSpacer, "marginTop", end < listWindow.items.length ? sumRows(end, listWindow.items.length) : null, gap);
}

function sizeSpacer(spacer: HTMLElement, side: "marginTop" | "marginBottom", height: number | null, gap: number): void {
  const css = `${Math.max(0, height ?? 0)}px`;
  if (spacer.style.height !== css) spacer.style.height = css;
  const margin = height === null ? `${-gap}px` : "";
  if (spacer.style[side] !== margin) spacer.style[side] = margin;
}

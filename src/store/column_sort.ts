// The order a column keeps its cards in by itself, as moon's column_sort.rs: titles read with
// their digit runs as numbers (`Step 2` before `Step 10`), or by when the card was made.

import type { ColumnSort } from "../board_types.js";

export const COLUMN_SORTS: readonly ColumnSort[] = ["alphabetical", "numerical", "newest_first", "oldest_first"];

export interface SortableCard {
  title: string;
  createdAtUnix: number;
}

export function isColumnSort(value: unknown): value is ColumnSort {
  return typeof value === "string" && (COLUMN_SORTS as readonly string[]).includes(value);
}

/** A stable sort: cards the order cannot tell apart keep the order they were dragged into. */
export function sortColumnCards<Card extends SortableCard>(sort: ColumnSort, cards: Card[]): Card[] {
  return cards
    .map((card, index) => ({ card, index }))
    .sort((a, b) => compareCards(sort, a.card, b.card) || a.index - b.index)
    .map(({ card }) => card);
}

function compareCards(sort: ColumnSort, left: SortableCard, right: SortableCard): number {
  switch (sort) {
    case "alphabetical":
      return compareTitles(left.title, right.title);
    case "numerical":
      return compareTitleNumbers(left.title, right.title) || compareTitles(left.title, right.title);
    case "newest_first":
      return right.createdAtUnix - left.createdAtUnix;
    case "oldest_first":
      return left.createdAtUnix - right.createdAtUnix;
  }
}

/** A title cut into runs of digits and the text between them. */
function splitTitleRuns(title: string): string[] {
  return title.match(/\d+|\D+/g) ?? [];
}

const isDigitRun = (run: string) => /^\d/.test(run);

function compareTitles(left: string, right: string): number {
  const [leftRuns, rightRuns] = [splitTitleRuns(left), splitTitleRuns(right)];
  for (let index = 0; index < Math.min(leftRuns.length, rightRuns.length); index += 1) {
    const [a, b] = [leftRuns[index]!, rightRuns[index]!];
    let order: number;
    if (isDigitRun(a) && isDigitRun(b)) order = compareNumberRuns(a, b);
    else if (isDigitRun(a)) order = -1;
    else if (isDigitRun(b)) order = 1;
    else order = compareText(a.toLowerCase(), b.toLowerCase());
    if (order) return order;
  }
  return leftRuns.length - rightRuns.length;
}

/** By the numbers in the titles, first one first; a title with no number goes last. */
function compareTitleNumbers(left: string, right: string): number {
  const [a, b] = [splitTitleRuns(left).filter(isDigitRun), splitTitleRuns(right).filter(isDigitRun)];
  if (!a.length || !b.length) return Number(!a.length) - Number(!b.length);
  for (let index = 0; index < Math.min(a.length, b.length); index += 1) {
    const order = compareNumberRuns(a[index]!, b[index]!);
    if (order) return order;
  }
  return a.length - b.length;
}

function compareNumberRuns(left: string, right: string): number {
  const [a, b] = [left.replace(/^0+/, ""), right.replace(/^0+/, "")];
  return a.length - b.length || compareText(a, b);
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

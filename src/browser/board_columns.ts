// A column's heading - name, count, sort mark, its right-click menu - the box a new column is
// named in, and the day lines DONE draws between its cards.

import type { BoardColumn, BoardView, ColumnSort, TaskCardView } from "../board_types.js";
import { renderColumnHookPill } from "./hooks/hook_pills.js";
import { api } from "./api_client.js";
import { showMenuAtPointer } from "./board_card.js";
import type { BoardActions } from "./board_view.js";
import { createElement, editTextInPlace, showError } from "./dom_helpers.js";

/** The column that draws day lines, by id as in moon (`DATES_ARRIVALS_IN`). */
const DAY_LINES_COLUMN_ID = "done";

interface SortChoice {
  sort: ColumnSort | null;
  menu: string;
  mark: string;
  hover: string;
}

/** moon's SORT_CHOICES: what the heading menu offers, and the mark beside a sorted column's name. */
const SORT_CHOICES: SortChoice[] = [
  { sort: null, menu: "none", mark: "", hover: "a card stays where it is put" },
  { sort: "alphabetical", menu: "alphabetical", mark: "A→Z", hover: "by title, with numbers read as numbers: 2 before 10, 01 before 02" },
  { sort: "numerical", menu: "numerical", mark: "1→9", hover: "by the first number in each title, then the next; a title with no number goes last" },
  { sort: "newest_first", menu: "newest first", mark: "newest", hover: "the card made last is on top" },
  { sort: "oldest_first", menu: "oldest first", mark: "oldest", hover: "the card made first is on top" },
];

export interface ColumnHeadingOptions {
  board: BoardView;
  column: BoardColumn;
  /** How many columns are to this one's left. */
  index: number;
  cards: TaskCardView[];
  onNewTaskAtTop(): void;
}

export function renderColumnHeading(options: ColumnHeadingOptions, actions: BoardActions): HTMLElement {
  const { column, cards } = options;
  const label = createElement("span", { class: "column-label", title: "drag to move, double click to rename, right click for more" }, column.label);
  label.addEventListener("dblclick", () =>
    editTextInPlace(label, column.label, (value) =>
      api.renameColumn(column.id, value).then(actions.refreshBoard, showError),
    ),
  );
  const sorted = SORT_CHOICES.find((choice) => choice.sort === (column.sort ?? null)) ?? SORT_CHOICES[0]!;
  const sortMark = sorted.mark
    ? createElement("span", { class: "column-sort-mark", title: `Sort: ${sorted.menu} - ${sorted.hover}. Right click the name to change it` }, sorted.mark)
    : null;
  const add = createElement("button", { class: "icon-button", title: "new task at the top" }, "+");
  add.addEventListener("click", options.onNewTaskAtTop);
  const remove = cards.length === 0 ? createElement("button", { class: "icon-button subtle", title: "remove column" }, "×") : null;
  remove?.addEventListener("click", () => api.removeColumn(column.id).then(actions.refreshBoard, showError));
  const count = createElement("span", { class: "column-count", title: `${countCardsArrivedToday(cards)} today` }, String(cards.length));
  // moon's hook pill at the right of the heading: the agent its hook starts, or a faint `+`.
  const hookPill = renderColumnHookPill(options.board, column, actions);
  const heading = createElement("header", { class: "column-heading" }, label, sortMark, count, createElement("span", { class: "spacer" }), hookPill, remove, add);
  heading.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    showColumnMenu(heading, options, event, actions);
  });
  return heading;
}

function showColumnMenu(heading: HTMLElement, options: ColumnHeadingOptions, event: MouseEvent, actions: BoardActions): void {
  const { column, index } = options;
  const section = heading.closest<HTMLElement>(".column");
  const placeNewColumn = (side: "left" | "right") => () => {
    if (!section) return;
    showNewColumnInput(
      (ghost) => (side === "left" ? section.before(ghost) : section.after(ghost)),
      (ghost) => ghost.remove(),
      side === "left" ? index : index + 1,
      actions,
    );
  };
  showMenuAtPointer(event, [
    ["new column to the left", placeNewColumn("left")],
    ["new column to the right", placeNewColumn("right")],
    ...SORT_CHOICES.map((choice): [string, () => void] => [
      `${(column.sort ?? null) === choice.sort ? "✓" : " "} sort: ${choice.menu}`,
      () => api.setColumnSort(column.id, choice.sort).then(actions.refreshBoard, showError),
    ]),
  ]);
}

/**
 * A ghost column where the new one will go: Enter creates it there, Escape or blur cancels.
 * `at` is how many columns are to its left; undefined is the right-hand end.
 */
export function showNewColumnInput(
  placeGhost: (ghost: HTMLElement) => void,
  removeGhost: (ghost: HTMLElement) => void,
  at: number | undefined,
  actions: BoardActions,
): void {
  const ghost = createElement("div", { class: "column new-column" });
  const input = createElement("input", { class: "new-card", placeholder: "column name, Enter to create" });
  ghost.append(input);
  placeGhost(ghost);
  input.focus();
  let done = false;
  const cancel = () => {
    if (done) return;
    done = true;
    removeGhost(ghost);
  };
  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape") cancel();
    if (event.key !== "Enter" || !input.value.trim()) return;
    done = true;
    api.addColumn(input.value.trim(), at).then(actions.refreshBoard, (error: unknown) => {
      done = false;
      showError(error);
    });
  });
  input.addEventListener("blur", cancel);
}

// ---- Day lines ----

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Whether a column draws day lines: DONE, while it keeps the order cards arrived in. */
export function doesColumnDrawDayLines(column: BoardColumn): boolean {
  return column.id === DAY_LINES_COLUMN_ID && !column.sort;
}

/** The local calendar day a moment falls on, as a sortable key and a Date at its midnight. */
function findLocalDay(unix: number): Date {
  const date = new Date(unix * 1000);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function countCardsArrivedToday(cards: TaskCardView[]): number {
  const today = findLocalDay(Date.now() / 1000).getTime();
  return cards.filter((card) => card.enteredColumnAtUnix !== null && findLocalDay(card.enteredColumnAtUnix).getTime() === today).length;
}

/** `today`, `yesterday`, `September 21`, or `September 21, 2025` for another year. */
function describeDay(day: Date, today: Date): string {
  const daysAgo = Math.round((today.getTime() - day.getTime()) / 86_400_000);
  if (daysAgo === 0) return "today";
  if (daysAgo === 1) return "yesterday";
  const name = `${MONTH_NAMES[day.getMonth()]} ${day.getDate()}`;
  return day.getFullYear() === today.getFullYear() ? name : `${name}, ${day.getFullYear()}`;
}

/**
 * Walks down a column: the line to put above the next card when its day changes. A card with
 * no day (moved in before the board wrote days down) gets no line and changes nothing.
 */
export function createDayLineWalker(): (card: TaskCardView) => HTMLElement | null {
  const today = findLocalDay(Date.now() / 1000);
  let previous: number | null = null;
  return (card) => {
    if (card.enteredColumnAtUnix === null) return null;
    const day = findLocalDay(card.enteredColumnAtUnix);
    if (previous === day.getTime()) return null;
    previous = day.getTime();
    const label = describeDay(day, today);
    return createElement("div", { class: `day-line${label === "yesterday" ? " yesterday" : ""}` }, createElement("span", {}, label));
  };
}

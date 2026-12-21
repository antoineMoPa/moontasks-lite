// The board as swimlanes: a row per lane across every column, under one row of column headings.
// Every board has at least its default lane (src/lanes.ts). A lane's bar folds it, drags it,
// renames it, and removes it once empty; `+ lane` under the last one adds another.

import type { BoardColumn, BoardLane, BoardView, TaskCardView } from "../board_types.js";
import { DEFAULT_LANE_ID } from "../lanes.js";
import { api } from "./api_client.js";
import { showMenuAtPointer } from "./board_card.js";
import { renderColumnHeading } from "./board_columns.js";
import type { BoardActions, BoardViewState } from "./board_view.js";
import { doesTaskMatchQuery, listColumnRows, renderAddColumnButton, showNewCardInput } from "./board_view.js";
import { attachCardListWindow, updateAllCardListWindows } from "./card_window.js";
import { attachColumnDrag } from "./column_drag.js";
import { createElement, editTextInPlace, showError, type MenuItem } from "./dom_helpers.js";
import { attachLaneDrag } from "./lane_drag.js";
import "./lanes.css";

const COLLAPSED_STORE_PREFIX = "moontasks-lite:collapsed-lanes:";
const LANE_FOLD_MS = 180;
/** `draggingColumnId` while a lane is dragged: the board holds its refreshes for either. */
const LANE_DRAG_MARK = "lane drag";

/** The share of the board's height a lane takes at most before it scrolls by itself. */
export const LANE_MAX_SHARE = 0.8;

/**
 * Every lane as wide as the headings row, or the board when that is wider. WebKit (the desktop window) sizes the board by its
 * cards' text, or leaves the headings' last button out: either cuts the lanes or widens the board.
 */
export function fitLanesToHeadings(container: HTMLElement): void {
  const root = container.querySelector<HTMLElement>(".lanes-board");
  const heads = root?.querySelector<HTMLElement>(".lane-heads");
  if (!root || !heads) return;
  // The headings' own extent, not the row's: the row stretches to the board when that is wider.
  const last = heads.lastElementChild?.getBoundingClientRect().right ?? 0;
  const extent = Math.ceil(last - heads.getBoundingClientRect().left);
  root.style.width = `max(100%, ${extent}px)`;
}

/** Each lane's own scroll, by lane id, to put back once the board is drawn again. */
export function readLaneScrolls(container: HTMLElement): Map<string, number> {
  return new Map(
    [...container.querySelectorAll<HTMLElement>(".lane-row")].map((row) => [row.dataset.lane ?? "", row.querySelector(".lane-cells")?.scrollTop ?? 0]),
  );
}

export function restoreLaneScrolls(container: HTMLElement, scrolls: Map<string, number>): void {
  for (const row of container.querySelectorAll<HTMLElement>(".lane-row")) {
    const cells = row.querySelector<HTMLElement>(".lane-cells");
    const top = scrolls.get(row.dataset.lane ?? "");
    if (cells && top) cells.scrollTop = top;
  }
}

/** A lane just added: its row fades in on the next draw. */
let freshLaneId: string | null = null;

export function renderLanesBoard(board: BoardView, state: BoardViewState, actions: BoardActions): HTMLElement {
  const root = createElement("div", { class: "lanes-board" });
  const redraw = () => {
    const container = root.closest<HTMLElement>(".board");
    const laneScrolls = container ? readLaneScrolls(container) : new Map<string, number>();
    root.replaceWith(renderLanesBoard(board, state, actions));
    if (!container) return;
    restoreLaneScrolls(container, laneScrolls);
    fitLanesToHeadings(container);
    updateAllCardListWindows(container);
  };
  const collapsed = readCollapsedLanes(board.repoPath);
  const filtering = state.query.trim() !== "";
  const rows = createElement("div", { class: "lane-rows" });
  for (const lane of board.lanes) {
    const cards = board.tasks.filter((task) => task.lane === lane.id);
    const shown = cards.filter((task) => doesTaskMatchQuery(task, state.query));
    if (filtering && shown.length === 0) continue;
    const row = renderLaneRow({ board, lane, cards, shown, collapsed, state, actions, redraw });
    if (lane.id === freshLaneId) row.classList.add("lane-row-new");
    rows.append(row);
  }
  freshLaneId = null;
  if (!filtering) rows.append(renderAddLaneRow(actions));
  // A board redrawn under a dragged lane would drop it: refreshes wait, as for a dragged column.
  const letRefreshesThrough = () => {
    state.draggingColumnId = null;
  };
  attachLaneDrag(rows, {
    onDragStarted: () => (state.draggingColumnId = LANE_DRAG_MARK),
    onCanceled: () => {
      letRefreshesThrough();
      actions.refreshBoard();
    },
    onDropped: (order) => {
      letRefreshesThrough();
      api.reorderLanes(order).then(actions.refreshBoard, (error: unknown) => {
        showError(error);
        actions.refreshBoard();
      });
    },
  });
  root.append(renderLaneHeads(board, root, state, actions, redraw), rows);
  return root;
}

/** The column headings, once, above every lane; a heading drags its column's cells along. */
function renderLaneHeads(board: BoardView, root: HTMLElement, state: BoardViewState, actions: BoardActions, redraw: () => void): HTMLElement {
  const heads = createElement("div", { class: "lane-heads" });
  board.columns.forEach((column, index) => {
    const cards = board.tasks.filter((task) => task.column === column.id);
    const section = createElement("section", { class: "column lane-head" });
    section.dataset.columnId = column.id;
    const heading = renderColumnHeading(
      { board, column, index, cards, onNewTaskAtTop: () => startCardInLane(board, DEFAULT_LANE_ID, column, root, actions, redraw) },
      actions,
    );
    section.append(heading);
    attachColumnDrag(heading, section, {
      onDragStarted: () => (state.draggingColumnId = column.id),
      onCanceled: () => {
        state.draggingColumnId = null;
        actions.refreshBoard();
      },
      onDropped: (orderedIds) => {
        state.draggingColumnId = null;
        api.reorderColumns(orderedIds).then(actions.refreshBoard, (error: unknown) => {
          showError(error);
          actions.refreshBoard();
        });
      },
      listFollowers: (columnId) => [...root.querySelectorAll<HTMLElement>(`.lane-cell[data-column-id="${CSS.escape(columnId)}"]`)],
    });
    heads.append(section);
  });
  heads.append(renderAddColumnButton(actions));
  return heads;
}

/** A new card's title box at the top of a lane's cell, the lane unfolded first. */
function startCardInLane(board: BoardView, laneId: string, column: BoardColumn, root: HTMLElement, actions: BoardActions, redraw: () => void): void {
  if (setLaneCollapsed(board.repoPath, laneId, false)) redraw();
  // A redraw put a new board in the root's place.
  const drawn = document.querySelector<HTMLElement>(".lanes-board") ?? root;
  const cell = drawn.querySelector<HTMLElement>(`.lane-row[data-lane="${CSS.escape(laneId)}"] .lane-cell[data-column-id="${CSS.escape(column.id)}"]`);
  if (cell) showNewCardInput(cell, column.id, "top", actions, laneId);
}

interface LaneRowOptions {
  board: BoardView;
  lane: BoardLane;
  /** Every card of the lane, and those the filter lets through. */
  cards: TaskCardView[];
  shown: TaskCardView[];
  collapsed: Set<string>;
  state: BoardViewState;
  actions: BoardActions;
  redraw(): void;
}

function renderLaneRow(options: LaneRowOptions): HTMLElement {
  const { board, lane, cards, shown, collapsed, state, actions } = options;
  const isCollapsed = collapsed.has(lane.id);
  const row = createElement("div", { class: "lane-row" });
  row.dataset.lane = lane.id;
  row.append(renderLaneBar(options, row, isCollapsed));
  if (isCollapsed) return row;
  // The lane's own scroll box: a long lane stops short of the board's height.
  const cells = createElement("div", { class: "lane-cells" });
  for (const column of board.columns) cells.append(renderLaneCell(board, column, lane, cards, shown, state, actions));
  cells.addEventListener("scroll", () => {
    const container = cells.closest<HTMLElement>(".board");
    if (container) updateAllCardListWindows(container);
  }, { passive: true });
  row.append(cells);
  return row;
}

function renderLaneBar(options: LaneRowOptions, row: HTMLElement, isCollapsed: boolean): HTMLElement {
  const { board, lane, cards, shown, actions, redraw } = options;
  const name = createElement("span", { class: "lane-name", title: "drag to move, double click to rename, right click for more" }, lane.label);
  name.addEventListener("dblclick", (event) => {
    event.stopPropagation();
    startLaneRename(lane, name, actions);
  });
  const count = createElement("span", { class: "column-count" }, String(shown.length));
  const peek = isCollapsed ? createElement("span", { class: "lane-peek" }, describeLanePeek(board, shown)) : null;
  const removable = lane.id !== DEFAULT_LANE_ID && cards.length === 0;
  const remove = removable ? createElement("button", { class: "icon-button subtle lane-remove", title: "remove this empty lane" }, "×") : null;
  remove?.addEventListener("click", (event) => {
    event.stopPropagation();
    removeLaneSmoothly(lane, row, actions);
  });
  const add = createElement("button", { class: "icon-button", title: "new task in this lane" }, "+");
  add.addEventListener("click", (event) => {
    event.stopPropagation();
    const first = board.columns[0];
    if (first) startCardInLane(board, lane.id, first, row, actions, redraw);
  });
  const bar = createElement("div", { class: "lane-bar movable", title: isCollapsed ? "click to show this lane" : "click to fold this lane" }, name, count, peek, createElement("span", { class: "spacer" }), remove, add);
  bar.addEventListener("click", (event) => {
    // The name is what a double click renames: a first click that folded would redraw it away.
    if ((event.target as HTMLElement).closest(".lane-name, .icon-button")) return;
    setLaneCollapsed(board.repoPath, lane.id, !isCollapsed);
    redraw();
  });
  bar.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    showLaneMenu(board, lane, cards.length, name, row, event, actions);
  });
  return bar;
}

/** `1 in TODO, 2 in DONE`: what a folded lane holds, column by column. */
function describeLanePeek(board: BoardView, shown: TaskCardView[]): string {
  return board.columns
    .map((column) => [shown.filter((task) => task.column === column.id).length, column.label] as const)
    .filter(([count]) => count > 0)
    .map(([count, label]) => `${count} in ${label}`)
    .join(", ");
}

function renderLaneCell(
  board: BoardView,
  column: BoardColumn,
  lane: BoardLane,
  laneCards: TaskCardView[],
  shown: TaskCardView[],
  state: BoardViewState,
  actions: BoardActions,
): HTMLElement {
  const cell = createElement("div", { class: "lane-cell" });
  cell.dataset.columnId = column.id;
  cell.dataset.lane = lane.id;
  // Only the cards the board shows are drawn: a long DONE stays quick.
  const cellCards = shown.filter((each) => each.column === column.id);
  attachCardListWindow(cell, listColumnRows(board, column, cellCards, state, actions), "board");
  const hidden = laneCards.filter((task) => task.column === column.id).length - cellCards.length;
  if (hidden > 0) cell.append(createElement("div", { class: "column-note" }, `${hidden} hidden by the filter`));
  const add = createElement("button", { class: "add-card", title: "new task here" }, "+");
  add.addEventListener("click", () => showNewCardInput(cell, column.id, "bottom", actions, lane.id));
  cell.append(add);
  attachLaneCellDropTarget(board, cell, column, lane, state, actions);
  return cell;
}

/**
 * Cards dropped in a cell take its column and its lane. They land before the card under the
 * pointer; below the last, after the lane's last card of the column, counted in the whole column.
 */
function attachLaneCellDropTarget(board: BoardView, cell: HTMLElement, column: BoardColumn, lane: BoardLane, state: BoardViewState, actions: BoardActions): void {
  const findCardAfterPointer = (clientY: number): HTMLElement | null =>
    [...cell.querySelectorAll<HTMLElement>(".card:not(.dragging)")].find((card) => {
      const rect = card.getBoundingClientRect();
      return clientY < rect.top + rect.height / 2;
    }) ?? null;
  cell.addEventListener("dragover", (event) => {
    if (!state.draggingTaskIds) return;
    event.preventDefault();
    const marker = document.querySelector(".drop-marker") ?? createElement("div", { class: "drop-marker" });
    cell.insertBefore(marker, findCardAfterPointer(event.clientY) ?? cell.querySelector(".add-card"));
  });
  cell.addEventListener("drop", (event) => {
    event.preventDefault();
    const taskIds = state.draggingTaskIds;
    state.draggingTaskIds = null;
    document.querySelector(".drop-marker")?.remove();
    if (!taskIds) return;
    const index = findDropIndex(board, column.id, lane.id, taskIds, findCardAfterPointer(event.clientY)?.dataset.taskId ?? null);
    api.moveTasks(taskIds, column.id, index, lane.id).then(actions.refreshBoard, showError);
  });
}

/** The index in the whole column, the moving cards left out, that puts them where the lane shows them. */
function findDropIndex(board: BoardView, columnId: string, laneId: string, movingIds: string[], beforeTaskId: string | null): number {
  const order = board.tasks.filter((task) => task.column === columnId && !movingIds.includes(task.id));
  if (beforeTaskId) {
    const index = order.findIndex((task) => task.id === beforeTaskId);
    if (index >= 0) return index;
  }
  const rankOf = (id: string) => board.lanes.findIndex((lane) => lane.id === id);
  const ranks = order.map((task) => rankOf(task.lane));
  const laneRank = rankOf(laneId);
  const lastOfLane = ranks.lastIndexOf(laneRank);
  if (lastOfLane >= 0) return lastOfLane + 1;
  const firstBelow = ranks.findIndex((rank) => rank > laneRank);
  return firstBelow >= 0 ? firstBelow : order.length;
}

function renderAddLaneRow(actions: BoardActions): HTMLElement {
  const button = createElement("button", { class: "add-lane", title: "add a lane: a row across the columns" }, "+ lane");
  button.addEventListener("click", () => showAddLaneInput(button, actions));
  return button;
}

/** The name box in the place of `+ lane`: Enter adds the lane, Escape or a blur puts the button back. */
function showAddLaneInput(button: HTMLElement, actions: BoardActions): void {
  const input = createElement("input", { class: "new-card lane-input", placeholder: "lane name, Enter to create" }) as HTMLInputElement;
  button.replaceWith(input);
  input.focus();
  let done = false;
  const putButtonBack = () => {
    if (done) return;
    done = true;
    input.replaceWith(button);
  };
  input.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Escape") putButtonBack();
    if (event.key !== "Enter" || !input.value.trim()) return;
    const label = input.value;
    // The board holds its refresh while an input on it has the focus.
    putButtonBack();
    api.addLane(label).then((lane) => {
      freshLaneId = lane.id;
      actions.refreshBoard();
    }, showError);
  });
  input.addEventListener("blur", putButtonBack);
}

function startLaneRename(lane: BoardLane, name: HTMLElement, actions: BoardActions): void {
  editTextInPlace(name, lane.label, (value) =>
    api.renameLane(lane.id, value).then(actions.refreshBoard, (error: unknown) => {
      showError(error);
      actions.refreshBoard();
    }),
  );
}

function showLaneMenu(board: BoardView, lane: BoardLane, held: number, name: HTMLElement, row: HTMLElement, event: MouseEvent, actions: BoardActions): void {
  const ids = board.lanes.map((each) => each.id);
  const index = ids.indexOf(lane.id);
  const moveTo = (to: number) => () => {
    const order = ids.filter((id) => id !== lane.id);
    order.splice(to, 0, lane.id);
    api.reorderLanes(order).then(actions.refreshBoard, showError);
  };
  const items: MenuItem[] = [["rename", () => startLaneRename(lane, name, actions)]];
  if (index > 0) items.push(["move up", moveTo(index - 1)]);
  if (index < ids.length - 1) items.push(["move down", moveTo(index + 1)]);
  if (lane.id !== DEFAULT_LANE_ID) {
    items.push(held
      ? ["remove lane", () => showError(`move the ${held} card${held === 1 ? "" : "s"} of ${lane.label} out first`), "A lane goes once its cards have left it, as a column"]
      : ["remove lane", () => removeLaneSmoothly(lane, row, actions)]);
  }
  showMenuAtPointer(event, items);
}

/** The row folds away, then the lane goes from board.json. */
function removeLaneSmoothly(lane: BoardLane, row: HTMLElement, actions: BoardActions): void {
  row.style.overflow = "hidden";
  const fold = row.animate([{ opacity: 1, height: `${row.offsetHeight}px` }, { opacity: 0, height: "0px" }], { duration: LANE_FOLD_MS, easing: "ease-in", fill: "forwards" });
  fold.onfinish = () => api.removeLane(lane.id).then(actions.refreshBoard, (error: unknown) => {
    showError(error);
    actions.refreshBoard();
  });
}

// ---- Folded lanes: this browser's, per board ----

function readCollapsedLanes(repoPath: string): Set<string> {
  try {
    const stored = JSON.parse(localStorage.getItem(COLLAPSED_STORE_PREFIX + repoPath) ?? "[]") as unknown;
    return new Set(Array.isArray(stored) ? stored.filter((each): each is string => typeof each === "string") : []);
  } catch {
    return new Set();
  }
}

/** Fold or unfold a lane; true when that changed something. */
function setLaneCollapsed(repoPath: string, laneId: string, folded: boolean): boolean {
  const collapsed = readCollapsedLanes(repoPath);
  if (collapsed.has(laneId) === folded) return false;
  if (folded) collapsed.add(laneId);
  else collapsed.delete(laneId);
  localStorage.setItem(COLLAPSED_STORE_PREFIX + repoPath, JSON.stringify([...collapsed]));
  return true;
}

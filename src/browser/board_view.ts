// The columns and their cards: filter, drag cards and columns, create and rename.

import type { BoardColumn, BoardView, ColumnEnd, RunView, StartableAgent, TaskCardView } from "../board_types.js";
import { api } from "./api_client.js";
import { renderCard } from "./board_card.js";
import { createDayLineWalker, doesColumnDrawDayLines, renderColumnHeading, showNewColumnInput } from "./board_columns.js";
import { attachCardListWindow, updateAllCardListWindows, type CardWindowItem } from "./card_window.js";
import { attachColumnDrag } from "./column_drag.js";
import { createElement, describeTrackerId, showError } from "./dom_helpers.js";
import { clearBoardMarks, describeWorkOnMarked, dropMarksOfGoneTasks, listMarkedTasksInBoardOrder, type BoardMarks } from "./board_marks.js";
import { runWhenPointerIsUp } from "./pointer_hold.js";
import type { RunTabPlace } from "./run_activity.js";
import { renderBoardStrip } from "./hooks/hook_pills.js";
import { updateHookEditor } from "./hooks/hook_editor.js";

export { describeTagStyle, hueOfTag } from "./board_card.js";

/** A task as a terminal's tab names it: a card, or the board's own task. */
export interface TaskRef {
  id: string;
  title: string;
}

export interface BoardActions {
  openTaskPane(taskId: string): void;
  openRunTerminal(task: TaskRef, run: RunView, place?: RunTabPlace): void;
  startRunOnTask(task: TaskCardView, agent: StartableAgent): void;
  openShellInTaskFolder(task: TaskCardView): void;
  /** moon's board task `[start]`: a run that belongs to no card. */
  startRunOnBoardTask(agent: StartableAgent): void;
  refreshBoard(): void;
  /** The marks changed: restyle the cards and the work-on button. */
  repaintMarks(): void;
}

export interface BoardViewState {
  query: string;
  /** The task whose pane is open. */
  selectedTaskId: string | null;
  /** The cards marked: one by a click, several by shift or ⌘/Ctrl clicks. */
  marks: BoardMarks;
  /** The cards a drag carries, in board order. */
  draggingTaskIds: string[] | null;
  draggingColumnId: string | null;
}

/** A pause this long between two wheel events starts a new scroll gesture. */
const WHEEL_GESTURE_GAP_MS = 200;
/** What a card or a day line is assumed to measure before it was ever drawn. */
const CARD_HEIGHT_GUESS_PX = 90;
const DAY_LINE_HEIGHT_GUESS_PX = 15;

export function renderBoardView(
  container: HTMLElement,
  board: BoardView,
  state: BoardViewState,
  actions: BoardActions,
): void {
  dropMarksOfGoneTasks(board, state.marks);
  attachMarksClearOnBoardClick(container, state, actions);
  const scrollLeft = container.scrollLeft;
  const hoveredTaskId = container.querySelector<HTMLElement>(".card:hover, .card.hover-held")?.dataset.taskId;
  const listScrolls = new Map(
    [...container.querySelectorAll<HTMLElement>(".card-list")].map((list) => [list.dataset.columnId, list.scrollTop]),
  );
  container.replaceChildren(
    ...board.columns.map((column, index) => renderColumn(board, column, index, state, actions)),
    renderAddColumnButton(actions),
  );
  renderBoardStripAbove(container, board, actions);
  updateHookEditor(board, actions);
  container.scrollLeft = scrollLeft;
  for (const list of container.querySelectorAll<HTMLElement>(".card-list")) list.scrollTop = listScrolls.get(list.dataset.columnId) ?? 0;
  updateAllCardListWindows(container);
  if (hoveredTaskId) holdHoverOnRebuiltCard(container, hoveredTaskId);
  attachCardWindowUpdates(container);
  lockWheelScrollToOneAxis(container);
  renderFilterTally(board, state.query);
  renderWorkOnMarkedButton(board, state, actions);
}

/**
 * A card rebuilt under a still pointer is not `:hover` until the browser looks again: its
 * [tags] and [start] fade out and back in on every rebuild, which an agent's output brings.
 * The new card keeps the hover's look until the pointer moves and `:hover` takes over.
 */
function holdHoverOnRebuiltCard(container: HTMLElement, taskId: string): void {
  const card = container.querySelector<HTMLElement>(`.card[data-task-id="${CSS.escape(taskId)}"]`);
  if (!card) return;
  card.classList.add("hover-held");
  const letGo = () => {
    card.classList.remove("hover-held");
    document.removeEventListener("pointermove", letGo, true);
  };
  document.addEventListener("pointermove", letGo, true);
}

/** Restyle the cards after the marks changed, without rebuilding the board. */
export function paintBoardMarks(container: HTMLElement, board: BoardView, state: BoardViewState, actions: BoardActions): void {
  for (const card of container.querySelectorAll<HTMLElement>(".card")) {
    card.classList.toggle("selected", state.marks.marked.has(card.dataset.taskId ?? ""));
  }
  renderWorkOnMarkedButton(board, state, actions);
}

/** moon: a click on the board beside the cards lets every mark go. */
function attachMarksClearOnBoardClick(container: HTMLElement, state: BoardViewState, actions: BoardActions): void {
  if (container.dataset.marksClear) return;
  container.dataset.marksClear = "1";
  container.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    if (!target.matches(".board, .column, .card-list") || state.marks.marked.size === 0) return;
    clearBoardMarks(state.marks);
    actions.repaintMarks();
  });
}

/** moon's `[Work on these tasks]`, at the right of the filter while several cards are marked. */
function renderWorkOnMarkedButton(board: BoardView, state: BoardViewState, actions: BoardActions): void {
  const bar = findFilterInput()?.parentElement;
  if (!bar) return;
  let button = document.getElementById("work-on-marked") as HTMLButtonElement | null;
  const marked = listMarkedTasksInBoardOrder(board, state.marks);
  if (marked.length < 2) {
    button?.remove();
    return;
  }
  if (!button) {
    button = createElement("button", {
      id: "work-on-marked",
      class: "work-on-marked",
      title: "Make one task whose notes point at the marked tasks' folders",
    }) as HTMLButtonElement;
    bar.append(button);
  }
  button.textContent = "Work on these tasks";
  button.onclick = () => void createWorkOnMarkedTask(board, marked, state, actions);
}

async function createWorkOnMarkedTask(board: BoardView, marked: TaskCardView[], state: BoardViewState, actions: BoardActions): Promise<void> {
  const work = describeWorkOnMarked(board, marked);
  if (!work) return;
  try {
    const { id } = await api.createTask(work.title, work.column, "top");
    await api.writeNotes(id, work.notes);
    // The card is on its way: a filter typed before it existed would hide it.
    clearBoardFilter();
    actions.refreshBoard();
    actions.openTaskPane(id);
  } catch (error) {
    showError(error);
  }
}

function renderColumn(board: BoardView, column: BoardColumn, index: number, state: BoardViewState, actions: BoardActions): HTMLElement {
  const allCards = board.tasks.filter((task) => task.column === column.id);
  const shown = allCards.filter((task) => doesTaskMatchQuery(task, state.query));
  const list = createElement("div", { class: "card-list" });
  list.dataset.columnId = column.id;
  const heading = renderColumnHeading(
    { board, column, index, cards: allCards, onNewTaskAtTop: () => showNewCardInput(list, column.id, "top", actions) },
    actions,
  );
  attachCardListWindow(list, listColumnRows(board, column, shown, state, actions));
  if (allCards.length > 0 && shown.length === 0) {
    list.append(createElement("div", { class: "column-note" }, `${allCards.length} hidden by the filter`));
  }
  const addAtBottom = createElement("button", { class: "add-card", title: "new task at the bottom" }, "+");
  addAtBottom.addEventListener("click", () => showNewCardInput(list, column.id, "bottom", actions));
  list.append(addAtBottom);
  const section = createElement("section", { class: "column" }, heading, list);
  attachCardDropTarget(section, list, column.id, allCards, state, actions);
  section.dataset.columnId = column.id;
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
  });
  return section;
}

/** The column's rows, cards and the day lines between them, drawn only when scrolled into view. */
function listColumnRows(board: BoardView, column: BoardColumn, shown: TaskCardView[], state: BoardViewState, actions: BoardActions): CardWindowItem[] {
  const lineAbove = doesColumnDrawDayLines(column) ? createDayLineWalker() : () => null;
  const rows: CardWindowItem[] = [];
  for (const task of shown) {
    const line = lineAbove(task);
    if (line) rows.push({ key: `day-line:${column.id}:${task.id}`, estimatedHeight: DAY_LINE_HEIGHT_GUESS_PX, render: () => line });
    rows.push({ key: task.id, taskId: task.id, estimatedHeight: CARD_HEIGHT_GUESS_PX, render: () => renderCard(board, task, state, actions) });
  }
  return rows;
}

/** A sideways scroll or a resize brings other columns, or more of a column, into view. */
function attachCardWindowUpdates(container: HTMLElement): void {
  if (container.dataset.cardWindows) return;
  container.dataset.cardWindows = "1";
  container.addEventListener("scroll", () => updateAllCardListWindows(container), { passive: true });
  new ResizeObserver(() => updateAllCardListWindows(container)).observe(container);
}

/** moon's board task strip sits over the columns, outside their sideways scroll. */
function renderBoardStripAbove(container: HTMLElement, board: BoardView, actions: BoardActions): void {
  const strip = renderBoardStrip(board, actions);
  const previous = container.previousElementSibling;
  if (previous?.classList.contains("board-strip")) previous.replaceWith(strip);
  else container.before(strip);
}

/** Cards dropped anywhere on a column land before the card under the pointer, counted in the full column. */
function attachCardDropTarget(
  column: HTMLElement,
  list: HTMLElement,
  columnId: string,
  allCards: TaskCardView[],
  state: BoardViewState,
  actions: BoardActions,
): void {
  const findCardAfterPointer = (clientY: number): HTMLElement | null => {
    const cards = [...list.querySelectorAll<HTMLElement>(".card:not(.dragging)")];
    return cards.find((card) => {
      const rect = card.getBoundingClientRect();
      return clientY < rect.top + rect.height / 2;
    }) ?? null;
  };
  column.addEventListener("dragover", (event) => {
    if (!state.draggingTaskIds) return;
    event.preventDefault();
    const marker = document.querySelector(".drop-marker") ?? createElement("div", { class: "drop-marker" });
    const after = findCardAfterPointer(event.clientY);
    list.insertBefore(marker, after ?? list.querySelector(".add-card"));
  });
  column.addEventListener("drop", (event) => {
    event.preventDefault();
    const taskIds = state.draggingTaskIds;
    state.draggingTaskIds = null;
    document.querySelector(".drop-marker")?.remove();
    if (!taskIds) return;
    const after = findCardAfterPointer(event.clientY);
    const order = allCards.map((task) => task.id).filter((id) => !taskIds.includes(id));
    const index = after?.dataset.taskId ? order.indexOf(after.dataset.taskId) : order.length;
    api.moveTasks(taskIds, columnId, index < 0 ? order.length : index).then(actions.refreshBoard, showError);
  });
}

/** Enter creates the task and opens it, a lasting blur creates it where it stands, Escape drops it. */
function showNewCardInput(list: HTMLElement, columnId: string, end: ColumnEnd, actions: BoardActions): void {
  list.querySelector(".new-card")?.remove();
  const input = createElement("input", { class: "new-card", placeholder: "new task title, Enter to create" });
  if (end === "top") list.prepend(input);
  else list.insertBefore(input, list.querySelector(".add-card"));
  input.focus();
  // Set once the title is on its way or dropped: Enter, then the blur of the input's removal, makes one task.
  let settled = false;
  const createTypedTask = (onCreated: (taskId: string) => void) => {
    settled = true;
    api.createTask(input.value, columnId, end).then(({ id }) => {
      input.remove();
      onCreated(id);
      actions.refreshBoard();
    }, (error: unknown) => {
      // The title stays in the input, to try again.
      settled = false;
      showError(error);
    });
  };
  input.addEventListener("keydown", (event) => {
    if (settled) return;
    if (event.key === "Escape") {
      settled = true;
      input.remove();
    }
    if (event.key !== "Enter" || !input.value.trim()) return;
    createTypedTask((id) => {
      // The new card belongs on the board, not behind a filter typed before it existed.
      clearBoardFilter();
      actions.openTaskPane(id);
    });
  });
  // Switching to another window blurs the input but leaves it the active element: the title is still being typed.
  input.addEventListener("blur", () => setTimeout(() => {
    if (settled || document.activeElement === input) return;
    if (!input.value.trim()) return input.remove();
    settled = true;
    // The click that left the input lands before the new card redraws the board under it. It went
    // elsewhere on purpose, so the new task's pane does not open over it.
    runWhenPointerIsUp(() => createTypedTask(() => {
      if (document.activeElement !== findFilterInput()) clearBoardFilter();
    }));
  }));
}

function renderAddColumnButton(actions: BoardActions): HTMLElement {
  const button = createElement("button", { class: "add-column", title: "add a column" }, "+");
  button.addEventListener("click", () =>
    showNewColumnInput((ghost) => button.replaceWith(ghost), (ghost) => ghost.replaceWith(button), undefined, actions),
  );
  return button;
}

/** What a card shows is what it can be found by: title, notes, tags, and its tracker id. */
function doesTaskMatchQuery(task: TaskCardView, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  const trackerId = task.trackerUrl ? describeTrackerId(task.trackerUrl) : "";
  return [task.title, task.notesPreview, trackerId, ...task.tags].some((text) => text.toLowerCase().includes(needle));
}

// ---- The filter bar: "N of M tasks" while a query is on, and × to show every task again ----

function findFilterInput(): HTMLInputElement | null {
  return document.getElementById("filter") as HTMLInputElement | null;
}

function clearBoardFilter(): void {
  const filter = findFilterInput();
  if (!filter || !filter.value) return;
  filter.value = "";
  filter.dispatchEvent(new Event("input", { bubbles: true }));
}

function renderFilterTally(board: BoardView, query: string): void {
  const filter = findFilterInput();
  if (!filter) return;
  let tally = document.getElementById("filter-tally");
  if (!tally) {
    tally = createElement("span", { id: "filter-tally", class: "filter-tally" });
    filter.after(tally);
  }
  if (!query.trim()) {
    tally.replaceChildren();
    return;
  }
  const showing = board.tasks.filter((task) => doesTaskMatchQuery(task, query)).length;
  const clear = createElement("button", { class: "icon-button", title: "show every task again" }, "×");
  clear.addEventListener("click", clearBoardFilter);
  tally.replaceChildren(showing ? `${showing} of ${board.tasks.length} tasks` : "no task matches", clear);
}

/**
 * A trackpad scroll keeps the axis it started on for the whole gesture, as in moon: a column
 * scrolled down does not also slide the board sideways.
 */
function lockWheelScrollToOneAxis(container: HTMLElement): void {
  if (container.dataset.wheelLocked) return;
  container.dataset.wheelLocked = "1";
  let axis: "x" | "y" | null = null;
  let lastWheelAt = 0;
  container.addEventListener("wheel", (event) => {
    if (event.ctrlKey) return;
    const now = performance.now();
    if (now - lastWheelAt > WHEEL_GESTURE_GAP_MS) axis = null;
    lastWheelAt = now;
    if (!axis) {
      if (!event.deltaX && !event.deltaY) return;
      axis = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? "x" : "y";
    }
    const offAxis = axis === "x" ? event.deltaY : event.deltaX;
    if (!offAxis) return;
    event.preventDefault();
    const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? container.clientHeight : 1;
    if (axis === "x") {
      container.scrollLeft += event.deltaX * scale;
      return;
    }
    const list = (event.target as Element).closest<HTMLElement>(".card-list");
    if (list) list.scrollTop += event.deltaY * scale;
  }, { passive: false });
}

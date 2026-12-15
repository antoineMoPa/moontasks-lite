// The cards the board has marked, and what a click does to them - moon's `selection.rs`.
//
// A plain click marks one card and opens its pane; ⌘/Ctrl+click puts one card in or out;
// shift+click takes the run between the anchor and the card clicked, in that card's column.
// One card marked is a task to read; several are a group to drag, or to work on together.

import type { BoardView, TaskCardView } from "../board_types.js";

export interface BoardMarks {
  marked: Set<string>;
  /** Where a shift+click measures its run from: the last card clicked without shift. */
  anchor: string | null;
}

export interface CardClickModifiers {
  shiftKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
}

export function createBoardMarks(): BoardMarks {
  return { marked: new Set(), anchor: null };
}

export function markOnlyTask(marks: BoardMarks, taskId: string): void {
  marks.marked = new Set([taskId]);
  marks.anchor = taskId;
}

export function clearBoardMarks(marks: BoardMarks): void {
  marks.marked = new Set();
  marks.anchor = null;
}

/**
 * Apply a click on a card to the marks. Returns true when the click asks for the card's pane,
 * which only a plain click does.
 */
export function applyCardClickToMarks(
  marks: BoardMarks,
  taskId: string,
  modifiers: CardClickModifiers,
  shownColumnIds: (taskId: string) => string[],
): boolean {
  if (modifiers.metaKey || modifiers.ctrlKey) {
    if (!marks.marked.delete(taskId)) marks.marked.add(taskId);
    marks.anchor = taskId;
    return false;
  }
  if (modifiers.shiftKey) {
    extendMarksToTask(marks, taskId, shownColumnIds(taskId));
    return false;
  }
  markOnlyTask(marks, taskId);
  return true;
}

/**
 * Mark the run between the anchor and this card, among the cards its column shows. A card
 * with no anchor in its column starts a run of its own. The anchor stays, so a second
 * shift+click stretches the same run.
 */
function extendMarksToTask(marks: BoardMarks, taskId: string, shownInColumn: string[]): void {
  const to = shownInColumn.indexOf(taskId);
  const from = marks.anchor ? shownInColumn.indexOf(marks.anchor) : -1;
  if (to < 0 || from < 0) {
    markOnlyTask(marks, taskId);
    return;
  }
  marks.marked = new Set(shownInColumn.slice(Math.min(from, to), Math.max(from, to) + 1));
}

/** The marked cards in the order the board holds them: column by column, top to bottom. */
export function listMarkedTasksInBoardOrder(board: BoardView, marks: BoardMarks): TaskCardView[] {
  return board.columns.flatMap((column) =>
    board.tasks.filter((task) => task.column === column.id && marks.marked.has(task.id)));
}

/** Forget marks on cards the board no longer has. */
export function dropMarksOfGoneTasks(board: BoardView, marks: BoardMarks): void {
  const present = new Set(board.tasks.map((task) => task.id));
  for (const id of marks.marked) if (!present.has(id)) marks.marked.delete(id);
  if (marks.anchor && !present.has(marks.anchor)) marks.anchor = null;
}

export interface WorkOnMarked {
  title: string;
  notes: string;
  /** The column of the first marked card: the new card joins the tasks it is for. */
  column: string;
}

/** moon's `work_on_marked::from_marked`: one card whose notes point at the marked folders. */
export function describeWorkOnMarked(board: BoardView, tasks: TaskCardView[]): WorkOnMarked | null {
  const [first, second] = tasks;
  if (!first || !second) return null;
  const folders = tasks.map((task) => `- ${task.title}: ${board.repoPath}/.moontasks/${task.id}\n`).join("");
  return {
    title: `Work on ${tasks.map((task) => task.title).join(" + ")}`,
    notes: `Work on these tasks together. Each folder holds that task's notes.md and anything left in it.\n\n${folders}`,
    column: first.column,
  };
}

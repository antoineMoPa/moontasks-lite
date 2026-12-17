// The strip over a task's terminal, as moon's board/header.rs: the task's whole title and its
// tags. Tasks' agents share one tab, so this is what says whose agent it shows.

import type { BoardView } from "../board_types.js";
import { describeTagStyle } from "./board_card.js";
import { createElement } from "./dom_helpers.js";

/** Which of the two shared tabs a run is shown in. */
export type RunTabKind = "agent" | "shell";

export interface TaskRunHeader {
  element: HTMLElement;
  updateTaskRunHeader(board: BoardView): void;
}

export function createTaskRunHeader(taskId: string, runKind: RunTabKind): TaskRunHeader {
  const element = createElement("div", { class: "task-run-header" });
  let drawn = "";
  const updateTaskRunHeader = (board: BoardView) => {
    const task = board.tasks.find((candidate) => candidate.id === taskId);
    const title = task?.title ?? (taskId === board.boardTask?.id ? `Board ${board.repoName} ${runKind}` : "");
    const tags = task?.tags ?? [];
    // Redrawn only when it reads differently: the board refreshes every few seconds.
    const next = JSON.stringify([title, tags]);
    if (next === drawn) return;
    drawn = next;
    element.replaceChildren(
      ...(title ? [createElement("div", { class: "task-run-title" }, title)] : []),
      ...(tags.length ? [createElement("div", { class: "task-run-tags" }, ...tags.map((tag) => createElement("span", { class: "tag", style: describeTagStyle(tag) }, tag)))] : []),
    );
  };
  return { element, updateTaskRunHeader };
}

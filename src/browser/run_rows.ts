// A task's runs as moon lists them, on a card and, side by side, on the board strip: dot, name,
// hook mark, [stop] for a going agent, [resume] for an ended agent or one another moon holds, and the × that closes it (moon's resources.rs).

import type { RunView } from "../board_types.js";
import { api } from "./api_client.js";
import type { BoardActions, TaskRef } from "./board_view.js";
import { renderCloseMark, renderConfirmingCloseMark } from "./card_close_marks.js";
import { createElement, showError } from "./dom_helpers.js";
import { renderHookMark } from "./hooks/hook_pills.js";
import { describeRunHover, readRunTabPlace, renderRunDot, type RunTabPlace } from "./run_activity.js";

/**
 * One run as moon lists it on a card or the board strip: dot, name, hook mark. A going run opens its terminal; an
 * ended agent run is muted, with a hollow dot, and a click on it - or on its [resume] - starts
 * it again where it left off. ⌘/Ctrl+click does the same in a tab of its own.
 */
export function renderTaskRunRow(task: TaskRef, run: RunView, actions: BoardActions): HTMLElement {
  const resume = (place: RunTabPlace) => api.resumeRun(task.id, run.id).then(({ terminalId }) => {
    actions.refreshBoard();
    actions.openRunTerminal(task, { ...run, state: "running_here", terminalId }, place);
  }, showError);
  const hover = describeRunRowHover(run);
  const row = createElement(
    "button",
    { class: `card-run ${run.state}${run.canResume ? " resumable" : ""}`, title: hover },
    renderRunDot(run),
    " ",
    createElement("span", { class: "card-run-name" }, run.name),
    renderHookMark(run, null),
  );
  row.addEventListener("click", (event) => {
    event.stopPropagation();
    if (run.state === "running_here") actions.openRunTerminal(task, run, readRunTabPlace(event));
    else if (run.canResume) void resume(readRunTabPlace(event));
  });
  let resumeButton: HTMLElement | null = null;
  if (run.canResume) {
    resumeButton = createElement("button", { class: "card-run-resume", title: hover }, "[resume]");
    resumeButton.addEventListener("click", (event) => {
      event.stopPropagation();
      void resume(readRunTabPlace(event));
    });
  }
  return createElement("div", { class: "card-row" }, row, renderRunStopButton(run, actions), resumeButton, renderRunCloseMark(task, run, actions));
}

/** moon's stop on a going agent: it ends, and its row stays to resume it. A shell has nothing to keep: only its ×. */
function renderRunStopButton(run: RunView, actions: BoardActions): HTMLElement | null {
  const { terminalId } = run;
  if (run.kind !== "agent" || run.state !== "running_here" || !terminalId) return null;
  const stop = createElement("button", { class: "card-run-stop", title: "End this agent, keeping the run to come back to" }, "[stop]");
  stop.addEventListener("click", (event) => {
    event.stopPropagation();
    api.stopTerminal(terminalId).then(actions.refreshBoard, showError);
  });
  return stop;
}

/** What a click on a run's row does: open it, resume it, or take it over from another moon. */
function describeRunRowHover(run: RunView): string {
  if (run.canResume && run.state === "running_elsewhere") return "Running in another moon (its window closed?): end it there and resume it here";
  if (run.canResume) return "Start this agent again where it left off";
  return run.state === "ended" ? "This run has ended" : describeRunHover(run, "open its terminal");
}

/** moon's × on a run row: a running one asks first, since ending it stops the agent. */
function renderRunCloseMark(task: TaskRef, run: RunView, actions: BoardActions): HTMLElement {
  const removeRun = () => api.removeRunOfTask(task.id, run.id).then(actions.refreshBoard, showError);
  if (run.state === "running_elsewhere") {
    return renderCloseMark("Take this run off the task, where it goes on going", removeRun);
  }
  if (run.state === "ended") {
    return renderConfirmingCloseMark("Take this run off the task", "remove", "this takes the run off the task for good", removeRun);
  }
  const isShell = run.kind === "shell";
  return renderConfirmingCloseMark(
    isShell ? "Close this shell" : "End this run and take it off the task",
    isShell ? "close" : "end",
    isShell ? "this ends the shell and what runs in it" : "this stops the agent and takes the run off the task",
    removeRun,
  );
}

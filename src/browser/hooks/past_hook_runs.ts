// A hook's past runs, listed in its editor as moon's past_hook_runs.rs: every run the hook
// started on any card or the board, newest first, with when it started, [view] (what it
// printed, without starting it again), and [stop] or [resume].

import type { BoardView, KeptHookRun, RunView } from "../../board_types.js";
import { api } from "../api_client.js";
import type { BoardActions } from "../board_view.js";
import { createElement } from "../dom_helpers.js";
import { openFileInTab } from "../files/file_opening.js";
import { describeRunHover, readRunTabPlace, renderRunDot } from "../run_activity.js";
import { renderHookMark } from "./hook_pills.js";

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export interface PastHookRun {
  taskId: string;
  taskTitle: string;
  run: RunView;
}

/** Every run of the hook called `label` (a column's heading or a schedule's name), newest first. */
export function collectRunsOfHook(board: BoardView, label: string): PastHookRun[] {
  const tasks = [...board.tasks, ...(board.boardTask ? [board.boardTask] : [])];
  const runs: PastHookRun[] = tasks.flatMap((task) =>
    task.runs.filter((run) => run.startedByHook === label).map((run) => ({ taskId: task.id, taskTitle: task.title, run })));
  // A hook's shell moon kept with what it printed, recorded on no card.
  for (const kept of board.hooks.keptRuns) {
    if (kept.hook_label === label && runs.every((listed) => listed.run.id !== kept.id)) runs.push(describeKeptRun(kept));
  }
  return runs.sort((a, b) => b.run.startedAtUnix - a.run.startedAtUnix);
}

function describeKeptRun(kept: KeptHookRun): PastHookRun {
  return {
    taskId: kept.task_id,
    taskTitle: kept.task_title,
    run: {
      id: kept.id, kind: "shell", agent: "none", name: kept.name, state: "ended", terminalId: null,
      startedAtUnix: kept.started_at_unix, canResume: false, quietForSecs: null, startedByHook: kept.hook_label,
    },
  };
}

/** `09:15` today, `yesterday 17:15`, `November 12 08:30` before that. */
export function describeWhenRunStarted(unix: number, now = new Date()): string {
  const date = new Date(unix * 1000);
  const clock = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const daysAgo = Math.round((today - day) / 86_400_000);
  if (daysAgo === 0) return clock;
  if (daysAgo === 1) return `yesterday ${clock}`;
  return `${MONTH_NAMES[date.getMonth()]} ${date.getDate()} ${clock}`;
}

export function renderPastSessions(
  runs: PastHookRun[],
  actions: BoardActions,
  onError: (error: unknown) => void,
  onViewOpened: () => void,
): HTMLElement {
  const heading = createElement("div", { class: "hook-past-heading" }, "PAST SESSIONS");
  if (!runs.length) return createElement("div", { class: "hook-past" }, heading, createElement("div", { class: "hook-muted" }, "none yet"));
  const rows = runs.map((past) => renderPastSessionRow(past, actions, onError, onViewOpened));
  return createElement("div", { class: "hook-past" }, heading, createElement("div", { class: "hook-past-list" }, ...rows));
}

function renderPastSessionRow(past: PastHookRun, actions: BoardActions, onError: (error: unknown) => void, onViewOpened: () => void): HTMLElement {
  const { run } = past;
  const task = { id: past.taskId, title: past.taskTitle };
  const running = run.state === "running_here";
  const name = createElement("button", { class: `hook-past-name${running ? "" : " ended"}`, title: running ? describeRunHover(run, "Open this shell in a tab") : past.taskTitle }, run.name);
  if (running) name.addEventListener("click", (event) => actions.openRunTerminal(task, run, readRunTabPlace(event)));
  const view = createElement("button", { class: "hook-button accent-2", title: "Read what this run did, without starting it again" }, "view");
  view.addEventListener("click", () => {
    api.readHookRunTrace(past.taskId, run.id).then(({ filePath }) => {
      onViewOpened();
      openFileInTab(filePath);
    }, onError);
  });
  let keep: HTMLElement | null = null;
  if (running && run.kind === "agent" && run.terminalId) {
    keep = createElement("button", { class: "hook-button muted", title: "End this shell, keeping the run to come back to" }, "stop");
    keep.addEventListener("click", () => api.stopTerminal(run.terminalId!).then(actions.refreshBoard, onError));
  } else if (run.canResume) {
    keep = createElement("button", { class: "hook-button accent", title: "Start this agent again where it left off" }, "resume");
    keep.addEventListener("click", (event) => {
      const place = readRunTabPlace(event);
      api.resumeRun(past.taskId, run.id).then(({ terminalId }) => {
        actions.openRunTerminal(task, { ...run, state: "running_here", terminalId }, place);
        actions.refreshBoard();
      }, onError);
    });
  }
  return createElement("div", { class: "hook-past-row" },
    renderRunDot(run), name, createElement("span", { class: "spacer" }),
    renderHookMark(run, describeWhenRunStarted(run.startedAtUnix)), keep, view);
}

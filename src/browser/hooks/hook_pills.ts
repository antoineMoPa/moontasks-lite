// The board's hooks, as moon's native/board/hooks.rs draws them: a pill at the right of a
// column's heading for the agent its hook starts (a faint `+` while the pointer is over a
// heading without one), a pill beside `board` for each schedule, a mark on every run a hook
// started, and a line on a card the hooks have stopped on. Icons: Lucide's fishing-hook, clock.

import { HOOK_RUNS_IN_A_ROW_CAP, type BoardColumn, type BoardView, type RunView, type TaskCardView } from "../../board_types.js";
import { describeScheduleEvery, describeSchedulePill, describeStartWord } from "../../hooks/hook_words.js";
import type { BoardActions } from "../board_view.js";
import { createElement, showMenu } from "../dom_helpers.js";
import { describeRunHover, renderRunDot } from "../run_activity.js";
import { isHookEditorOpenOn, openHookEditor, type HookEditorTarget } from "./hook_editor.js";

const SVG_NS = "http://www.w3.org/2000/svg";

type HookIcon = "fishing-hook" | "clock";
type PillKind = "column" | "schedule" | "ghost";

/** Lucide's icon on its 24-unit grid, stroked in the current color. */
export function renderHookIcon(icon: HookIcon): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "hook-icon");
  const shapes: Array<[string, Record<string, string>]> = icon === "clock"
    ? [["circle", { cx: "12", cy: "12", r: "10" }], ["polyline", { points: "12 6 12 12 16 14" }]]
    : [
        ["path", { d: "m17.586 11.414-5.93 5.93a1 1 0 0 1-8-8l3.137-3.137a.707.707 0 0 1 1.207.5V10" }],
        ["path", { d: "M20.414 8.586 22 7" }],
        ["circle", { cx: "19", cy: "10", r: "2" }],
      ];
  for (const [tag, attributes] of shapes) {
    const shape = document.createElementNS(SVG_NS, tag);
    for (const [name, value] of Object.entries(attributes)) shape.setAttribute(name, value);
    svg.append(shape);
  }
  return svg;
}

/** An icon and a word on a rounded ground of the pill's color, a green dot while a run goes. */
function renderHookPill(kind: PillKind, text: string, live: boolean, editing: boolean, hover: string): HTMLButtonElement {
  return createElement(
    "button",
    { class: `hook-pill for-${kind}${editing ? " editing" : ""}`, title: hover },
    renderHookIcon(kind === "schedule" ? "clock" : "fishing-hook"),
    live ? createElement("span", { class: "hook-live-dot" }) : null,
    createElement("span", {}, text),
  );
}

/** Whether a run of the hook called `label` (a column's heading, a schedule's name) is going. */
export function isHookRunning(board: BoardView, label: string): boolean {
  return [...board.tasks.flatMap((task) => task.runs), ...(board.boardTask?.runs ?? [])]
    .some((run) => run.startedByHook === label && run.state !== "ended");
}

/** The pill at the right of a column's heading, or the faint `+` that makes one. */
export function renderColumnHookPill(board: BoardView, column: BoardColumn, actions: BoardActions): HTMLElement {
  const hook = board.hooks.columns.find((candidate) => candidate.column === column.id);
  const target: HookEditorTarget = { kind: "column", column: column.id };
  const editing = isHookEditorOpenOn(target);
  const pill = hook
    ? renderHookPill("column", describeStartWord(hook), isHookRunning(board, column.label), editing,
      `When a card arrives in ${column.label}, start ${describeStartWord(hook)} on it. Click to change${describeHarnessHover(hook.harness)}`)
    : renderHookPill("ghost", "+", false, editing, `Start an agent on every card that arrives in ${column.label}`);
  pill.addEventListener("click", (event) => {
    event.stopPropagation();
    openHookEditor(target, pill, board, actions);
  });
  return pill;
}

/** Lite starts no harness: the hover says so, as moon's does on a machine without it. */
function describeHarnessHover(harness: string | null): string {
  return harness ? `.\nmoontasks-lite starts no harness, so ${harness} does not start here` : "";
}

/**
 * moon's board task strip, over the columns: `board`, its schedules' pills, the board's own runs
 * that are going, and its `[start]`, which offers `schedule…` after the agents.
 */
export function renderBoardStrip(board: BoardView, actions: BoardActions): HTMLElement {
  const label = createElement("span", {
    class: "board-strip-label",
    title: "The board's own agents and shells: started from here rather than from a card, to work on the board itself or on something no card is about",
  }, board.boardTask?.title ?? "board");
  const pills = board.hooks.schedules.map((schedule) => {
    const target: HookEditorTarget = { kind: "schedule", name: schedule.name };
    const pill = renderHookPill("schedule", describeSchedulePill(schedule), isHookRunning(board, schedule.name), isHookEditorOpenOn(target),
      `Starts ${describeStartWord(schedule)} on the board ${describeScheduleEvery(schedule.every)}. Click to change${describeHarnessHover(schedule.harness)}`);
    pill.addEventListener("click", () => openHookEditor(target, pill, board, actions));
    return pill;
  });
  const boardTask = board.boardTask;
  const runs = (boardTask?.runs ?? []).filter((run) => run.state !== "ended").map((run) => {
    const row = createElement("button", { class: `card-run board-run ${run.state}`, title: describeRunHover(run, "open its terminal") },
      renderRunDot(run), ` ${run.name}`, renderHookMark(run, null));
    row.addEventListener("click", () => {
      if (run.state === "running_here" && boardTask) actions.openRunTerminal(boardTask, run);
    });
    return row;
  });
  // moon's board `[start]`: always shown, unlike a card's, which waits for the pointer.
  const start = createElement("button", { class: "board-start", title: "Start an agent or a shell on the board, or a schedule" }, "[start]");
  start.addEventListener("click", (event) => {
    event.stopPropagation();
    showMenu(start, [
      ["claude", () => actions.startRunOnBoardTask("claude")],
      ["codex", () => actions.startRunOnBoardTask("codex")],
      ["shell", () => actions.startRunOnBoardTask("shell")],
      ["schedule…", () => openHookEditor({ kind: "schedule", name: null }, start, board, actions)],
    ]);
  });
  return createElement("div", { class: "board-strip" }, label, ...pills, ...runs, start);
}

/**
 * On a run's row, when a hook started it: the hook's icon and its column or schedule, or, in
 * the hook's own editor (`when` given), when it started.
 */
export function renderHookMark(run: RunView, when: string | null): HTMLElement | null {
  if (!run.startedByHook) return null;
  return createElement("span", { class: "hook-mark", title: `Started by the ${run.startedByHook} hook` },
    renderHookIcon("fishing-hook"), when ?? run.startedByHook);
}

/** The line a card says when the hooks have stopped on it. */
export function renderHooksStoppedNote(task: TaskCardView): HTMLElement | null {
  if (!task.hooksStopped) return null;
  return createElement("div", { class: "hooks-stopped", title: "Move the card yourself and its hooks start again" },
    `Hooks stopped: ${HOOK_RUNS_IN_A_ROW_CAP} hook runs in a row on this card`);
}

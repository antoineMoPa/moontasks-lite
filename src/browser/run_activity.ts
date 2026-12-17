// A run's dot, as moon draws it: green while the agent prints, amber once it has printed
// nothing for AGENT_QUIET_SECS (it waits on you), hollow once the run has ended.

import { AGENT_QUIET_SECS, type RunView } from "../board_types.js";
import { createElement } from "./dom_helpers.js";

/** The tab a run opens in: the one all tasks' agents (or shells) take turns in, or one that stays its own. */
export type RunTabPlace = "shared" | "own";

export function isRunQuiet(run: RunView): boolean {
  return run.state === "running_here" && (run.quietForSecs ?? 0) >= AGENT_QUIET_SECS;
}

/** `45s`, `2m 05s`, `1h 03m`: moon's quiet_text. */
export function describeElapsedSeconds(secs: number): string {
  const hours = Math.floor(secs / 3600);
  const minutes = Math.floor((secs % 3600) / 60);
  const seconds = secs % 60;
  if (hours) return `${hours}h ${String(minutes).padStart(2, "0")}m`;
  if (minutes) return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
  return `${seconds}s`;
}

export function renderRunDot(run: RunView): HTMLElement {
  const quiet = isRunQuiet(run);
  return createElement("span", { class: `run-dot${quiet ? " quiet" : ""}` }, run.state === "ended" ? "○" : "●");
}

/** ⌘/Ctrl+click on a run opens it in a tab of its own, as a browser does with a link. */
export function readRunTabPlace(event: MouseEvent): RunTabPlace {
  return event.metaKey || event.ctrlKey ? "own" : "shared";
}

/** The hover of a run's row: what a click does, and how long a quiet agent has been quiet. */
export function describeRunHover(run: RunView, opens: string): string {
  if (run.state === "running_elsewhere") return "running in another moon";
  if (isRunQuiet(run)) return `${opens}\nnothing printed for ${describeElapsedSeconds(run.quietForSecs ?? 0)} - waiting on you?`;
  return opens;
}

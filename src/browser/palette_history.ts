// moon's palette history (native/palette/history.rs): the box of what was run from the
// palette, drawn above it. Faint at rest; ↑ on the list's first row, or Ctrl+R, puts the
// keyboard in it, and it rolls so the entry the keyboard is on is the bottom one.

import type { BoardView, HistoryEntry, HistoryThing, RunView } from "../board_types.js";
import { addRecordToHistory, isSameHistoryThing } from "../board_types.js";
import { isRunQuiet } from "./run_activity.js";
import { api } from "./api_client.js";
import { openPickedFileInTab } from "./files/file_opening.js";
import { QUICK_TASK_AGENTS, type PaletteContext, type PaletteRow } from "./palette_rows.js";

export const HISTORY_LABEL = "history";
export const NOTHING_MATCHES = "nothing in the history matches";
/** What the query line says before what is typed while Ctrl+R searches the history. */
export const SEARCH_LABEL = "history search:";

/** The colours of moon's theme the entries are written in. */
const INK = { added: "#5ccf8a", partial: "#f0b35a", muted: "#a9b6c4" };
/** Quick tasks end in the done column, where their entries go. */
const ENDS_QUICK_TASKS_IN = "done";

/** The project's entries as last read, oldest first, and whether `!` lines run here. Kept across openings. */
const held: { entries: HistoryEntry[] | null; shellOn: boolean } = { entries: null, shellOn: true };

/** Read the project's history for the palette being opened; what was read last stays up until it comes. */
export function loadPaletteHistory(onLoaded: () => void): void {
  void api.readPaletteHistory().then(
    ({ entries, shell }) => {
      held.entries = entries;
      held.shellOn = shell;
      onLoaded();
    },
    () => undefined,
  );
}

export function isPaletteShellOn(): boolean {
  return held.shellOn;
}

/** Whether there is a history to draw above the palette at all, whatever is typed. */
export function hasPaletteHistory(): boolean {
  return !!held.entries?.length;
}

/** Keep `thing` as just run, here and on the server, dropping with it what is gone. */
export function recordInPaletteHistory(thing: HistoryThing, gone: HistoryThing[] = []): void {
  const record = { entry: { thing, ran_at_unix: Math.floor(Date.now() / 1000) }, gone };
  if (held.entries) held.entries = addRecordToHistory(held.entries, record);
  void api.recordInPaletteHistory(record).catch(() => undefined);
}

/** Where the keyboard is in the box; at rest it is in the palette's list. */
export class HistoryCursor {
  active = false;
  /** Ctrl+R's search, which the query line says it is in. */
  searching = false;
  /** The entry the keyboard is on, by its place among the matches, newest first. */
  highlighted = 0;
  private query = "";

  /** A different query matches different entries: the newest of them is the one the keyboard is on. */
  followQuery(query: string): void {
    if (this.query === query) return;
    this.query = query;
    this.highlighted = 0;
  }

  /** ↑: one entry older, or into the box from the list's first row. Whether the key was the box's. */
  moveUp(onFirstRow: boolean, matches: number): boolean {
    if (this.active) {
      this.highlighted = Math.max(0, Math.min(this.highlighted + 1, matches - 1));
      return true;
    }
    if (!onFirstRow) return false;
    this.active = true;
    this.highlighted = 0;
    return true;
  }

  /** ↓: one entry newer, or out of the box from the newest. Whether the key was the box's. */
  moveDown(): boolean {
    if (!this.active) return false;
    if (this.highlighted === 0) this.rest();
    else this.highlighted -= 1;
    return true;
  }

  /** Ctrl+R: into the box's search on the newest match, or once in it the next older match. */
  searchOlder(matches: number): void {
    if (this.searching) {
      this.highlighted = Math.max(0, Math.min(this.highlighted + 1, matches - 1));
      return;
    }
    this.active = true;
    this.searching = true;
    this.highlighted = 0;
  }

  /** Back to faint, the keyboard in the palette's list. What is typed stays. */
  rest(): void {
    this.active = false;
    this.searching = false;
    this.highlighted = 0;
  }
}

/** One entry as the box lists it: what it records when run again, its row, and what running it does. */
export interface ShownEntry {
  thing: HistoryThing;
  row: PaletteRow;
  /** A line of shell is put back on the query line and run under the palette. */
  shellLine: string | null;
  run(): void;
}

/** What the entries are reached through: the palette's commands now, the board, how to close. */
export interface HistoryReach {
  context: PaletteContext;
  commandRows: PaletteRow[];
  closePalette(): void;
}

type Reach = { kind: "runs"; row: PaletteRow; shellLine: string | null; run: () => void } | { kind: "hidden" } | { kind: "gone" };

/** The entries the box lists for what is typed, newest first. After `!` only lines of shell, matched against what follows. */
export function listShownEntries(reach: HistoryReach, query: string, shellLine: string | null): ShownEntry[] {
  const terms = (shellLine ?? query).toLowerCase().split(/\s+/).filter(Boolean);
  const now = Math.floor(Date.now() / 1000);
  const shown: ShownEntry[] = [];
  for (const entry of [...(held.entries ?? [])].reverse()) {
    if (shellLine !== null && entry.thing.kind !== "shell") continue;
    const reached = reachHistoryThing(reach, entry.thing);
    if (reached.kind !== "runs") continue;
    const searchable = `${reached.row.title} ${reached.row.description}`.toLowerCase();
    if (!terms.every((term) => searchable.includes(term))) continue;
    const row = { ...reached.row, asides: [...(reached.row.asides ?? []), { text: describeAge(now - entry.ran_at_unix) }] };
    const thing = entry.thing.kind === "command" ? { ...entry.thing, title: row.title, description: row.description } : entry.thing;
    shown.push({ thing, row, shellLine: reached.shellLine, run: reached.run });
  }
  return shown;
}

/** The things of the entries no longer there, to drop with the next write. */
export function findGoneThings(reach: HistoryReach): HistoryThing[] {
  return (held.entries ?? []).filter((entry) => reachHistoryThing(reach, entry.thing).kind === "gone").map((entry) => entry.thing);
}

function reachHistoryThing(reach: HistoryReach, thing: HistoryThing): Reach {
  const board = reach.context.readBoard();
  switch (thing.kind) {
    case "command": {
      const command = reach.commandRows.find((row) => row.history?.kind === "command" && isSameHistoryThing(row.history, thing));
      if (!command) return { kind: "gone" };
      return { kind: "runs", row: { title: command.title, description: command.description, run: command.run }, shellLine: null, run: command.run };
    }
    case "file":
    case "line": {
      if (!board || board.repoPath !== thing.repo_path) return { kind: "hidden" };
      const open = () => {
        reach.closePalette();
        openPickedFileInTab(thing.file_path, thing.kind === "line" ? thing.line_number : undefined);
      };
      const name = thing.file_path.slice(thing.file_path.lastIndexOf("/") + 1);
      const row: PaletteRow =
        thing.kind === "file"
          ? { title: name, description: thing.file_path, asides: [{ text: "file", boxed: true }], run: open }
          : { title: thing.text || "(blank line)", prefix: { text: String(thing.line_number) }, description: thing.file_path, asides: [{ text: "line", boxed: true }], run: open };
      return { kind: "runs", row, shellLine: null, run: open };
    }
    case "shell": {
      if (!held.shellOn) return { kind: "hidden" };
      const row = { ...buildShellRow(thing.line), asides: [{ text: "shell", boxed: true }] };
      return { kind: "runs", row, shellLine: thing.line, run: () => undefined };
    }
    case "quick_task":
      return reachQuickTask(reach, board, thing);
  }
}

/** A line of shell as a row shows it: `$ line`, monospace, the `$` in green. */
export function buildShellRow(line: string): PaletteRow {
  return { title: line, prefix: { text: "$", color: INK.added }, mono: true, description: "", run: () => undefined };
}

/**
 * A quick task's entry: there while its card is open and not done, saying how its agent is
 * doing; running it brings that agent's terminal forward, or the task's page once none runs.
 */
function reachQuickTask(reach: HistoryReach, board: BoardView | null, thing: Extract<HistoryThing, { kind: "quick_task" }>): Reach {
  if (!board) return { kind: "hidden" };
  const card = board.tasks.find((task) => task.id === thing.task_id && task.column !== ENDS_QUICK_TASKS_IN);
  if (!card) return { kind: "gone" };
  const running = card.runs
    .filter((run) => run.kind === "agent" && run.state === "running_here" && run.terminalId)
    .sort((a, b) => b.startedAtUnix - a.startedAtUnix)[0];
  const [state, color] = describeAgentState(running);
  const agentColor = QUICK_TASK_AGENTS.find(({ agent }) => agent === thing.agent)?.color ?? INK.muted;
  const run = () => {
    reach.closePalette();
    if (running && reach.context.openRunTerminal) reach.context.openRunTerminal(card, running);
    else reach.context.openTaskPane(card.id);
  };
  const row: PaletteRow = {
    title: `"${thing.title}" · `,
    inked: { text: thing.agent, color: agentColor },
    dot: agentColor,
    description: "",
    asides: [{ text: state, color }],
    run,
  };
  return { kind: "runs", row, shellLine: null, run };
}

/** How a quick task's agent is doing, as its entry says it, in its card's dot's colour. */
function describeAgentState(run: RunView | undefined): [string, string] {
  if (!run) return ["ended", INK.muted];
  if (isRunQuiet(run)) return ["waiting for you", INK.partial];
  return ["working", INK.added];
}

/** How long ago an entry was run, as the box says it. */
export function describeAge(secs: number): string {
  const minute = 60;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (secs < minute) return "now";
  if (secs < hour) return `${Math.floor(secs / minute)} min`;
  if (secs < day) return `${Math.floor(secs / hour)} h`;
  if (secs < 2 * day) return "yesterday";
  return `${Math.floor(secs / day)} days`;
}

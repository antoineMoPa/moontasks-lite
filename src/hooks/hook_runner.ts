// What fires the hooks: a look at the board every couple of seconds, as moon's hooks/runner.rs.
//
// A card's arrival is seen as its column, or the time it entered it, being other than at the
// last look, whoever moved it. The first look only notes where cards are, so starting lite
// fires nothing for moves made while it was closed. The process whose page was last focused is
// named in `.moontasks/hooks/.watcher`, and fires; while that is another live process (moon or
// another lite), this one only watches. Of those that may fire, a claim file under `.fired/`
// decides which one does. While the machine is offline, no look is taken.

import { writeFileSync, mkdirSync, readdirSync, statSync, rmSync } from "node:fs";
import { join } from "node:path";
import { HOOK_RUNS_IN_A_ROW_CAP, type BoardHooks, type ColumnHook, type Schedule, type StartedRun } from "../board_types.js";
import type { AgentRuns } from "../agents/agent_runs.js";
import type { PtyRegistry } from "../agents/pty_sessions.js";
import { readBoardConfig } from "../store/board_file.js";
import { findTaskDir, readTaskMetadata, updateTaskMetadata } from "../store/task_metadata.js";
import { BOARD_TASK_ID, ensureBoardTask, listCardTasks, readTaskNotes } from "../store/task_folders.js";
import { fillPlaceholders } from "./hook_words.js";
import { forgetOldRunsOfHook } from "./hook_run_limit.js";
import { findDueSlot, nameScheduleClaim, readLocalNow } from "./hook_clock.js";
import {
  claimHookFiring,
  describeError,
  ensurePlainFileName,
  findOutputsDir,
  hasColumnHooks,
  hasSchedules,
  isAnotherProcessWatching,
  nameThisProcessTheWatcher,
  readBoardHooks,
  sweepOldClaims,
  writeHookLogLine,
} from "./hook_store.js";
import { NetworkCheck } from "./hook_network.js";

const LOOKS_EVERY_MS = 2000;
const CLAIMS_SWEPT_EVERY_MS = 60 * 60 * 1000;
/** How many runs' outputs a board keeps: a week of an hourly schedule. */
const OUTPUTS_KEPT = 200;
/** What `{from}` says of a card made and moved between two looks. */
const NEW_CARD_FROM = "a new card";
/** What claude's notification ends with when it has finished its turn (moon's WAITING_TO_BE_TYPED_AT). */
const CLAUDE_WAITING_TO_BE_TYPED_AT = "Claude is waiting for your input";

interface CardPlace {
  column: string;
  enteredAt: number;
  movedSinceMade: boolean;
}

/** A hook's run that is open in this server: to close once done, and to keep what it prints. */
interface OpenHookRun {
  runId: string;
  taskId: string;
  hookLabel: string;
  closesWhenDone: boolean;
}

export interface HookRunnerOptions {
  /** Off in tests, which may run with no network and still want their hooks to fire. */
  checksNetwork: boolean;
}

export class HookRunner {
  private columnsSeen: Map<string, CardPlace> | null = null;
  private windowFocused = false;
  private claimsSweptAt = 0;
  private waitingOffline = false;
  private readonly openRuns = new Map<string, OpenHookRun>();
  private readonly network: NetworkCheck;
  private timer: NodeJS.Timeout | null = null;
  private looking = false;

  constructor(
    private readonly repoPath: string,
    private readonly runs: AgentRuns,
    private readonly ptys: PtyRegistry,
    options: HookRunnerOptions = { checksNetwork: true },
  ) {
    this.network = new NetworkCheck(options.checksNetwork);
  }

  startLooking(): void {
    this.timer = setInterval(() => void this.lookAtBoard(), LOOKS_EVERY_MS);
    this.timer.unref();
  }

  stopLooking(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** The page has the keyboard (or lost it): while it has, this process fires the board's hooks. */
  noteWindowFocus(focused: boolean): void {
    this.windowFocused = focused;
    if (focused) nameThisProcessTheWatcher(this.repoPath);
  }

  /** One look: what moon's runner does every LOOKS_EVERY. */
  async lookAtBoard(): Promise<void> {
    if (this.looking) return;
    this.looking = true;
    try {
      this.closeHookRunsThatAreDone();
      this.writeOutputsOfOpenRuns();
      const columnHooks = hasColumnHooks(this.repoPath);
      const schedules = hasSchedules(this.repoPath);
      // A hook written later fires on the moves after it, not on one made before.
      if (!columnHooks) this.columnsSeen = null;
      if (!columnHooks && !schedules) return;
      if (!(await this.isOnlineNotingChanges())) return;
      if (this.windowFocused) nameThisProcessTheWatcher(this.repoPath);
      const firesHere = !isAnotherProcessWatching(this.repoPath);
      const hooks = readBoardHooks(this.repoPath);
      if (columnHooks) this.fireOnArrivals(hooks, firesHere);
      if (schedules && firesHere) this.fireDueSchedules(hooks.schedules);
      if (Date.now() - this.claimsSweptAt >= CLAIMS_SWEPT_EVERY_MS) {
        this.claimsSweptAt = Date.now();
        sweepOldClaims(this.repoPath);
      }
    } catch (error) {
      writeHookLogLine(this.repoPath, `could not look at the board: ${describeError(error)}`);
    } finally {
      this.looking = false;
    }
  }

  private async isOnlineNotingChanges(): Promise<boolean> {
    const online = await this.network.isMachineOnline();
    if (online && this.waitingOffline) writeHookLogLine(this.repoPath, "back online: the hooks fire again");
    if (!online && !this.waitingOffline) {
      writeHookLogLine(this.repoPath, "offline: the hooks wait, and fire on what they missed once the network is back");
    }
    this.waitingOffline = !online;
    return online;
  }

  private fireOnArrivals(hooks: BoardHooks, firesHere: boolean): void {
    const now = this.readCardPlaces();
    const before = this.columnsSeen;
    // Noted even when another process fires, so this one picks up from here if it takes over.
    this.columnsSeen = now;
    if (!before || !firesHere) return;
    const labelOf = this.makeColumnLabeler();
    for (const [taskId, place] of now) {
      const was = before.get(taskId);
      let fromLabel: string;
      if (was && was.column === place.column && was.enteredAt === place.enteredAt) continue;
      if (was) fromLabel = labelOf(was.column);
      // A card not on the board at the last look was made since: it arrived only if it was
      // moved after it was made.
      else if (place.movedSinceMade) fromLabel = NEW_CARD_FROM;
      else continue;
      const hook = hooks.columns.find((candidate) => candidate.column === place.column);
      if (!hook) continue;
      if (!claimHookFiring(this.repoPath, `arrival-${taskId}-${place.column}-${place.enteredAt}`)) continue;
      const columnLabel = labelOf(place.column);
      writeHookLogLine(this.repoPath, this.fireColumnHook(hook, taskId, fromLabel, columnLabel));
    }
  }

  /** Start a column's hook on a card that has just arrived, and answer the log's line. */
  private fireColumnHook(hook: ColumnHook, taskId: string, fromLabel: string, columnLabel: string): string {
    try {
      if (!this.countHookRunOnCard(taskId)) {
        return `${columnLabel}: not started on ${taskId} - hooks have started ${HOOK_RUNS_IN_A_ROW_CAP} runs on it in a row; moving it yourself starts them again`;
      }
      this.startColumnHookRun(hook, taskId, fromLabel, columnLabel);
      return `${columnLabel}: started on ${taskId}`;
    } catch (error) {
      return `${columnLabel}: failed on ${taskId}: ${describeError(error)}`;
    }
  }

  /** One more hook run in a row on the card, before it starts; false for a card hooks stopped on. */
  private countHookRunOnCard(taskId: string): boolean {
    let counted = false;
    updateTaskMetadata(this.repoPath, taskId, (metadata) => {
      const inARow = metadata.hook_runs_in_a_row ?? 0;
      if (inARow >= HOOK_RUNS_IN_A_ROW_CAP) return;
      metadata.hook_runs_in_a_row = inARow + 1;
      counted = true;
    });
    return counted;
  }

  /** A column hook's run on a card, its prompt filled in from the card, counting nothing. */
  startColumnHookRun(hook: ColumnHook, taskId: string, fromLabel: string, columnLabel: string): StartedRun {
    const metadata = readTaskMetadata(this.repoPath, taskId);
    if (!metadata) throw new Error(`no task ${taskId}`);
    const prompt = fillPlaceholders(hook.prompt, {
      "{title}": metadata.title,
      "{notes}": readTaskNotes(this.repoPath, taskId),
      "{from}": fromLabel,
      "{folder}": findTaskDir(this.repoPath, taskId),
      "{id}": taskId,
    });
    return this.startAndFollowRun(taskId, hook.start, hook.harness, columnLabel, prompt);
  }

  /** A schedule's run, on the board's own task, with `{date}` filled in. */
  startScheduleRun(schedule: Schedule, date: string): StartedRun {
    ensureBoardTask(this.repoPath);
    const prompt = schedule.prompt.replaceAll("{date}", date);
    return this.startAndFollowRun(BOARD_TASK_ID, schedule.start, schedule.harness, schedule.name, prompt);
  }

  private startAndFollowRun(taskId: string, start: ColumnHook["start"], harness: string | null, label: string, prompt: string): StartedRun {
    let started: StartedRun;
    try {
      started = this.runs.startHookRun(taskId, start, harness, label, prompt);
    } catch (error) {
      throw new Error(`starting ${label}'s run: ${describeError(error)}`);
    }
    try {
      forgetOldRunsOfHook(this.repoPath, this.runs, label);
    } catch (error) {
      // The run has started: failing to tidy up after older ones is no failure of it.
      writeHookLogLine(this.repoPath, `could not forget ${label}'s old runs: ${describeError(error)}`);
    }
    pruneOutputs(findOutputsDir(this.repoPath));
    // Only an agent that says it is done is closed: claude. A shell and codex end by themselves.
    this.openRuns.set(started.terminalId, { runId: started.runId, taskId, hookLabel: label, closesWhenDone: start === "claude" });
    return started;
  }

  private fireDueSchedules(schedules: Schedule[]): void {
    const now = readLocalNow();
    for (const schedule of schedules) {
      const slot = findDueSlot(schedule, now);
      if (!slot || !claimHookFiring(this.repoPath, nameScheduleClaim(schedule.name, slot))) continue;
      let said: string;
      try {
        this.startScheduleRun(schedule, now.date);
        said = `${schedule.name}: started`;
      } catch (error) {
        said = `${schedule.name}: failed: ${describeError(error)}`;
      }
      writeHookLogLine(this.repoPath, said);
    }
  }

  /** Each card's column and when it entered it, by id. The board task is on none. */
  private readCardPlaces(): Map<string, CardPlace> {
    const places = new Map<string, CardPlace>();
    for (const { id, metadata } of listCardTasks(this.repoPath)) {
      const enteredAt = metadata.entered_column_at_unix ?? 0;
      places.set(id, { column: metadata.status!, enteredAt, movedSinceMade: enteredAt > metadata.created_at_unix });
    }
    return places;
  }

  makeColumnLabeler(): (column: string) => string {
    const columns = readBoardConfig(this.repoPath).columns;
    return (column) => columns.find((known) => known.id === column)?.label ?? column;
  }

  /**
   * Close each claude run a hook started once it says it waits to be typed at, unless a person
   * typed into it: its session stays to be resumed from the hook's past sessions.
   */
  private closeHookRunsThatAreDone(): void {
    for (const [terminalId, run] of this.openRuns) {
      const session = this.ptys.findSession(terminalId);
      if (!session?.isRunning || !run.closesWhenDone) continue;
      if (session.wasTypedIntoByPerson || !session.lastNotification?.endsWith(CLAUDE_WAITING_TO_BE_TYPED_AT)) continue;
      run.closesWhenDone = false;
      session.stopProcess();
      writeHookLogLine(this.repoPath, `${run.hookLabel}: done on ${run.taskId}, its run is in past sessions`);
    }
  }

  /** Write what each open hook run has printed to `outputs/<run>.txt`; let go of ended ones. */
  private writeOutputsOfOpenRuns(): void {
    for (const [terminalId, run] of this.openRuns) {
      const session = this.ptys.findSession(terminalId);
      if (!session) {
        this.openRuns.delete(terminalId);
        continue;
      }
      try {
        ensurePlainFileName(run.runId);
        mkdirSync(findOutputsDir(this.repoPath), { recursive: true });
        writeFileSync(join(findOutputsDir(this.repoPath), `${run.runId}.txt`), session.readPlainOutput());
      } catch (error) {
        writeHookLogLine(this.repoPath, `could not keep what ${run.runId} printed: ${describeError(error)}`);
        this.openRuns.delete(terminalId);
        continue;
      }
      if (!session.isRunning) this.openRuns.delete(terminalId);
    }
  }

  /** Write the open runs' outputs now: a run still going is read up to now. */
  flushOutputs(): void {
    this.writeOutputsOfOpenRuns();
  }
}

/** Keep the newest OUTPUTS_KEPT runs' files. */
function pruneOutputs(dir: string): void {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  const runs = new Map<string, { writtenAt: number; paths: string[] }>();
  for (const name of names) {
    const stem = name.replace(/\.[^.]+$/, "");
    const path = join(dir, name);
    const writtenAt = statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0;
    const run = runs.get(stem) ?? { writtenAt: 0, paths: [] };
    run.writtenAt = Math.max(run.writtenAt, writtenAt);
    run.paths.push(path);
    runs.set(stem, run);
  }
  [...runs.values()]
    .sort((a, b) => b.writtenAt - a.writtenAt)
    .slice(OUTPUTS_KEPT)
    .forEach((run) => run.paths.forEach((path) => rmSync(path, { force: true })));
}

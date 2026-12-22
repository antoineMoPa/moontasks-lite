// The hooks on disk, as moon keeps them under `.moontasks/hooks/`: column hooks in `columns/`,
// schedules in `board/`, claims in `.fired/`, the watcher's pid in `.watcher`, and `hooks.log`.

import { appendFileSync, existsSync, mkdirSync, openSync, closeSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BoardHooks, ColumnHook, KeptHookRun, Schedule } from "../board_types.js";
import { findTasksRoot, UserError } from "../store/board_file.js";
import { parseColumnHook, parseSchedule, renderColumnHookFile, renderScheduleFile } from "./hook_words.js";
import { readLocalNow } from "./hook_clock.js";

const HOOKS_DIR_NAME = "hooks";
const COLUMN_HOOKS_DIR_NAME = "columns";
const SCHEDULES_DIR_NAME = "board";
export const OUTPUTS_DIR_NAME = "outputs";
const CLAIMS_DIR_NAME = ".fired";
const WATCHER_FILE_NAME = ".watcher";
const LOG_FILE_NAME = "hooks.log";
/** A claim is kept long past the day a schedule's claim is for. */
const CLAIMS_KEPT_MS = 3 * 24 * 60 * 60 * 1000;

export function findHooksDir(repoPath: string): string {
  return join(findTasksRoot(repoPath), HOOKS_DIR_NAME);
}

function findColumnHooksDir(repoPath: string): string {
  return join(findHooksDir(repoPath), COLUMN_HOOKS_DIR_NAME);
}

function findSchedulesDir(repoPath: string): string {
  return join(findHooksDir(repoPath), SCHEDULES_DIR_NAME);
}

export function findOutputsDir(repoPath: string): string {
  return join(findHooksDir(repoPath), OUTPUTS_DIR_NAME);
}

/** A hook's name is a file's name: it cannot climb out of its folder or hide. */
export function ensurePlainFileName(name: string): void {
  if (!name || name.startsWith(".") || /[/\\]/.test(name)) throw new UserError(`${JSON.stringify(name)} cannot name a hook file`);
}

export function findColumnHookPath(repoPath: string, column: string): string {
  ensurePlainFileName(column);
  return join(findColumnHooksDir(repoPath), `${column}.md`);
}

export function findSchedulePath(repoPath: string, name: string): string {
  ensurePlainFileName(name);
  return join(findSchedulesDir(repoPath), `${name}.md`);
}

/** The `.md` files of a folder, by the name before `.md`, sorted. A missing folder has none. */
function listMarkdownFiles(dir: string): Array<[string, string]> {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md") && !entry.name.startsWith("."))
    .map((entry): [string, string] => [entry.name.slice(0, -3), join(dir, entry.name)])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

export function hasColumnHooks(repoPath: string): boolean {
  return listMarkdownFiles(findColumnHooksDir(repoPath)).length > 0;
}

export function hasSchedules(repoPath: string): boolean {
  return listMarkdownFiles(findSchedulesDir(repoPath)).length > 0;
}

/** Every hook on the board, and a line for each file that could not be read. */
export function readBoardHooks(repoPath: string): BoardHooks {
  const hooks: BoardHooks = { columns: [], schedules: [], unreadable: [], keptRuns: [] };
  for (const [stem, path] of listMarkdownFiles(findColumnHooksDir(repoPath))) {
    try {
      hooks.columns.push(parseColumnHook(stem, readFileSync(path, "utf8")));
    } catch (error) {
      hooks.unreadable.push(`${stem}.md: ${describeError(error)}`);
    }
  }
  for (const [stem, path] of listMarkdownFiles(findSchedulesDir(repoPath))) {
    try {
      hooks.schedules.push(parseSchedule(stem, readFileSync(path, "utf8")));
    } catch (error) {
      hooks.unreadable.push(`${stem}.md: ${describeError(error)}`);
    }
  }
  hooks.schedules.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  hooks.keptRuns = listKeptRuns(repoPath);
  return hooks;
}

export function writeColumnHookFile(repoPath: string, hook: ColumnHook): void {
  writeHookFile(findColumnHookPath(repoPath, hook.column), renderColumnHookFile(hook));
}

export function writeScheduleFile(repoPath: string, schedule: Schedule): void {
  writeHookFile(findSchedulePath(repoPath, schedule.name), renderScheduleFile(schedule));
}

function writeHookFile(path: string, text: string): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
}

/** Take a hook's file away. One that is not there is already gone. */
export function removeHookFile(path: string): void {
  rmSync(path, { force: true });
}

/** The file a hook's claude makes once it has finished its turn: `outputs/<run>.idle`. */
export function findIdleMarkerPath(repoPath: string, runId: string): string {
  return join(findOutputsDir(repoPath), `${runId}.idle`);
}

/** The same path, in a folder that is there for claude to make the file in. */
export function prepareIdleMarkerPath(repoPath: string, runId: string): string {
  mkdirSync(findOutputsDir(repoPath), { recursive: true });
  return findIdleMarkerPath(repoPath, runId);
}

/** The runs no card records (a hook's shells), as they were kept: `outputs/<run>.json`. */
export function listKeptRuns(repoPath: string): KeptHookRun[] {
  const dir = findOutputsDir(repoPath);
  if (!existsSync(dir)) return [];
  const kept: KeptHookRun[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".json")) continue;
    try {
      const run = JSON.parse(readFileSync(join(dir, name), "utf8")) as KeptHookRun;
      if (typeof run.id === "string" && typeof run.hook_label === "string") kept.push(run);
    } catch {
      // A half-written or hand-broken record is no run.
    }
  }
  return kept;
}

/**
 * Add a line to `hooks.log`: `2026-11-30 16:14 said`. A hook fires with nobody at the window,
 * so this is the only account of what it did or why it did not.
 */
export function writeHookLogLine(repoPath: string, said: string): void {
  try {
    const dir = findHooksDir(repoPath);
    mkdirSync(dir, { recursive: true });
    const now = readLocalNow();
    const hour = Math.floor(now.minuteOfDay / 60);
    const minute = now.minuteOfDay % 60;
    appendFileSync(join(dir, LOG_FILE_NAME), `${now.date} ${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")} ${said}\n`);
  } catch {
    // The log is the account of last resort: nothing is left to tell that it failed.
  }
}

/**
 * Claim an arrival or a schedule's slot by making a file that must not already be there. The
 * one that made it fires; moon and every other lite see it exists, so a hook fires once.
 */
export function claimHookFiring(repoPath: string, name: string): boolean {
  const dir = join(findHooksDir(repoPath), CLAIMS_DIR_NAME);
  try {
    mkdirSync(dir, { recursive: true });
    closeSync(openSync(join(dir, name), "wx"));
    return true;
  } catch {
    return false;
  }
}

export function sweepOldClaims(repoPath: string): void {
  const dir = join(findHooksDir(repoPath), CLAIMS_DIR_NAME);
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    try {
      if (Date.now() - statSync(path).mtimeMs >= CLAIMS_KEPT_MS) rmSync(path, { force: true });
    } catch {
      // Swept by another process between the listing and here.
    }
  }
}

function findWatcherPath(repoPath: string): string {
  return join(findHooksDir(repoPath), WATCHER_FILE_NAME);
}

/** Name this process the board's watcher: the one whose window was last focused fires. */
export function nameThisProcessTheWatcher(repoPath: string): void {
  const pid = String(process.pid);
  const path = findWatcherPath(repoPath);
  try {
    if (existsSync(path) && readFileSync(path, "utf8").trim() === pid) return;
    mkdirSync(findHooksDir(repoPath), { recursive: true });
    writeFileSync(path, pid);
  } catch (error) {
    writeHookLogLine(repoPath, `could not name this moon the watcher: ${describeError(error)}`);
  }
}

/** Whether the board's watcher is another process that is still running: moon or another lite. */
export function isAnotherProcessWatching(repoPath: string): boolean {
  const path = findWatcherPath(repoPath);
  if (!existsSync(path)) return false;
  const pid = Number(readFileSync(path, "utf8").trim());
  return Number.isInteger(pid) && pid > 0 && pid !== process.pid && isProcessAlive(pid);
}

export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

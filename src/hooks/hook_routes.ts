// The hooks as the board reads and writes them, over /api/hooks: moon's hooks/editing.rs,
// running_now.rs and the trace half of outputs.rs.

import { existsSync } from "node:fs";
import { join, relative } from "node:path";
import {
  HOOK_STARTS,
  SCHEDULE_EVERY,
  WEEKDAYS,
  type ColumnHook,
  type HookRunStarted,
  type HookStart,
  type RemoveHookRequest,
  type RunHookNowRequest,
  type SaveHookRequest,
  type Schedule,
  type ScheduleEvery,
  type TimeOfDay,
  type Weekday,
} from "../board_types.js";
import { readBoardConfig, UserError } from "../store/board_file.js";
import { BOARD_TASK_ID, listCardTasks, sortColumnTasks } from "../store/task_folders.js";
import { readTaskMetadata } from "../store/task_metadata.js";
import type { ApiHandler, JsonBody } from "../server/review_routes.js";
import { findDueSlot, nameScheduleClaim, readLocalNow } from "./hook_clock.js";
import type { HookRunner } from "./hook_runner.js";
import {
  claimHookFiring,
  ensurePlainFileName,
  findColumnHookPath,
  findOutputsDir,
  findSchedulePath,
  removeHookFile,
  writeColumnHookFile,
  writeHookLogLine,
  writeScheduleFile,
} from "./hook_store.js";
import { isHarnessName, makeScheduleName } from "./hook_words.js";
import { canLimitDays, canLimitHours, normalizeDays } from "./schedule_limits.js";

export function buildHookRoutes(repoPath: string, runner: HookRunner): Array<[string, RegExp, ApiHandler]> {
  return [
    ["PUT", /^\/api\/hooks$/, (_, body) => saveHook(repoPath, readSaveRequest(body))],
    ["DELETE", /^\/api\/hooks$/, (_, body) => removeHook(repoPath, readRemoveRequest(body))],
    ["POST", /^\/api\/hooks\/run-now$/, (_, body) => runHookNow(repoPath, runner, readRunNowRequest(body))],
    ["POST", /^\/api\/hooks\/focus$/, (_, body) => runner.noteWindowFocus(body.focused === true)],
    ["GET", /^\/api\/hooks\/runs\/([^/]+)\/([^/]+)\/trace$/, ([, runId]) => readTraceOfHookRun(repoPath, runner, runId!)],
  ];
}

/** Write a hook in place of the one it replaces. A new schedule past its time today waits for tomorrow. */
export function saveHook(repoPath: string, request: SaveHookRequest): void {
  if (request.kind === "column") {
    if (!readBoardConfig(repoPath).columns.some((column) => column.id === request.hook.column)) {
      throw new UserError(`${request.hook.column} is not a column of this board`);
    }
    writeColumnHookFile(repoPath, request.hook);
    return;
  }
  const schedule = { ...request.schedule, name: makeScheduleName(request.schedule.name) };
  if (!schedule.name) throw new UserError("a schedule needs a title");
  const replacesAnother = request.renamedFrom !== schedule.name;
  if (replacesAnother && existsSync(findSchedulePath(repoPath, schedule.name))) {
    throw new UserError(`there is already a schedule called ${schedule.name}`);
  }
  writeScheduleFile(repoPath, schedule);
  if (request.renamedFrom && request.renamedFrom !== schedule.name) removeHookFile(findSchedulePath(repoPath, request.renamedFrom));
  if (request.renamedFrom === null) claimSlotIfAlreadyPast(repoPath, schedule);
}

/** Take the slot a schedule is in now as run, without running it. */
function claimSlotIfAlreadyPast(repoPath: string, schedule: Schedule): void {
  const slot = findDueSlot(schedule, readLocalNow());
  if (slot) claimHookFiring(repoPath, nameScheduleClaim(schedule.name, slot));
}

export function removeHook(repoPath: string, request: RemoveHookRequest): void {
  removeHookFile(request.kind === "column" ? findColumnHookPath(repoPath, request.column) : findSchedulePath(repoPath, request.name));
}

/**
 * `[run now]`: fire a hook once, as typed, saved or not. A column's runs on the card asked
 * for, else its top card; a schedule on the board, with today's date. Nothing is claimed and
 * nothing counts toward the loop cap: a person pressing a button is not a loop.
 */
export function runHookNow(repoPath: string, runner: HookRunner, request: RunHookNowRequest): HookRunStarted {
  const labelOf = runner.makeColumnLabeler();
  if (request.kind === "schedule") {
    if (!request.schedule.name.trim()) throw new UserError("a schedule needs a title");
    const started = runner.startScheduleRun(request.schedule, readLocalNow().date);
    writeHookLogLine(repoPath, `${request.schedule.name}: run now`);
    return { taskId: BOARD_TASK_ID, ...started };
  }
  const columnLabel = labelOf(request.hook.column);
  const taskId = request.task ?? sortColumnTasks(listCardTasks(repoPath), request.hook.column)[0]?.id;
  if (!taskId) throw new UserError(`${columnLabel} has no card to run it on`);
  const metadata = readTaskMetadata(repoPath, taskId);
  if (!metadata) throw new UserError(`no task ${taskId}`);
  const fromLabel = metadata.status ? labelOf(metadata.status) : "";
  const started = runner.startColumnHookRun(request.hook, taskId, fromLabel, columnLabel);
  writeHookLogLine(repoPath, `${columnLabel}: run now on ${taskId}`);
  return { taskId, ...started };
}

/** Where what a hook's run printed is kept, from the repo root, for a file tab. Starts nothing. */
function readTraceOfHookRun(repoPath: string, runner: HookRunner, runId: string): { filePath: string } {
  ensurePlainFileName(runId);
  runner.flushOutputs();
  const path = join(findOutputsDir(repoPath), `${runId}.txt`);
  if (!existsSync(path)) throw new UserError("nothing was kept of what that run printed");
  return { filePath: relative(repoPath, path).split("\\").join("/") };
}

// ---- Reading requests ----

function readObject(body: JsonBody, key: string): JsonBody {
  const value = body[key];
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new UserError(`${key} is required`);
  return value as JsonBody;
}

function readText(body: JsonBody, key: string): string {
  const value = body[key];
  if (typeof value !== "string") throw new UserError(`${key} is required`);
  return value;
}

function readStart(body: JsonBody): { start: HookStart; harness: string | null } {
  const start = readText(body, "start");
  if (!(HOOK_STARTS as readonly string[]).includes(start)) throw new UserError(`start must be one of ${HOOK_STARTS.join(", ")}`);
  const harness = typeof body.harness === "string" && isHarnessName(body.harness) ? body.harness : null;
  return { start: start as HookStart, harness };
}

function readColumnHook(body: JsonBody): ColumnHook {
  const column = readText(body, "column");
  ensurePlainFileName(column);
  return { column, ...readStart(body), prompt: readText(body, "prompt") };
}

function readTimeOfDay(body: JsonBody, key: string): TimeOfDay {
  const time = readObject(body, key);
  const hour = Number(time.hour);
  const minute = Number(time.minute);
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    throw new UserError(`${key} must be a time of day`);
  }
  return { hour, minute };
}

/** The hours and days a schedule keeps to; none for a kind of schedule that takes none. */
function readLimits(body: JsonBody, every: ScheduleEvery): Pick<Schedule, "hours" | "days"> {
  let hours: Schedule["hours"] = null;
  if (body.hours && canLimitHours(every)) {
    const typed = readObject(body, "hours");
    hours = { from: readTimeOfDay(typed, "from"), to: readTimeOfDay(typed, "to") };
  }
  if (!body.days || !canLimitDays(every)) return { hours, days: null };
  const days = body.days;
  if (!Array.isArray(days) || !days.length || !days.every((day) => (WEEKDAYS as readonly unknown[]).includes(day))) {
    throw new UserError(`days must be some of ${WEEKDAYS.join(", ")}`);
  }
  return { hours, days: normalizeDays(days as Weekday[]) };
}

function readSchedule(body: JsonBody): Schedule {
  const every = readText(body, "every");
  if (!(SCHEDULE_EVERY as readonly string[]).includes(every)) throw new UserError(`every must be one of ${SCHEDULE_EVERY.join(", ")}`);
  return {
    name: readText(body, "name"),
    every: every as ScheduleEvery,
    at: readTimeOfDay(body, "at"),
    ...readLimits(body, every as ScheduleEvery),
    ...readStart(body),
    prompt: readText(body, "prompt"),
  };
}

function readSaveRequest(body: JsonBody): SaveHookRequest {
  if (body.kind === "column") return { kind: "column", hook: readColumnHook(readObject(body, "hook")) };
  if (body.kind === "schedule") {
    const renamedFrom = typeof body.renamedFrom === "string" ? body.renamedFrom : null;
    if (renamedFrom !== null) ensurePlainFileName(renamedFrom);
    return { kind: "schedule", schedule: readSchedule(readObject(body, "schedule")), renamedFrom };
  }
  throw new UserError("kind must be column or schedule");
}

function readRemoveRequest(body: JsonBody): RemoveHookRequest {
  if (body.kind === "column") return { kind: "column", column: readText(body, "column") };
  if (body.kind === "schedule") return { kind: "schedule", name: readText(body, "name") };
  throw new UserError("kind must be column or schedule");
}

function readRunNowRequest(body: JsonBody): RunHookNowRequest {
  if (body.kind === "column") {
    return { kind: "column", hook: readColumnHook(readObject(body, "hook")), task: typeof body.task === "string" ? body.task : null };
  }
  if (body.kind === "schedule") return { kind: "schedule", schedule: readSchedule(readObject(body, "schedule")) };
  throw new UserError("kind must be column or schedule");
}

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { AgentRuns } from "../agents/agent_runs.js";
import type { PtyRegistry, PtySession } from "../agents/pty_sessions.js";
import { stripTerminalCodes } from "../agents/pty_sessions.js";
import type { HookStart, Schedule, StartedRun } from "../board_types.js";
import { findTasksRoot } from "../store/board_file.js";
import { BOARD_TASK_ID, createTaskFolder, moveTaskToColumn } from "../store/task_folders.js";
import { readTaskMetadata, updateTaskMetadata } from "../store/task_metadata.js";
import { findDueSlot, readLocalNow } from "./hook_clock.js";
import { HookRunner } from "./hook_runner.js";
import { runHookNow, saveHook } from "./hook_routes.js";
import { claimHookFiring, findHooksDir, readBoardHooks } from "./hook_store.js";
import {
  carryTimeOver,
  describeSchedulePill,
  fillPlaceholders,
  makeScheduleName,
  parseColumnHook,
  parseSchedule,
  renderColumnHookFile,
  renderScheduleFile,
} from "./hook_words.js";

// ---- The words of a hook file ----

test("a column hook's file reads loosely and writes one way", () => {
  const hook = parseColumnHook("qa", "---\n  start :  codex  # the agent\n\n---\nRun the tests on {title}\n");
  assert.deepEqual(hook, { column: "qa", start: "codex", harness: null, prompt: "Run the tests on {title}" });
  assert.equal(renderColumnHookFile(hook), "---\nstart: codex\n---\nRun the tests on {title}\n");
  assert.equal(parseColumnHook("qa", "no fences at all").start, "claude");
  assert.equal(parseColumnHook("qa", "---\nstart: my-harness\n---\nx").harness, "my-harness");
  assert.throws(() => parseColumnHook("qa", "---\nwhen: now\n---\nx"), /`when:` is not something a hook says/);
  assert.throws(() => parseColumnHook("qa", "---\nstart: Not A Word\n---\nx"), /nor the name of a harness/);
});

test("a schedule's file says every, at and start, and refuses a bad time", () => {
  const schedule = parseSchedule("standup", "---\nevery: weekdays\nat: 8:30\nstart: claude\n---\nSay what moved on {date}");
  assert.deepEqual(schedule.at, { hour: 8, minute: 30 });
  assert.equal(renderScheduleFile(schedule), "---\nevery: weekdays\nat: 08:30\nstart: claude\n---\nSay what moved on {date}\n");
  assert.equal(renderScheduleFile({ ...schedule, every: "minute" }), "---\nevery: minute\nstart: claude\n---\nSay what moved on {date}\n");
  assert.equal(parseSchedule("sync", "---\nevery: hour\n---\nx").at.minute, 0);
  assert.throws(() => parseSchedule("x", "---\nevery: day\n---\nx"), /no `at:` time/);
  assert.throws(() => parseSchedule("x", "---\nevery: hour\nat: 8:30\n---\nx"), /not a minute past the hour/);
  assert.throws(() => parseSchedule("x", "---\nevery: fortnight\n---\nx"), /is not `minute`/);
});

test("pills, names and times read as moon's", () => {
  const base: Schedule = { name: "sync", every: "hour", at: { hour: 0, minute: 15 }, start: "claude", harness: null, prompt: "" };
  assert.equal(describeSchedulePill(base), "sync · hourly :15");
  assert.equal(describeSchedulePill({ ...base, every: "weekdays", at: { hour: 23, minute: 0 } }), "sync · weekdays 23:00");
  assert.equal(describeSchedulePill({ ...base, every: "minute" }), "sync · every minute");
  assert.equal(makeScheduleName("  Morning standup!! v2"), "morning-standup-v2");
  assert.equal(carryTimeOver("08:30", "day", "hour"), ":30");
  assert.equal(carryTimeOver(":30", "hour", "day"), "09:30");
  assert.equal(carryTimeOver("garbage", "day", "weekdays"), "09:00");
});

test("placeholders fill in one pass, so notes holding {title} stay as written", () => {
  const filled = fillPlaceholders("{title}: {notes} {unknown}", { "{title}": "Fix it", "{notes}": "see {title}\n\n" });
  assert.equal(filled, "Fix it: see {title} {unknown}");
});

test("a schedule is due once its time has come, in its slot", () => {
  const daily: Schedule = { name: "d", every: "day", at: { hour: 8, minute: 30 }, start: "claude", harness: null, prompt: "" };
  const monday = readLocalNow(new Date(2026, 11, 14, 8, 29));
  assert.equal(findDueSlot(daily, monday), null);
  assert.equal(findDueSlot(daily, readLocalNow(new Date(2026, 11, 14, 17, 0))), "2026-12-14");
  assert.equal(findDueSlot({ ...daily, every: "weekdays" }, readLocalNow(new Date(2026, 11, 13, 9, 0))), null, "a Sunday");
  assert.equal(findDueSlot({ ...daily, every: "hour", at: { hour: 0, minute: 15 } }, readLocalNow(new Date(2026, 11, 14, 9, 20))), "2026-12-14T09");
  assert.equal(findDueSlot({ ...daily, every: "minute" }, readLocalNow(new Date(2026, 11, 14, 9, 5))), "2026-12-14T09:05");
});

test("the screen text of a run loses its escape codes", () => {
  assert.equal(stripTerminalCodes("\x1b[1mbold\x1b[0m\r\n\x1b]0;title\x07done"), "bold\ndone");
});

// ---- The runner, with stub agents ----

interface StubSession {
  isRunning: boolean;
  wasTypedIntoByPerson: boolean;
  lastNotification: string | null;
  stopped: boolean;
  stopProcess(): void;
  readPlainOutput(): string;
}

interface StartedHookRun {
  taskId: string;
  start: HookStart;
  label: string;
  prompt: string;
}

function createStubBoard(options: { failing?: boolean } = {}) {
  const repo = mkdtempSync(join(tmpdir(), "moontasks-lite-hooks-"));
  mkdirSync(findTasksRoot(repo), { recursive: true });
  const started: StartedHookRun[] = [];
  const sessions = new Map<string, StubSession>();
  const runs = {
    startHookRun(taskId: string, start: HookStart, _harness: string | null, label: string, prompt: string): StartedRun {
      if (options.failing) throw new Error("no such agent");
      started.push({ taskId, start, label, prompt });
      const terminalId = `terminal-${started.length}`;
      sessions.set(terminalId, {
        isRunning: true,
        wasTypedIntoByPerson: false,
        lastNotification: null,
        stopped: false,
        stopProcess() { this.stopped = true; this.isRunning = false; },
        readPlainOutput: () => `output of ${terminalId}`,
      });
      return { runId: `run-${started.length}`, terminalId };
    },
  } as unknown as AgentRuns;
  const ptys = { findSession: (id: string) => sessions.get(id) as unknown as PtySession | undefined } as unknown as PtyRegistry;
  const runner = new HookRunner(repo, runs, ptys, { checksNetwork: false });
  const readLog = () => (existsSync(join(findHooksDir(repo), "hooks.log")) ? readFileSync(join(findHooksDir(repo), "hooks.log"), "utf8") : "");
  return { repo, runner, runs, ptys, started, sessions, readLog };
}

function writeColumnHook(repo: string, column: string, text: string): void {
  mkdirSync(join(findHooksDir(repo), "columns"), { recursive: true });
  writeFileSync(join(findHooksDir(repo), "columns", `${column}.md`), text);
}

/** A card moved by somebody other than this page: an agent's `moon tasks move`, say. */
function moveCardAsAnAgent(repo: string, taskId: string, column: string, enteredAt: number): void {
  updateTaskMetadata(repo, taskId, (metadata) => {
    metadata.status = column;
    metadata.entered_column_at_unix = enteredAt;
  });
}

test("a card arriving in a hooked column starts its agent once, with the prompt filled in", async () => {
  const { repo, runner, started, readLog } = createStubBoard();
  writeColumnHook(repo, "in_progress", "---\nstart: claude\n---\nWork on {title} (from {from}, id {id})");
  const id = createTaskFolder(repo, "Fix login", "todo", "top");
  await runner.lookAtBoard();
  assert.equal(started.length, 0, "the first look only takes note");
  moveTaskToColumn(repo, id, "in_progress", 0, true);
  await runner.lookAtBoard();
  await runner.lookAtBoard();
  assert.equal(started.length, 1);
  assert.deepEqual(started[0], { taskId: id, start: "claude", label: "IN PROGRESS", prompt: `Work on Fix login (from TODO, id ${id})` });
  assert.match(readLog(), new RegExp(`^\\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d IN PROGRESS: started on ${id}\\n$`));
  assert.equal(readTaskMetadata(repo, id)!.hook_runs_in_a_row, 1);
});

test("a second process watching the same board does not fire the same arrival twice", async () => {
  const first = createStubBoard();
  writeColumnHook(first.repo, "done", "---\nstart: shell\n---\necho done");
  const id = createTaskFolder(first.repo, "a", "todo", "top");
  const second = new HookRunner(first.repo, first.runs, first.ptys, { checksNetwork: false });
  await first.runner.lookAtBoard();
  await second.lookAtBoard();
  moveCardAsAnAgent(first.repo, id, "done", 2_000_000_000);
  await first.runner.lookAtBoard();
  await second.lookAtBoard();
  assert.equal(first.started.length, 1, "the claim under .fired/ lets one of them fire");
});

test("a board watched by another live process (moon) fires nothing here", async () => {
  const { repo, runner, started } = createStubBoard();
  writeColumnHook(repo, "done", "x");
  const id = createTaskFolder(repo, "a", "todo", "top");
  writeFileSync(join(findHooksDir(repo), ".watcher"), String(process.ppid));
  await runner.lookAtBoard();
  moveCardAsAnAgent(repo, id, "done", 2_000_000_000);
  await runner.lookAtBoard();
  assert.equal(started.length, 0);
  runner.noteWindowFocus(true);
  assert.equal(readFileSync(join(findHooksDir(repo), ".watcher"), "utf8"), String(process.pid), "focusing the page takes over");
});

test("hooks stop on a card after five runs in a row, until a person moves it", async () => {
  const { repo, runner, started, readLog } = createStubBoard();
  writeColumnHook(repo, "done", "x");
  const id = createTaskFolder(repo, "loop", "todo", "top");
  updateTaskMetadata(repo, id, (metadata) => (metadata.hook_runs_in_a_row = 5));
  await runner.lookAtBoard();
  moveCardAsAnAgent(repo, id, "done", 2_000_000_000);
  await runner.lookAtBoard();
  assert.equal(started.length, 0);
  assert.match(readLog(), /DONE: not started on .* - hooks have started 5 runs on it in a row; moving it yourself starts them again/);
  moveTaskToColumn(repo, id, "done", 0, true);
  assert.equal(readTaskMetadata(repo, id)!.hook_runs_in_a_row, undefined);
});

test("a hook that cannot start says so in the log", async () => {
  const { repo, runner, readLog } = createStubBoard({ failing: true });
  writeColumnHook(repo, "done", "x");
  const id = createTaskFolder(repo, "a", "todo", "top");
  await runner.lookAtBoard();
  moveCardAsAnAgent(repo, id, "done", 2_000_000_000);
  await runner.lookAtBoard();
  assert.match(readLog(), new RegExp(`DONE: failed on ${id}: starting DONE's run: no such agent`));
});

test("a due schedule runs once on the board task, and one saved past its time waits", async () => {
  const { repo, runner, started, readLog } = createStubBoard();
  const schedule: Schedule = { name: "Every Minute", every: "minute", at: { hour: 0, minute: 0 }, start: "codex", harness: null, prompt: "Today is {date}" };
  const minuteSaved = readLocalNow().minuteOfDay;
  saveHook(repo, { kind: "schedule", schedule: { ...schedule, name: "sweep" }, renamedFrom: null });
  writeFileSync(join(findHooksDir(repo), "board", "ping.md"), "---\nevery: minute\nstart: codex\n---\nToday is {date}\n");
  await runner.lookAtBoard();
  await runner.lookAtBoard();
  const pings = started.filter((run) => run.label === "ping");
  assert.equal(pings.length, 1, "ping runs once in its minute");
  // sweep was saved inside its slot, which is claimed: it waits for the next minute.
  if (readLocalNow().minuteOfDay === minuteSaved) assert.equal(started.length, 1);
  assert.equal(started[0]!.taskId, BOARD_TASK_ID);
  assert.equal(pings[0]!.prompt, `Today is ${readLocalNow().date}`);
  assert.equal(readTaskMetadata(repo, BOARD_TASK_ID)!.title, "board");
  assert.match(readLog(), /ping: started\n$/);
  assert.throws(() => saveHook(repo, { kind: "schedule", schedule: { ...schedule, name: "Ping" }, renamedFrom: null }), /already a schedule called ping/);
});

test("[run now] runs on the column's top card without counting or claiming", () => {
  const { repo, runner, started, readLog } = createStubBoard();
  const top = createTaskFolder(repo, "top", "todo", "top");
  createTaskFolder(repo, "below", "todo", "bottom");
  const result = runHookNow(repo, runner, { kind: "column", hook: { column: "todo", start: "claude", harness: null, prompt: "{title}" }, task: null });
  assert.equal(result.taskId, top);
  assert.equal(started[0]!.prompt, "top");
  assert.equal(readTaskMetadata(repo, top)!.hook_runs_in_a_row, undefined);
  assert.match(readLog(), new RegExp(`TODO: run now on ${top}`));
  assert.throws(() => runHookNow(repo, runner, { kind: "column", hook: { column: "done", start: "claude", harness: null, prompt: "" }, task: null }), /DONE has no card to run it on/);
});

test("a claude run a hook started closes once it waits to be typed at, unless a person typed in it", async () => {
  const { repo, runner, sessions, readLog } = createStubBoard();
  const a = createTaskFolder(repo, "a", "todo", "top");
  runHookNow(repo, runner, { kind: "column", hook: { column: "todo", start: "claude", harness: null, prompt: "" }, task: a });
  runHookNow(repo, runner, { kind: "column", hook: { column: "todo", start: "claude", harness: null, prompt: "" }, task: a });
  const [untouched, typedInto] = [sessions.get("terminal-1")!, sessions.get("terminal-2")!];
  untouched.lastNotification = typedInto.lastNotification = "claude: Claude is waiting for your input";
  typedInto.wasTypedIntoByPerson = true;
  writeColumnHook(repo, "done", "x");
  await runner.lookAtBoard();
  assert.equal(untouched.stopped, true);
  assert.equal(typedInto.stopped, false);
  assert.match(readLog(), new RegExp(`TODO: done on ${a}, its run is in past sessions`));
  assert.equal(readFileSync(join(findHooksDir(repo), "outputs", "run-1.txt"), "utf8"), "output of terminal-1");
});

test("an unreadable hook file is listed, not fired", () => {
  const { repo } = createStubBoard();
  writeColumnHook(repo, "todo", "---\nstart: ???\n---\n");
  assert.equal(claimHookFiring(repo, "x"), true);
  assert.equal(claimHookFiring(repo, "x"), false);
  assert.deepEqual(readBoardHooks(repo).unreadable, ['todo.md: start: "???" is not one of claude, codex, opencode, pi, minerve, shell, nor the name of a harness']);
});

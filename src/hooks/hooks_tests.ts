import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { AgentRuns, buildClaudeHookRunSettings } from "../agents/agent_runs.js";
import type { PtyLaunch, PtyRegistry, PtySession } from "../agents/pty_sessions.js";
import { stripTerminalCodes } from "../agents/pty_sessions.js";
import type { HookStart, Schedule, StartedRun, TaskResource } from "../board_types.js";
import { findTasksRoot } from "../store/board_file.js";
import { BOARD_TASK_ID, createTaskFolder, moveTaskToColumn } from "../store/task_folders.js";
import { readTaskMetadata, updateTaskMetadata } from "../store/task_metadata.js";
import { findDueSlot, readLocalNow } from "./hook_clock.js";
import { RUNS_KEPT_PER_HOOK } from "./hook_run_limit.js";
import { HookRunner } from "./hook_runner.js";
import { runHookNow, saveHook } from "./hook_routes.js";
import { claimHookFiring, findHooksDir, prepareIdleMarkerPath, readBoardHooks } from "./hook_store.js";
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
import { doesHourlyEverRun, parseTypedHours } from "./schedule_limits.js";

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
  const base: Schedule = { name: "sync", every: "hour", at: { hour: 0, minute: 15 }, hours: null, days: null, start: "claude", harness: null, prompt: "" };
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
  const daily: Schedule = { name: "d", every: "day", at: { hour: 8, minute: 30 }, hours: null, days: null, start: "claude", harness: null, prompt: "" };
  const monday = readLocalNow(new Date(2026, 11, 14, 8, 29));
  assert.equal(findDueSlot(daily, monday), null);
  assert.equal(findDueSlot(daily, readLocalNow(new Date(2026, 11, 14, 17, 0))), "2026-12-14");
  assert.equal(findDueSlot({ ...daily, every: "weekdays" }, readLocalNow(new Date(2026, 11, 13, 9, 0))), null, "a Sunday");
  assert.equal(findDueSlot({ ...daily, every: "hour", at: { hour: 0, minute: 15 } }, readLocalNow(new Date(2026, 11, 14, 9, 20))), "2026-12-14T09");
  assert.equal(findDueSlot({ ...daily, every: "minute" }, readLocalNow(new Date(2026, 11, 14, 9, 5))), "2026-12-14T09:05");
});

test("a schedule's file keeps its hours and days, and refuses ones it cannot read", () => {
  const parse = (keys: string) => parseSchedule("sync", `---\n${keys}\n---\nx`);
  const schedule = parse("every: hour\nat: :15\nhours: 9-17:30\ndays: Mon-Fri");
  assert.deepEqual(schedule.hours, { from: { hour: 9, minute: 0 }, to: { hour: 17, minute: 30 } });
  assert.deepEqual(schedule.days, ["mon", "tue", "wed", "thu", "fri"]);
  assert.equal(renderScheduleFile(schedule), "---\nevery: hour\nat: :15\nhours: 09:00-17:30\ndays: mon-fri\nstart: claude\n---\nx\n");
  assert.equal(describeSchedulePill(schedule), "sync · hourly :15 09:00-17:30 weekdays");
  const daily = parse("every: day\nat: 8:30\ndays: wed, sat-mon");
  assert.deepEqual(daily.days, ["mon", "wed", "sat", "sun"]);
  assert.equal(describeSchedulePill(daily), "sync · mon,wed,sat,sun 08:30");
  assert.equal(parse("every: hour\ndays: mon-sun").days, null, "all seven is no limit");
  assert.throws(() => parse("every: hour\nhours: 9"), /is not hours such as/);
  assert.throws(() => parse("every: hour\nhours: 9-25"), /is not hours such as/);
  assert.throws(() => parse("every: hour\ndays: mon-funday"), /is not days such as/);
  assert.throws(() => parse("every: day\nat: 8:30\nhours: 9-17"), /`hours:` goes with/);
  assert.throws(() => parse("every: weekdays\nat: 8:30\ndays: mon"), /does not go with/);
});

test("a schedule is due only within its hours and on its days", () => {
  const hourly = parseSchedule("sync", "---\nevery: hour\nhours: 9-17\ndays: mon-fri\n---\nx");
  // 2026-12-14 is a Monday.
  const findSlotAt = (schedule: Schedule, day: number, hour: number, minute: number) =>
    findDueSlot(schedule, readLocalNow(new Date(2026, 11, day, hour, minute)));
  assert.equal(findSlotAt(hourly, 14, 8, 59), null);
  assert.equal(findSlotAt(hourly, 14, 9, 0), "2026-12-14T09");
  assert.equal(findSlotAt(hourly, 18, 17, 40), "2026-12-18T17", "the 17:00 run, started late");
  assert.equal(findSlotAt(hourly, 14, 18, 0), null);
  assert.equal(findSlotAt(hourly, 19, 10, 0), null, "a Saturday");
  assert.equal(findSlotAt(hourly, 20, 10, 0), null, "a Sunday");
  const atHalfPast = { ...hourly, at: { hour: 0, minute: 30 } };
  assert.equal(findSlotAt(atHalfPast, 14, 16, 30), "2026-12-14T16");
  assert.equal(findSlotAt(atHalfPast, 14, 17, 30), null, "17:30 is past 17:00");
  const nightly = parseSchedule("night", "---\nevery: minute\nhours: 22-6\n---\nx");
  assert.equal(findSlotAt(nightly, 14, 23, 5), "2026-12-14T23:05");
  assert.equal(findSlotAt(nightly, 14, 6, 0), "2026-12-14T06:00");
  assert.equal(findSlotAt(nightly, 14, 6, 1), null);
  const mondays = parseSchedule("m", "---\nevery: day\nat: 8:30\ndays: mon\n---\nx");
  assert.equal(findSlotAt(mondays, 14, 9, 0), "2026-12-14");
  assert.equal(findSlotAt(mondays, 15, 9, 0), null);
});

test("the hours typed in the editor: a blank end is the day's own", () => {
  assert.equal(parseTypedHours("", " "), null);
  assert.deepEqual(parseTypedHours("9", ""), { from: { hour: 9, minute: 0 }, to: { hour: 23, minute: 59 } });
  assert.deepEqual(parseTypedHours("9", "5pm"), { error: '"5pm" is not a time such as 17:00' });
  assert.equal(doesHourlyEverRun({ from: { hour: 17, minute: 0 }, to: { hour: 17, minute: 15 } }, 30), false);
});

test("the screen text of a run loses its escape codes", () => {
  assert.equal(stripTerminalCodes("\x1b[1mbold\x1b[0m\r\n\x1b]0;title\x07done"), "bold\ndone");
});

// ---- The runner, with stub agents ----

interface StubSession {
  isRunning: boolean;
  wasTypedIntoByPerson: boolean;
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
  const schedule: Schedule = { name: "Every Minute", every: "minute", at: { hour: 0, minute: 0 }, hours: null, days: null, start: "codex", harness: null, prompt: "Today is {date}" };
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
  typedInto.wasTypedIntoByPerson = true;
  writeColumnHook(repo, "done", "x");
  await runner.lookAtBoard();
  assert.equal(untouched.stopped, false, "a run still at work stays open");
  for (const runId of ["run-1", "run-2"]) writeFileSync(prepareIdleMarkerPath(repo, runId), "");
  await runner.lookAtBoard();
  assert.equal(untouched.stopped, true);
  assert.equal(typedInto.stopped, false);
  assert.match(readLog(), new RegExp(`TODO: done on ${a}, its run is in past sessions`));
  assert.equal(readFileSync(join(findHooksDir(repo), "outputs", "run-1.txt"), "utf8"), "output of terminal-1");
});

test("a hook's claude is told to make its idle marker, whatever its path holds", () => {
  const folder = mkdtempSync(join(tmpdir(), "moontasks-lite-it's idle-"));
  const marker = prepareIdleMarkerPath(folder, "run-1");
  const [idle] = JSON.parse(buildClaudeHookRunSettings(marker)).hooks.Notification;
  assert.equal(idle.matcher, "idle_prompt");
  execFileSync("/bin/sh", ["-c", idle.hooks[0].command]);
  assert.ok(existsSync(marker));
});

test("an unreadable hook file is listed, not fired", () => {
  const { repo } = createStubBoard();
  writeColumnHook(repo, "todo", "---\nstart: ???\n---\n");
  assert.equal(claimHookFiring(repo, "x"), true);
  assert.equal(claimHookFiring(repo, "x"), false);
  assert.deepEqual(readBoardHooks(repo).unreadable, ['todo.md: start: "???" is not one of claude, codex, opencode, pi, minerve, shell, nor the name of a harness']);
});

test("a prompt that starts with a dash reaches the agent as its message, not as an option", () => {
  const repo = mkdtempSync(join(tmpdir(), "moontasks-lite-hooks-"));
  mkdirSync(findTasksRoot(repo), { recursive: true });
  const id = createTaskFolder(repo, "a", "todo", "top");
  const launches: PtyLaunch[] = [];
  const ptys = {
    startSession(launch: PtyLaunch) { launches.push(launch); return { id: `terminal-${launches.length}` }; },
    redrawBoardWhenQuiet() {},
  } as unknown as PtyRegistry;
  const runs = new AgentRuns(repo, ptys);
  const prompt = "- only if my laptop is plugged\n- check slack";
  runs.startHookRun(id, "claude", null, "TODO", prompt);
  runs.startHookRun(id, "codex", null, "TODO", prompt);
  runs.startRunOnTask(id, "claude", prompt);
  runs.startRepoAgent("claude", prompt, repo);
  assert.equal(launches.length, 4);
  for (const launch of launches) assert.deepEqual(launch.args.slice(-2), ["--", prompt]);
  runs.startHookRun(id, "claude", null, "TODO", " ");
  assert.ok(!launches[4]!.args.includes("--"), "no prompt, nothing to mark");
});

test("resuming a run notes when, so its hook counts it as used", async () => {
  const { repo } = createStubBoard();
  const id = createTaskFolder(repo, "a", "todo", "top");
  updateTaskMetadata(repo, id, (metadata) => {
    metadata.resources = [{ id: "run", kind: "agent", agent: "claude", name: "claude - 1", started_at_unix: 1, started_by_hook: "TODO" }];
  });
  const ptys = { startSession: () => ({ id: "terminal-new" }), redrawBoardWhenQuiet() {}, isSessionRunning: () => false } as unknown as PtyRegistry;
  await new AgentRuns(repo, ptys).resumeRunOfTask(id, "run");
  const run = readTaskMetadata(repo, id)!.resources![0]!;
  assert.equal(run.started_at_unix, 1);
  assert.ok(run.last_resumed_at_unix! > 1);
});

test("a hook keeps its most recently used runs, on any card, and forgets the rest with their outputs", () => {
  const repo = mkdtempSync(join(tmpdir(), "moontasks-lite-hooks-"));
  mkdirSync(findTasksRoot(repo), { recursive: true });
  const a = createTaskFolder(repo, "a", "todo", "top");
  const b = createTaskFolder(repo, "b", "done", "top");
  const outputs = join(findHooksDir(repo), "outputs");
  mkdirSync(outputs, { recursive: true });
  const makeRun = (id: string, startedAt: number, more: Partial<TaskResource> = {}): TaskResource => {
    writeFileSync(join(outputs, `${id}.txt`), id);
    return { id, kind: "agent", agent: "claude", name: `claude - ${startedAt}`, started_at_unix: startedAt, started_by_hook: "TODO", ...more };
  };
  updateTaskMetadata(repo, a, (metadata) => {
    metadata.resources = [
      makeRun("resumed", 1, { last_resumed_at_unix: 1000 }),
      makeRun("going", 2, { terminal_id: "terminal-going" }),
      makeRun("other-hook", 3, { started_by_hook: "DONE" }),
      makeRun("by-hand", 4, { started_by_hook: undefined }),
      ...Array.from({ length: 20 }, (_, index) => makeRun(`a-${index}`, 10 + index)),
    ];
  });
  updateTaskMetadata(repo, b, (metadata) => {
    metadata.resources = Array.from({ length: 20 }, (_, index) => makeRun(`b-${index}`, 40 + index));
  });
  writeFileSync(join(outputs, "shell.json"), JSON.stringify({ id: "shell", task_id: a, task_title: "a", name: "shell", hook_label: "TODO", started_at_unix: 5 }));
  const running = new Set(["terminal-going"]);
  const ptys = {
    startSession() { running.add("terminal-new"); return { id: "terminal-new" }; },
    redrawBoardWhenQuiet() {},
    isSessionRunning: (id: string) => running.has(id),
  } as unknown as PtyRegistry;
  const runner = new HookRunner(repo, new AgentRuns(repo, ptys), ptys, { checksNetwork: false });
  const { runId } = runHookNow(repo, runner, { kind: "column", hook: { column: "todo", start: "claude", harness: null, prompt: "" }, task: a });

  const runsOnA = readTaskMetadata(repo, a)!.resources!;
  const kept = [...runsOnA, ...readTaskMetadata(repo, b)!.resources!].filter((run) => run.started_by_hook === "TODO").map((run) => run.id);
  // The new run, the one going, the one resumed lately, all 20 of b's, and the newest 9 of a's.
  assert.equal(kept.length, RUNS_KEPT_PER_HOOK);
  assert.deepEqual(kept.filter((id) => !id.startsWith("b-")), ["resumed", "going", ...Array.from({ length: 9 }, (_, index) => `a-${11 + index}`), runId]);
  assert.ok(runsOnA.some((run) => run.id === "other-hook") && runsOnA.some((run) => run.id === "by-hand"), "only this hook's runs go");
  assert.equal(existsSync(join(outputs, "a-10.txt")), false);
  assert.equal(existsSync(join(outputs, "shell.json")), false);
  assert.equal(existsSync(join(outputs, "a-11.txt")), true);
  assert.equal(runsOnA.at(-1)!.name, "claude - 30", "numbered past the runs that are left");
});

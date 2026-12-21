// The demo's board, in memory: columns, believable tasks, their runs, files and a review. The
// fake routes change it; a reload starts it over.

import { type AgentKind, type BoardColumn, type BoardView, type ColumnEnd, type ReviewView, type RunView, type StartableAgent, type TaskCardView, type TaskFileView } from "../../../src/board_types.js";
import { createDefaultLane, DEFAULT_LANE_ID } from "../../../src/lanes.js";
import { DECOY_REPO_NAME, DECOY_REPO_PATH } from "./decoy_repo.js";
import { describeQuickTaskScript, describeTimezoneFixScript, startFakeAgent, type ScriptBeat } from "./fake_agent.js";
import { startFakeShell } from "./fake_shell.js";
import { createFakeTerminal, findFakeTerminal } from "./fake_terminals.js";

interface DecoyRun {
  id: string;
  agent: AgentKind;
  name: string;
  terminalId: string;
  startedAtUnix: number;
}

export interface DecoyTask {
  id: string;
  title: string;
  column: string;
  tags: string[];
  notes: string;
  enteredColumnAtUnix: number;
  runs: DecoyRun[];
  files: TaskFileView[];
  reviews: ReviewView[];
}

const nowUnix = () => Math.floor(Date.now() / 1000);
const HOUR = 3600;

const columns: BoardColumn[] = [
  { id: "todo", label: "TODO" },
  { id: "in_progress", label: "IN PROGRESS" },
  { id: "done", label: "DONE", arrivals: "top" },
];

function describeRepoFile(path: string, source: TaskFileView["source"] = "linked"): TaskFileView {
  return { key: `repo:${path}`, name: path.split("/").pop() ?? path, source, absolutePath: `${DECOY_REPO_PATH}/${path}` };
}

function makeTask(id: string, title: string, column: string, extra: Partial<DecoyTask> = {}): DecoyTask {
  return { id, title, column, tags: [], notes: "", enteredColumnAtUnix: nowUnix() - 2 * HOUR, runs: [], files: [], reviews: [], ...extra };
}

/** Cards in their column's order: the array's order is the board's. */
const tasks: DecoyTask[] = [
  makeTask("dark-mode-forecast", "Dark mode on the forecast page", "todo", {
    tags: ["ui"],
    notes: "Follow the system setting. Keep the chart's colours readable on dark.",
  }),
  makeTask("rate-limit-forecast", "Rate-limit /forecast per IP", "todo", {
    tags: ["server"],
    notes: "60 requests a minute is plenty. Answer 429 with Retry-After.",
    files: [describeRepoFile("src/server/forecast_route.js")],
  }),
  makeTask("onboarding-docs", "Write the onboarding section of the README", "todo", { tags: ["docs"] }),
  makeTask("fix-hourly-timezone", "Fix the hourly chart showing UTC times", "in_progress", {
    tags: ["bug", "ui"],
    notes: "Reported from Tokyo: the 09:00 point says 00:00.\n\n- [x] find where labels are made\n- [x] use the city's zone\n- [ ] check DST days",
    files: [describeRepoFile("src/web/hourly_chart.js"), describeRepoFile("docs/ideas.md", "attached")],
    reviews: [{ fileName: "lunar-weather-fix-hourly-timezone.md", status: "requested", subject: "fix(chart): render hourly points in the city's timezone" }],
  }),
  makeTask("feels-like-line", "A \"feels like\" line under each day", "in_progress", { tags: ["ui"] }),
  makeTask("city-autocomplete", "City search autocomplete", "done", { tags: ["ui"], enteredColumnAtUnix: nowUnix() - 26 * HOUR }),
  makeTask("node-22", "Upgrade to Node 22", "done", { tags: ["chore"], enteredColumnAtUnix: nowUnix() - 50 * HOUR }),
];

/** The run already typing when the page opens, and a shell beside it. */
export function seedDecoyRuns(): void {
  startDecoyRun("fix-hourly-timezone", "claude", describeTimezoneFixScript());
  startDecoyRun("feels-like-line", "codex", describeQuickTaskScript("codex", "Add a \"feels like\" line under each day"));
}

let runCount = 0;

function startDecoyRun(taskId: string, agent: StartableAgent, script: ScriptBeat[] | null): { runId: string; terminalId: string } {
  const task = findDecoyTask(taskId);
  const terminal = createFakeTerminal();
  if (agent === "shell" || !script) startFakeShell(terminal);
  else startFakeAgent(terminal, script);
  runCount += 1;
  const run: DecoyRun = { id: `run-${runCount}`, agent: agent === "shell" ? "none" : agent, name: agent, terminalId: terminal.id, startedAtUnix: nowUnix() };
  task.runs.push(run);
  return { runId: run.id, terminalId: terminal.id };
}

/** A run on a card: an agent plays its script made of `prompt`, a shell waits at its prompt. */
export function startRunOnDecoyTask(taskId: string, agent: StartableAgent, prompt: string | undefined): { runId: string; terminalId: string } {
  const task = findDecoyTask(taskId);
  const script = agent === "shell" ? null : describeQuickTaskScript(agent, prompt?.trim() || task.title);
  return startDecoyRun(taskId, agent, script);
}

export function findDecoyTask(taskId: string): DecoyTask {
  const task = tasks.find((candidate) => candidate.id === taskId);
  if (!task) throw new DemoError(`no task ${taskId}`);
  return task;
}

/** A refusal the page shows, as the real server's 400s. */
export class DemoError extends Error {}

export function createDecoyTask(title: string, column: string, end: ColumnEnd): string {
  const base = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "task";
  let id = base;
  for (let n = 2; tasks.some((task) => task.id === id); n += 1) id = `${base}-${n}`;
  const task = makeTask(id, title, column, { enteredColumnAtUnix: nowUnix() });
  const inColumn = tasks.filter((candidate) => candidate.column === column);
  const anchor = end === "top" ? inColumn[0] : inColumn[inColumn.length - 1];
  const at = anchor ? tasks.indexOf(anchor) + (end === "top" ? 0 : 1) : tasks.length;
  tasks.splice(at, 0, task);
  return id;
}

export function moveDecoyTask(taskId: string, column: string, index: number): void {
  moveDecoyTasks([taskId], column, index);
}

/**
 * Put several cards down as one run at `index` of a column, in board order, as the real
 * server's moveTasksToColumn does: `index` counts the column without the moved cards.
 */
export function moveDecoyTasks(taskIds: string[], columnId: string, index: number): void {
  const column = columns.find((candidate) => candidate.id === columnId);
  if (!column) throw new DemoError(`the board has no ${columnId} column`);
  const columnOrder = columns.map((candidate) => candidate.id);
  const moving = taskIds.map(findDecoyTask)
    .sort((a, b) => columnOrder.indexOf(a.column) - columnOrder.indexOf(b.column) || tasks.indexOf(a) - tasks.indexOf(b));
  const others = tasks.filter((task) => task.column === columnId && !moving.includes(task));
  const arrives = moving.some((task) => task.column !== columnId);
  let at = Math.max(0, Math.min(index, others.length));
  if (arrives && column.arrivals === "top") at = 0;
  if (arrives && column.arrivals === "bottom") at = others.length;
  for (const task of moving) {
    tasks.splice(tasks.indexOf(task), 1);
    if (task.column !== columnId) task.enteredColumnAtUnix = nowUnix();
    task.column = columnId;
  }
  const before = others[at];
  const after = others[at - 1];
  const insertAt = before ? tasks.indexOf(before) : after ? tasks.indexOf(after) + 1 : tasks.length;
  tasks.splice(insertAt, 0, ...moving);
}

export function deleteDecoyTask(taskId: string): void {
  tasks.splice(tasks.indexOf(findDecoyTask(taskId)), 1);
}

export function listDecoyColumns(): BoardColumn[] {
  return columns;
}

export function addDecoyColumn(label: string, at: number | undefined): BoardColumn {
  const column: BoardColumn = { id: label.toLowerCase().replace(/[^a-z0-9]+/g, "_") || `column_${columns.length}`, label };
  columns.splice(at ?? columns.length, 0, column);
  return column;
}

export function reorderDecoyColumns(ids: string[]): void {
  const ordered = ids.map((id) => columns.find((column) => column.id === id)).filter((column): column is BoardColumn => !!column);
  columns.splice(0, columns.length, ...ordered);
}

export function removeDecoyColumn(columnId: string): void {
  if (tasks.some((task) => task.column === columnId)) throw new DemoError("move this column's cards out first");
  const index = columns.findIndex((column) => column.id === columnId);
  if (index >= 0) columns.splice(index, 1);
}

function describeRun(run: DecoyRun): RunView {
  const terminal = findFakeTerminal(run.terminalId);
  const running = !!terminal && terminal.exitCode === null;
  const quietForSecs = running && run.agent !== "none" ? Math.floor((Date.now() - terminal.lastOutputAtMs) / 1000) : null;
  return {
    id: run.id,
    kind: run.agent === "none" ? "shell" : "agent",
    agent: run.agent,
    name: run.name,
    state: running ? "running_here" : "ended",
    terminalId: running ? run.terminalId : null,
    startedAtUnix: run.startedAtUnix,
    canResume: false,
    quietForSecs,
    startedByHook: null,
  };
}

/** The board as /api/board answers it. */
export function describeDecoyBoard(): BoardView {
  const cards: TaskCardView[] = tasks.map((task, index) => ({
    id: task.id,
    title: task.title,
    column: task.column,
    lane: DEFAULT_LANE_ID,
    position: index,
    tags: task.tags,
    notesPreview: task.notes.trim().slice(0, 240),
    enteredColumnAtUnix: task.enteredColumnAtUnix,
    runs: task.runs.map(describeRun),
    files: task.files,
    reviews: task.column === "done" ? [] : task.reviews,
    trackerUrl: "",
    hooksStopped: false,
  }));
  return {
    repoName: DECOY_REPO_NAME,
    repoPath: DECOY_REPO_PATH,
    repoWebUrl: null,
    columns,
    lanes: [createDefaultLane()],
    tasks: cards,
    boardTask: null,
    hooks: { columns: [], schedules: [], unreadable: [], keptRuns: [] },
  };
}

export function renameDecoyRun(taskId: string, runId: string, name: string): void {
  const run = findDecoyTask(taskId).runs.find((candidate) => candidate.id === runId);
  if (run) run.name = name;
}

export function linkDecoyFile(taskId: string, path: string): void {
  const task = findDecoyTask(taskId);
  if (!task.files.some((file) => file.key === `repo:${path}`)) task.files.push(describeRepoFile(path));
}

export function unlinkDecoyFile(taskId: string, key: string): void {
  const task = findDecoyTask(taskId);
  task.files = task.files.filter((file) => file.key !== key);
}

/** The names of the agents running now, for the review page's "send to" list. */
export function listRunningDecoyAgents(): Array<{ terminalId: string; name: string }> {
  return tasks.flatMap((task) => task.runs
    .filter((run) => run.agent !== "none" && findFakeTerminal(run.terminalId)?.exitCode === null)
    .map((run) => ({ terminalId: run.terminalId, name: `${run.name} - ${task.title}` })));
}

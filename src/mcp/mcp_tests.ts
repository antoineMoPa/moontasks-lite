import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { AgentRuns, buildAgentResumeArgs, buildAgentStartArgs } from "../agents/agent_runs.js";
import type { PtyLaunch, PtyRegistry } from "../agents/pty_sessions.js";
import { addColumnToBoard } from "../store/board_file.js";
import { BOARD_TASK_ID, createTaskFolder, ensureBoardTask, readTaskNotes, writeTaskNotes } from "../store/task_folders.js";
import { addResourceToTask, findTaskDir, readTaskMetadata } from "../store/task_metadata.js";
import { listenOnOwnSocket, type InstanceAsk } from "../wire/instance_socket.js";
import { describeCodexMcpOverride, describeLiteMcpServer, type LiteMcpServer } from "../mcp/mcp_launch.js";
import { CliAgentDirectory } from "./mcp_agent_tools.js";
import { findOwnTaskId, McpBoard } from "./mcp_board.js";
import { answerMcpMessage, PROTOCOL_VERSIONS } from "./mcp_protocol.js";
import { openMcpBoard, serveMcpMessages } from "./mcp_server.js";

const UUID = "6f9c1e2a-0b1c-4d2e-8f3a-9b8c7d6e5f4a";

function createEmptyRepo(): string {
  return mkdtempSync(join(tmpdir(), "mtl-mcp-"));
}

function openBoard(repo: string, ownTaskId: string | null = null): McpBoard {
  return new McpBoard(repo, ownTaskId, new CliAgentDirectory(repo));
}

let nextId = 1;

/** Ask the server something, and its parsed answer. */
async function askServer(board: McpBoard, method: string, params?: unknown): Promise<Record<string, any>> {
  const answer = await answerMcpMessage(board, JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params }));
  assert.ok(answer !== null, `${method} gets an answer`);
  return JSON.parse(answer) as Record<string, any>;
}

/** Call a tool: its text, and whether it refused. */
async function callBoardTool(board: McpBoard, name: string, args: Record<string, unknown> = {}): Promise<{ text: string; refused: boolean }> {
  const answer = await askServer(board, "tools/call", { name, arguments: args });
  assert.equal(answer.error, undefined, JSON.stringify(answer.error));
  return { text: answer.result.content[0].text as string, refused: answer.result.isError as boolean };
}

async function callToolOk(board: McpBoard, name: string, args: Record<string, unknown> = {}): Promise<string> {
  const { text, refused } = await callBoardTool(board, name, args);
  assert.equal(refused, false, text);
  return text;
}

async function callToolRefused(board: McpBoard, name: string, args: Record<string, unknown> = {}): Promise<string> {
  const { text, refused } = await callBoardTool(board, name, args);
  assert.equal(refused, true, `expected ${name} to refuse, it said: ${text}`);
  return text;
}

// ---- protocol ----

test("initialize answers in the version asked for, or the newest one spoken", async () => {
  const board = openBoard(createEmptyRepo());
  const asked = await askServer(board, "initialize", { protocolVersion: "2025-03-26" });
  assert.equal(asked.result.protocolVersion, "2025-03-26");
  assert.deepEqual(Object.keys(asked.result.capabilities).sort(), ["extensions", "resources", "tools"]);
  assert.ok(asked.result.capabilities.extensions["io.modelcontextprotocol/skills"]);
  assert.match(asked.result.instructions, /skill:\/\/moontasks-interaction\/SKILL\.md/);
  const unknown = await askServer(board, "initialize", { protocolVersion: "1999-01-01" });
  assert.equal(unknown.result.protocolVersion, PROTOCOL_VERSIONS[0]);
});

test("notifications and answers get nothing back; broken lines and unknown methods get JSON-RPC errors", async () => {
  const board = openBoard(createEmptyRepo());
  assert.equal(await answerMcpMessage(board, JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })), null);
  assert.equal(await answerMcpMessage(board, JSON.stringify({ jsonrpc: "2.0", id: 4, result: {} })), null);
  const broken = JSON.parse((await answerMcpMessage(board, "{nope"))!);
  assert.equal(broken.error.code, -32700);
  assert.equal(broken.id, null);
  assert.equal((await askServer(board, "sampling/createMessage")).error.code, -32601);
  assert.deepEqual((await askServer(board, "ping")).result, {});
});

test("tools/list names moon's ten tools, each with a closed object schema", async () => {
  const tools = (await askServer(openBoard(createEmptyRepo()), "tools/list")).result.tools as Array<Record<string, any>>;
  assert.deepEqual(tools.map((tool) => tool.name), [
    "tasks_list", "task_read", "task_create", "task_update", "wire_read", "wire_post", "agents_list", "agent_start", "agent_view", "agent_tell",
  ]);
  for (const tool of tools) {
    assert.equal(tool.inputSchema.type, "object");
    assert.equal(tool.inputSchema.additionalProperties, false);
    assert.ok(tool.description.length > 20);
  }
  assert.deepEqual(tools.find((tool) => tool.name === "task_create")!.inputSchema.required, ["title"]);
  assert.deepEqual(tools.find((tool) => tool.name === "agent_start")!.inputSchema.properties.agent.enum.slice(0, 2), ["claude", "codex"]);
});

test("a call naming no tool is a protocol error; a call with what a tool does not take is a refusal", async () => {
  const board = openBoard(createEmptyRepo());
  assert.equal((await askServer(board, "tools/call", { name: "task_delete", arguments: {} })).error.code, -32602);
  assert.equal((await askServer(board, "tools/call", { arguments: {} })).error.code, -32600);
  assert.match(await callToolRefused(board, "tasks_list", { colour: "red" }), /tasks_list was not called with what it takes: unknown field `colour`/);
  assert.match(await callToolRefused(board, "tasks_list", { limit: 0 }), /less than 1/);
  assert.match(await callToolRefused(board, "task_create", {}), /missing field `title`/);
  assert.match(await callToolRefused(board, "task_update", { tags: "bug" }), /`tags` is not a list of strings/);
});

test("the skill is listed, described with its digest, and read as a resource", async () => {
  const board = openBoard(createEmptyRepo());
  const listed = (await askServer(board, "skills/list")).result;
  assert.equal(listed.resultType, "complete");
  const skill = listed.skills[0];
  assert.equal(skill.uri, "skill://moontasks-interaction/SKILL.md");
  assert.equal(skill.frontmatter.name, "moontasks-interaction");
  assert.match(skill.resources[0].digest, /^sha256:[0-9a-f]{64}$/);
  const read = (await askServer(board, "resources/read", { uri: skill.uri })).result;
  assert.match(read.contents[0].text, /# Moontasks interaction/);
  assert.equal(Buffer.byteLength(read.contents[0].text), skill.resources[0].size);
  assert.equal((await askServer(board, "skills/get", { uri: "skill://nope/SKILL.md" })).error.code, -32602);
  assert.equal((await askServer(board, "resources/list")).result.resources[0].mimeType, "text/markdown");
});

test("the server answers each line of its input, in order, on its output", async () => {
  const board = openBoard(createEmptyRepo());
  const input = new PassThrough();
  const output = new PassThrough();
  let written = "";
  output.on("data", (chunk: Buffer) => (written += chunk.toString("utf8")));
  const served = serveMcpMessages(board, input, output);
  input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })}\n`);
  input.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n\n`);
  input.end(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" })}\n`);
  await served;
  const answers = written.trim().split("\n").map((line) => JSON.parse(line) as { id: number });
  assert.deepEqual(answers.map((answer) => answer.id), [1, 2]);
});

// ---- cards ----

test("task_create makes a card where asked, tagged, with notes and a day to appear on", async () => {
  const repo = createEmptyRepo();
  const board = openBoard(repo);
  const made = await callToolOk(board, "task_create", { title: "Fix the races", column: "IN PROGRESS", tags: ["Bug", "bug"], notes: "# why", appears_on: "2099-01-02" });
  assert.match(made, /^made @fix-the-races in IN PROGRESS\nfolder: .*fix-the-races-[0-9a-f-]{36}\n$/);
  const taskId = board.listTaskFolders()[0]!;
  const metadata = readTaskMetadata(repo, taskId)!;
  assert.equal(metadata.status, "in_progress");
  assert.deepEqual(metadata.tags, ["bug"]);
  assert.equal(metadata.appears_on, "2099-01-02");
  assert.equal(readTaskNotes(repo, taskId), "# why");
  assert.match(await callToolRefused(board, "task_create", { title: "x", column: "in_progress" }), /"in_progress" is no column of this board: its columns are TODO, IN PROGRESS, DONE/);
  assert.match(await callToolRefused(board, "task_create", { title: "x", appears_on: "2026-02-30" }), /is no day/);
  assert.match(await callToolRefused(board, "task_create", { title: "  " }), /a task needs a title/);
});

test("tasks_list lists columns by name, counts DONE, filters and cuts long columns", async () => {
  const repo = createEmptyRepo();
  const board = openBoard(repo);
  createTaskFolder(repo, "Write the parser", "todo", "bottom");
  await callToolOk(board, "task_create", { title: "Fix the races", tags: ["bug"] });
  createTaskFolder(repo, "Old work", "done", "top");
  createTaskFolder(repo, "Older work", "done", "top");
  const listed = await callToolOk(board, "tasks_list");
  assert.equal(listed, "TODO\n  @fix-the-races  Fix the races  #bug\n  @write-the-parser  Write the parser\nIN PROGRESS\nDONE  (2 cards, not listed: ask for column \"DONE\")\n");
  assert.match(await callToolOk(board, "tasks_list", { column: "DONE" }), /^DONE\n  @older-work  Older work\n  @old-work  Old work\n$/);
  assert.equal(await callToolOk(board, "tasks_list", { tag: "BUG" }), "TODO\n  @fix-the-races  Fix the races  #bug\nIN PROGRESS\nDONE\n");
  assert.match(await callToolOk(board, "tasks_list", { matching: "PARSER" }), /TODO\n  @write-the-parser  Write the parser\nIN PROGRESS/);
  assert.match(await callToolOk(board, "tasks_list", { column: "TODO", limit: 1 }), /\.\.\. and 1 card more: narrow the list/);
});

test("tasks_list follows a sorted column and tells handles of one title apart", async () => {
  const repo = createEmptyRepo();
  const column = addColumnToBoard(repo, "LATER");
  const configPath = join(repo, ".moontasks", "board.json");
  const config = JSON.parse(readFileSync(configPath, "utf8"));
  config.columns.find((candidate: { id: string }) => candidate.id === column.id).sort = "alphabetical";
  writeFileSync(configPath, JSON.stringify(config));
  createTaskFolder(repo, "Step 2", column.id, "bottom");
  createTaskFolder(repo, "Step 1", column.id, "bottom");
  const listed = await callToolOk(openBoard(repo), "tasks_list", { column: "LATER" });
  assert.match(listed, /^LATER\n  @step-1  Step 1\n  @step-2  Step 2\n$/);
  createTaskFolder(repo, "Step 1", column.id, "bottom");
  assert.match(await callToolOk(openBoard(repo), "tasks_list", { column: "LATER" }), /@step-1-[0-9a-f]{3}  Step 1\n  @step-1-[0-9a-f]{3}  Step 1/);
});

test("task_read reads a task whole, by handle or as the shell's own task", async () => {
  const repo = createEmptyRepo();
  const taskId = createTaskFolder(repo, "Fix the races", "todo", "top");
  const taskDir = findTaskDir(repo, taskId);
  writeFileSync(join(taskDir, "file_attachments.txt"), "report.pdf\n");
  writeFileSync(join(taskDir, "report.pdf"), "pdf");
  writeFileSync(join(taskDir, "log.txt"), "log");
  writeFileSync(join(taskDir, "notes.md"), "the plan\n");
  mkdirSync(join(repo, ".moontasks", "reviews", "requested"), { recursive: true });
  writeFileSync(join(repo, ".moontasks", "reviews", "requested", "repo-fix.md"), `---\ntask: ${taskId}\nrepo: .\n---\nfix: races\n`);
  const read = await callToolOk(openBoard(repo, taskId), "task_read");
  assert.equal(
    read,
    `@fix-the-races  Fix the races\ncolumn: TODO\nfolder: ${taskDir}\nattachments: report.pdf\nfiles: log.txt\nreviews: requested/repo-fix\n\nnotes:\nthe plan\n`,
  );
  assert.equal(await callToolOk(openBoard(repo), "task_read", { task: "@fix-the-races" }), read);
  assert.match(await callToolRefused(openBoard(repo), "task_read"), /^which task\? This server was not started from a task's shell/);
  assert.match(await callToolRefused(openBoard(repo), "task_read", { task: "fix" }), /@fix is no task of this board, .*: tasks_list prints the handles there are/);
  ensureBoardTask(repo);
  assert.match(await callToolOk(openBoard(repo), "task_read", { task: BOARD_TASK_ID }), /column: none: this is the board's own task\n/);
});

test("task_update does all it is asked in one call, the move last", async () => {
  const repo = createEmptyRepo();
  const taskId = createTaskFolder(repo, "Fix the races", "todo", "top");
  writeFileSync(join(findTaskDir(repo, taskId), "notes.md"), "first");
  const board = openBoard(repo, taskId);
  await callToolOk(board, "task_update", { tags: ["bug", "ui"] });
  const said = await callToolOk(board, "task_update", {
    title: " Fix the data races ",
    add_tags: ["Perf"],
    remove_tags: ["UI"],
    append_notes: "second",
    tracker_url: "https://linear.app/acme/issue/BM-1",
    column: "IN PROGRESS",
  });
  assert.equal(
    said,
    'renamed @fix-the-races to "Fix the data races"\n@fix-the-races is tagged bug, perf\nadded to the notes of @fix-the-races\nlinked @fix-the-races to https://linear.app/acme/issue/BM-1\nmoved @fix-the-races to IN PROGRESS\n',
  );
  const metadata = readTaskMetadata(repo, taskId)!;
  assert.equal(metadata.title, "Fix the data races");
  assert.equal(metadata.status, "in_progress");
  assert.equal(metadata.remote_task_tracker_url, "https://linear.app/acme/issue/BM-1");
  assert.equal(readTaskNotes(repo, taskId), "first\nsecond\n");
  assert.equal(await callToolOk(board, "task_update", { column: "IN PROGRESS" }), "@fix-the-races is already in IN PROGRESS\n");
  assert.equal(await callToolOk(board, "task_update", { tags: [] }), "@fix-the-races has no tags\n");
  assert.equal(await callToolOk(board, "task_update", { tracker_url: "" }), "took the tracker link off @fix-the-races\n");
  assert.match(await callToolRefused(board, "task_update", { tracker_url: "linear.app/x" }), /starts with https:\/\/ or http:\/\//);
  assert.match(await callToolRefused(board, "task_update", { notes: "a", append_notes: "b" }), /ask for one/);
  assert.match(await callToolRefused(board, "task_update", {}), /^nothing to change on @fix-the-races/);
  assert.equal(await callToolOk(board, "task_update", { notes: "replaced" }), "wrote the notes of @fix-the-races\n");
  assert.equal(readTaskNotes(repo, taskId), "replaced");
});

test("findOwnTaskId keeps a task folder of this board only", () => {
  const repo = createEmptyRepo();
  const taskId = createTaskFolder(repo, "Fix the races", "todo", "top");
  assert.equal(findOwnTaskId(repo, { MOONTASKS_TASK_DIR: findTaskDir(repo, taskId) }), taskId);
  assert.equal(findOwnTaskId(repo, { MOONTASKS_TASK_DIR: join(createEmptyRepo(), ".moontasks", taskId) }), null);
  assert.equal(findOwnTaskId(repo, { MOONTASKS_TASK: taskId, MOONTASKS_REPO: repo }), taskId);
  assert.equal(findOwnTaskId(repo, {}), null);
  assert.equal(openMcpBoard(repo, { MOONTASKS_TASK_DIR: findTaskDir(repo, taskId) }).ownTaskId, taskId);
});

// ---- wire ----

test("wire_read says when nothing was posted, then reads the last lines", async () => {
  const repo = createEmptyRepo();
  const board = openBoard(repo);
  assert.match(await callToolOk(board, "wire_read"), /^nothing has been posted to .*messageboard\.txt\n$/);
  mkdirSync(join(repo, ".moontasks"), { recursive: true });
  writeFileSync(join(repo, ".moontasks", "messageboard.txt"), "2026-10-06 09:14 @a: one\n\n2026-10-06 09:15 @b: two\n2026-10-06 09:16 @c: three\n");
  assert.equal(await callToolOk(board, "wire_read", { lines: 2 }), "2026-10-06 09:15 @b: two\n2026-10-06 09:16 @c: three\n");
});

test("wire_post posts from the shell's task, and is refused from nowhere", async () => {
  const repo = createEmptyRepo();
  const taskId = createTaskFolder(repo, "Fix the races", "todo", "top");
  assert.match(await callToolOk(openBoard(repo, taskId), "wire_post", { line: "rewriting src/cli" }), /^posted as @fix-the-races to .*messageboard\.txt\n$/);
  assert.match(readFileSync(join(repo, ".moontasks", "messageboard.txt"), "utf8"), /^\d{4}-\d\d-\d\d \d\d:\d\d @fix-the-races: rewriting src\/cli\n$/);
  assert.match(await callToolRefused(openBoard(repo), "wire_post", { line: "hello" }), /task's shell/);
  assert.match(await callToolRefused(openBoard(repo, taskId), "wire_post", { line: "two\nlines" }), /one line at a time/);
});

// ---- agents, through a fake holder on this process's instance socket ----

test("the agent tools reach the process holding a task's agent over its socket", async (context) => {
  const repo = createEmptyRepo();
  const previousDir = process.env.MOONTASKS_LITE_INSTANCES_DIR;
  process.env.MOONTASKS_LITE_INSTANCES_DIR = mkdtempSync(join(tmpdir(), "mtl-i-"));
  const asked: InstanceAsk[] = [];
  // A lite server takes the start's prompt; a moon window (prompted false) types the title, unsent.
  let takesPrompts = true;
  const listener = listenOnOwnSocket(repo, async (ask) => {
    asked.push(ask);
    if (ask.ask === "shown") return { answer: "shown", text: ask.wanted === "screen" ? "the screen\n" : "last row\n" };
    if (ask.ask === "tell") return { answer: "told" };
    if (ask.ask === "start_agent") return takesPrompts && ask.prompt ? { answer: "started", run: "claude - 1", prompted: true } : { answer: "started", run: "claude - 1" };
    return { answer: "refused", reason: "not here" };
  });
  context.after(() => {
    listener.close();
    if (previousDir === undefined) delete process.env.MOONTASKS_LITE_INSTANCES_DIR;
    else process.env.MOONTASKS_LITE_INSTANCES_DIR = previousDir;
  });
  const taskId = createTaskFolder(repo, "Fix the races", "todo", "top");
  const board = openBoard(repo);
  assert.match(await callToolOk(board, "agents_list"), /^no agent is running on the board in /);
  assert.match(await callToolRefused(board, "agent_view", { task: "fix-the-races" }), /@fix-the-races has no running agent/);

  addResourceToTask(repo, taskId, {
    id: "run-1", kind: "agent", agent: "claude", terminal_id: "terminal-abc", terminal_owner: process.pid, name: "claude - 1", started_at_unix: 0,
  });
  assert.equal(await callToolOk(board, "agents_list"), "@fix-the-races  claude - 1\n");
  assert.equal(await callToolOk(board, "agent_view", { task: "fix-the-races" }), "the screen\n");
  assert.equal(await callToolOk(board, "agent_view", { task: "fix-the-races", lines: 5 }), "last row\n");
  assert.equal(await callToolOk(board, "agent_tell", { task: "fix-the-races", line: "start with the tests" }), "told claude - 1\n");
  const started = "started claude - 1 on @fix-the-races, working on its first message\n";
  assert.equal(await callToolOk(board, "agent_start", { task: "fix-the-races", agent: "claude" }), started);
  assert.match(await callToolRefused(board, "agent_start", { task: "fix-the-races", agent: "gpt" }), /gpt is no agent moontasks-lite starts/);
  assert.match(await callToolRefused(board, "agent_tell", { task: "fix-the-races", line: "a\nb" }), /one line at a time/);
  assert.deepEqual(asked.map((ask) => ask.ask), ["shown", "shown", "tell", "start_agent"]);
  assert.deepEqual(asked[3], { ask: "start_agent", repo_path: repo, task_id: taskId, agent: "claude", prompt: "Fix the races" });

  // The card's notes go with its title; a prompt asked for replaces both.
  writeTaskNotes(repo, taskId, "Start with src/terminal.\n");
  asked.length = 0;
  await callToolOk(board, "agent_start", { task: "fix-the-races", agent: "claude" });
  assert.deepEqual(asked[0], { ask: "start_agent", repo_path: repo, task_id: taskId, agent: "claude", prompt: "Fix the races\n\nStart with src/terminal." });
  asked.length = 0;
  await callToolOk(board, "agent_start", { task: "fix-the-races", agent: "claude", prompt: "only the tests" });
  assert.deepEqual(asked[0], { ask: "start_agent", repo_path: repo, task_id: taskId, agent: "claude", prompt: "only the tests" });

  // A moon window leaves its typed title unsent: the start sends it with a told line.
  takesPrompts = false;
  asked.length = 0;
  assert.equal(await callToolOk(board, "agent_start", { task: "fix-the-races", agent: "claude" }), started);
  assert.deepEqual(asked.slice(1), [{ ask: "tell", terminal_id: "terminal-abc", line: "- start on this task." }]);

  // task_create with `start` makes the card and starts its agent on it.
  takesPrompts = true;
  asked.length = 0;
  const made = await callToolOk(board, "task_create", { title: "Write the docs", notes: "the MCP page", start: "claude" });
  assert.match(made, /^made @write-the-docs in TODO\nfolder: .*\nstarted claude - 1 on @write-the-docs, working on its first message\n$/);
  assert.deepEqual(asked.map((ask) => ask.ask === "start_agent" && ask.prompt), ["Write the docs\n\nthe MCP page"]);
  assert.match(await callToolRefused(board, "task_create", { title: "x", start: "gpt" }), /gpt is no agent moontasks-lite starts/);
});

// ---- launches ----

const SERVER: LiteMcpServer = { command: "/usr/bin/node", args: ["/opt/lite/dist/server/cli.js", "mcp"] };

test("claude is given the board's MCP server before its brief, codex as a leading -c", () => {
  const claudeConfig = JSON.stringify({ mcpServers: { moon: { command: "/usr/bin/node", args: ["/opt/lite/dist/server/cli.js", "mcp"] } } });
  assert.deepEqual(buildAgentStartArgs("claude", "s-1", "brief", SERVER), ["--session-id", "s-1", "--mcp-config", claudeConfig, "--append-system-prompt", "brief"]);
  assert.deepEqual(buildAgentResumeArgs("claude", "s-1", "brief", SERVER), ["--resume", "s-1", "--mcp-config", claudeConfig, "--append-system-prompt", "brief"]);
  assert.deepEqual(buildAgentResumeArgs("claude", null, "brief", SERVER).slice(0, 2), ["--continue", "--mcp-config"]);
  const codexOverride = 'mcp_servers.moon={command="/usr/bin/node",args=["/opt/lite/dist/server/cli.js","mcp"]}';
  assert.equal(describeCodexMcpOverride(SERVER), codexOverride);
  assert.deepEqual(buildAgentStartArgs("codex", null, "b", SERVER), ["-c", codexOverride, "-c", 'developer_instructions="b"']);
  assert.deepEqual(buildAgentResumeArgs("codex", "t-1", "b", SERVER), ["-c", codexOverride, "-c", 'developer_instructions="b"', "resume", "t-1"]);
  const own = describeLiteMcpServer();
  assert.equal(own.command, process.execPath);
  assert.match(own.args[0]!, /server\/cli\.js$/);
  assert.equal(own.args[1], "mcp");
});

/** A PtyRegistry that starts nothing: it keeps each launch to look at. */
function createRecordingPtys(): { ptys: PtyRegistry; launches: PtyLaunch[] } {
  const launches: PtyLaunch[] = [];
  const session = { id: "terminal-fake", typeTextWhenInputReady: () => undefined };
  const ptys = {
    startSession: (launch: PtyLaunch) => (launches.push(launch), session),
    redrawBoardWhenQuiet: () => undefined,
    findSession: () => undefined,
    isSessionRunning: () => false,
  } as unknown as PtyRegistry;
  return { ptys, launches };
}

test("a card's agent gets the card's brief, the board's own task gets moon's board brief, both the MCP server", () => {
  const repo = createEmptyRepo();
  const { ptys, launches } = createRecordingPtys();
  const runs = new AgentRuns(repo, ptys);
  const taskId = createTaskFolder(repo, "Fix the races", "todo", "top");
  runs.startRunOnTask(taskId, "claude");
  ensureBoardTask(repo);
  runs.startRunOnTask(BOARD_TASK_ID, "codex");
  const [card, boardRun] = launches.map((launch) => launch.args);
  assert.ok(card!.includes("--mcp-config"));
  assert.match(card![card!.indexOf("--append-system-prompt") + 1]!, /^You are working on a task from moon's moontasks board\.\n\nTask: Fix the races\n/);
  assert.ok(boardRun!.some((arg) => arg.startsWith("mcp_servers.moon=")));
  const boardBrief = readFileSync(join(findTaskDir(repo, BOARD_TASK_ID), "brief.md"), "utf8");
  assert.match(boardBrief, /^You were started from moon's moontasks board itself, not from one of its cards/);
  assert.match(boardBrief, new RegExp(`Board folder: ${join(repo, ".moontasks").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\n`));
  assert.match(boardBrief, /Your own folder, for whatever you want kept: .*board-task\n/);
  assert.ok(boardRun!.some((arg) => arg.includes("You were started from moon's moontasks board itself")));
  assert.ok(existsSync(join(repo, ".moontasks", "llms", "coordination.md")));
});

test("a task's shell comes up in the repo, or in the task's folder when asked; an agent only in the repo", () => {
  const repo = createEmptyRepo();
  const { ptys, launches } = createRecordingPtys();
  const runs = new AgentRuns(repo, ptys);
  const taskId = createTaskFolder(repo, "Fix the races", "todo", "top");
  runs.startRunOnTask(taskId, "shell");
  runs.startRunOnTask(taskId, "shell", undefined, "task_folder");
  assert.deepEqual(launches.map((launch) => launch.cwd), [repo, findTaskDir(repo, taskId)]);
  assert.deepEqual(readTaskMetadata(repo, taskId)!.resources!.map((run) => run.name), ["shell - 1", "shell - 2"]);
  assert.throws(() => runs.startRunOnTask(taskId, "claude", undefined, "task_folder"), /only a shell/);
  assert.equal(launches.length, 2);
});

test("handles of folders with no uuid are their whole name", async () => {
  const repo = createEmptyRepo();
  mkdirSync(join(repo, ".moontasks", `bing-bong-${UUID}`), { recursive: true });
  writeFileSync(join(repo, ".moontasks", `bing-bong-${UUID}`, "metadata.json"), JSON.stringify({ title: "Bing bong", status: "todo", created_at_unix: 0 }));
  ensureBoardTask(repo);
  const board = openBoard(repo);
  assert.deepEqual(board.resolveTaskNamed("bing-bong"), { id: `bing-bong-${UUID}`, handle: "bing-bong" });
  assert.deepEqual(board.resolveTaskNamed("@board-task"), { id: "board-task", handle: "board-task" });
});

// `moontasks-lite wire …` and `moontasks-lite agent …`, as moon_core cli/wire.rs and
// cli/agent.rs: the same commands, words and output, on the same files and sockets, so a lite
// agent and a moon agent on one board reach each other either way.

import { existsSync } from "node:fs";
import { basename, dirname } from "node:path";
import { TASKS_DIR_NAME } from "../store/board_file.js";
import { readTaskMetadata } from "../store/task_metadata.js";
import { readTaskNotes } from "../store/task_folders.js";
import type { TaskMetadata } from "../board_types.js";
import {
  askShown,
  askToStartAgent,
  askToTell,
  askToWire,
  describeError,
  describeSocketPath,
  findLiteServersOfRepo,
  findMoonWindowsOfRepo,
  readLiteServerRepo,
  type ShownWanted,
  WINDOW_ENV,
} from "./instance_socket.js";
import { listRunningAgents, type RunningAgent } from "./wire_agents.js";
import { describeWireFilePath, postBroadcastLine } from "./wire_broadcasts.js";
import { describeHandleOf, describeUnresolvedTag, listTaskFolderIds, resolveTag } from "./wire_handles.js";
import { checkOneLine, TAG_MARK, WireError } from "./wire_lines.js";

const PROGRAM = "moontasks-lite";
/** moon's TASK_DIR_ENV_VAR: the task folder a task's shell was started for. */
export const TASK_DIR_ENV = "MOONTASKS_TASK_DIR";
const LINES_OPTION = "--lines";
/** The agents `agent start` names, as moon's AGENT_LAUNCHES; the process asked may refuse one. */
const AGENT_NAMES = ["claude", "codex", "opencode", "pi", "minerve"];

export function describeWireHelp(): string {
  return `${PROGRAM} wire

Tells the agents working on this board what you are doing: all of them, or one by its @handle.

Usage:
  ${PROGRAM} wire post <one line>
  ${PROGRAM} wire post @<handle> <one line>
  ${PROGRAM} wire --help

Examples:
  ${PROGRAM} wire post "rewriting src/cli/args.rs and its tests"
  ${PROGRAM} wire post "@fix-the-races are you still in src/terminal.rs?"`;
}

export function describeAgentHelp(): string {
  return `${PROGRAM} agent

Lists, starts, views or tells the agents of this repo's board.
\`agent start\` sends the agent its first message and so starts it working: the one given, or the
card's title and notes.

Usage:
  ${PROGRAM} agent list
  ${PROGRAM} agent start <task> <${AGENT_NAMES.join("|")}> [first message]
  ${PROGRAM} agent view <task> [${LINES_OPTION} <n>]
  ${PROGRAM} agent tell <task> <one line>
  ${PROGRAM} agent --help

Examples:
  ${PROGRAM} agent list
  ${PROGRAM} agent start fix-the-races claude
  ${PROGRAM} agent start fix-the-races claude "start with the tests in src/terminal"
  ${PROGRAM} agent tell fix-the-races "start with the tests in src/terminal"
  ${PROGRAM} agent view fix-the-races
  ${PROGRAM} agent view fix-the-races ${LINES_OPTION} 80`;
}

// ---- wire ----

export type WireCommand = { kind: "help" } | { kind: "post"; tags: string[]; message: string };

export function parseWireCommand(args: string[], asksForHelp: boolean): WireCommand {
  const [command, ...words] = args;
  if (command === undefined || asksForHelp) return { kind: "help" };
  if (command === "post") return parseWirePost(words);
  throw new WireError(`\`${PROGRAM} wire ${command}\` is not a command\n\n${describeWireHelp()}`);
}

/** The tags are every word at the front of the joined line that starts with `@`. */
export function parseWirePost(words: string[]): WireCommand {
  let message = words.join(" ").trim();
  const tags: string[] = [];
  while (message.startsWith(TAG_MARK)) {
    const tagged = message.slice(1);
    const space = tagged.search(/\s/u);
    const tag = space < 0 ? tagged : tagged.slice(0, space);
    if (!tag) throw new WireError(`\`${TAG_MARK}\` alone tags nobody: a tag is \`${TAG_MARK}handle\`, with no space`);
    tags.push(tag);
    message = space < 0 ? "" : tagged.slice(space).trimStart();
  }
  if (!message) {
    if (!tags.length) throw new WireError(`\`${PROGRAM} wire post\` needs the line to post, e.g. \`${PROGRAM} wire post "rewriting src/cli"\``);
    throw new WireError(`\`${PROGRAM} wire post\` needs a message after the tags, e.g. \`${PROGRAM} wire post "${TAG_MARK}${tags[0]} are you in src/cli?"\``);
  }
  return { kind: "post", tags, message };
}

/** moon's TaskOfShell: the task whose folder the shell was told, and the repo of its board. */
export function findTaskOfShell(command: string, taskDir: string | undefined): { repoPath: string; taskId: string } {
  if (!taskDir) throw new WireError(`\`${command}\` is run from a task's shell, and this is not one: ${TASK_DIR_ENV} is not set`);
  const boardDir = dirname(taskDir);
  if (basename(boardDir) !== TASKS_DIR_NAME || !basename(taskDir)) {
    throw new WireError(`${TASK_DIR_ENV} is ${taskDir}, which is not a task's folder in a board's ${TASKS_DIR_NAME}`);
  }
  return { repoPath: dirname(boardDir), taskId: basename(taskDir) };
}

/** Post a line; what comes back is what the poster is told, a line per place it went. */
export async function postWireCommand(tags: string[], message: string, taskDir: string | undefined): Promise<string> {
  const sender = findTaskOfShell(`${PROGRAM} wire post`, taskDir);
  checkOneLine(message);
  const folders = listTaskFolderIds(sender.repoPath);
  if (!folders.includes(sender.taskId)) {
    throw new WireError(`${sender.taskId} is not a task of the board in ${dirname(taskDir!)}`);
  }
  const handle = describeHandleOf(sender.taskId, folders);
  if (!tags.length) {
    postBroadcastLine(sender.repoPath, handle, message);
    return `posted as ${TAG_MARK}${handle} to ${describeWireFilePath(sender.repoPath)}\n`;
  }
  const deliveries = findDeliveries(sender.repoPath, folders, handle, tags);
  let said = "";
  for (const delivery of deliveries) {
    try {
      await askToWire(delivery.heldBy, {
        ask: "wire",
        terminal_id: delivery.terminalId,
        sender: handle,
        recipient: delivery.recipient,
        message,
      });
    } catch (error) {
      throw new Error(`${TAG_MARK}${delivery.tag} was not sent the line: ${describeError(error)}`);
    }
    said += `sent to ${TAG_MARK}${delivery.tag}\n`;
  }
  return said;
}

interface Delivery extends RunningAgent {
  tag: string;
  recipient: string;
}

/** Every shell a direct message goes to, worked out whole before anything is sent. */
function findDeliveries(repoPath: string, folders: string[], sender: string, tags: string[]): Delivery[] {
  const tagged: Array<[string, string]> = [];
  for (const tag of tags) {
    const resolved = resolveTag(tag, folders);
    if (resolved.kind === "unknown") throw new WireError(`${describeUnresolvedTag(resolved)}. ${describeAgentsToTag(repoPath, folders, sender)}`);
    if (resolved.kind === "ambiguous") throw new WireError(describeUnresolvedTag(resolved));
    // A task tagged twice is told once.
    if (!tagged.some(([, already]) => already === resolved.taskId)) tagged.push([tag, resolved.taskId]);
  }
  const deliveries: Delivery[] = [];
  for (const [tag, taskId] of tagged) {
    const recipient = describeHandleOf(taskId, folders);
    const agents = listRunningAgents(readTaskOrEmpty(repoPath, taskId));
    if (!agents.length) throw new WireError(`${TAG_MARK}${tag} has no running agent`);
    for (const agent of agents) deliveries.push({ ...agent, tag, recipient });
  }
  return deliveries;
}

/** Who there is to tag: the board's other tasks with an agent running. */
function describeAgentsToTag(repoPath: string, folders: string[], sender: string): string {
  const running = folders
    .filter((folder) => listRunningAgents(readTaskOrEmpty(repoPath, folder)).length > 0)
    .map((folder) => describeHandleOf(folder, folders))
    .filter((handle) => handle !== sender)
    .map((handle) => `${TAG_MARK}${handle}`);
  return running.length ? `Its tasks with an agent running: ${running.join(", ")}` : "No other task of it has an agent running";
}

function readTaskOrEmpty(repoPath: string, taskId: string): TaskMetadata {
  return readTaskMetadata(repoPath, taskId) ?? { title: taskId, created_at_unix: 0 };
}

// ---- agent ----

export type AgentCommand =
  | { kind: "help" }
  | { kind: "list" }
  | { kind: "start"; task: string; agent: string; prompt?: string }
  | { kind: "view"; task: string; wanted: ShownWanted }
  | { kind: "tell"; task: string; line: string };

export function parseAgentCommand(args: string[], asksForHelp: boolean): AgentCommand {
  const [command, ...words] = args;
  if (command === undefined || asksForHelp) return { kind: "help" };
  switch (command) {
    case "list":
      if (words.length) throw new WireError(`\`${PROGRAM} agent list\` lists the agents running on this repo's board, so it takes nothing`);
      return { kind: "list" };
    case "start": {
      if (words.length < 2) {
        throw new WireError(`\`${PROGRAM} agent start\` takes the task and the agent to start on it, e.g. \`${PROGRAM} agent start fix-the-races ${AGENT_NAMES[0]}\``);
      }
      const agent = words[1]!;
      if (!AGENT_NAMES.includes(agent)) throw new WireError(`${agent} is no agent ${PROGRAM} starts: it starts ${AGENT_NAMES.join(", ")}`);
      const prompt = words.slice(2).join(" ").trim();
      return { kind: "start", task: readHandleWord(words[0]!), agent, ...(prompt ? { prompt } : {}) };
    }
    case "view":
      return parseAgentView(words);
    case "tell": {
      const needsBoth = `\`${PROGRAM} agent tell\` takes the task and the line to tell its agent, e.g. \`${PROGRAM} agent tell fix-the-races "start with the tests"\``;
      const [task, ...line] = words;
      if (task === undefined || !line.join(" ").trim()) throw new WireError(needsBoth);
      return { kind: "tell", task: readHandleWord(task), line: line.join(" ").trim() };
    }
    default:
      throw new WireError(`\`${PROGRAM} agent ${command}\` is not a command\n\n${describeAgentHelp()}`);
  }
}

function parseAgentView(words: string[]): AgentCommand {
  const usage = `\`${PROGRAM} agent view\` takes the task, and \`${LINES_OPTION} <n>\` for its last n lines rather than its screen, e.g. \`${PROGRAM} agent view fix-the-races ${LINES_OPTION} 40\``;
  const [task, option, count] = words;
  if (task === undefined || words.length > 3) throw new WireError(usage);
  if (words.length === 1) return { kind: "view", task: readHandleWord(task), wanted: "screen" };
  if (words.length === 3 && option === LINES_OPTION) return { kind: "view", task: readHandleWord(task), wanted: { last_rows: readRowCount(count!) } };
  if (words.length === 2 && option!.startsWith(`${LINES_OPTION}=`)) {
    return { kind: "view", task: readHandleWord(task), wanted: { last_rows: readRowCount(option!.slice(LINES_OPTION.length + 1)) } };
  }
  throw new WireError(usage);
}

function readRowCount(count: string): number {
  const rows = /^\d+$/.test(count) ? Number(count) : 0;
  if (rows > 0) return rows;
  throw new WireError(`\`${LINES_OPTION}\` takes how many lines to show, and ${JSON.stringify(count)} is not a count`);
}

function readHandleWord(word: string): string {
  const handle = word.startsWith(TAG_MARK) ? word.slice(1) : word;
  if (!handle || handle.startsWith("-")) {
    throw new WireError(`${JSON.stringify(word)} names no task: a task is named by its handle, as in \`fix-the-races\``);
  }
  return handle;
}

interface NamedTask {
  id: string;
  handle: string;
  metadata: TaskMetadata;
}

function findNamedTask(repoPath: string, typed: string): NamedTask {
  const folders = listTaskFolderIds(repoPath);
  const resolved = resolveTag(typed, folders);
  if (resolved.kind === "unknown") throw new WireError(`${describeUnresolvedTag(resolved)}, ${repoPath}/${TASKS_DIR_NAME}`);
  if (resolved.kind === "ambiguous") throw new WireError(describeUnresolvedTag(resolved));
  return { id: resolved.taskId, handle: describeHandleOf(resolved.taskId, folders), metadata: readTaskOrEmpty(repoPath, resolved.taskId) };
}

/** The name of the run in a shell, or the shell's id. */
function describeRunIn(metadata: TaskMetadata, terminalId: string): string {
  return metadata.resources?.find((resource) => resource.terminal_id === terminalId)?.name ?? terminalId;
}

function requireRunningAgents(task: NamedTask): Array<RunningAgent & { run: string }> {
  const agents = listRunningAgents(task.metadata);
  if (!agents.length) {
    throw new WireError(`${TAG_MARK}${task.handle} has no running agent: start one with \`${PROGRAM} agent start ${task.handle} <agent>\``);
  }
  return agents.map((agent) => ({ ...agent, run: describeRunIn(task.metadata, agent.terminalId) }));
}

export async function runAgentCommand(command: Exclude<AgentCommand, { kind: "help" }>, repoPath: string): Promise<string> {
  switch (command.kind) {
    case "list":
      return listBoardAgents(repoPath);
    case "start": {
      const task = findNamedTask(repoPath, command.task);
      const pid = findProcessForBoard(repoPath);
      if (pid === null) {
        throw new WireError(`no ${PROGRAM} or moon window is open on ${repoPath}: an agent runs in a shell a window holds, so open one there with \`${PROGRAM}\``);
      }
      const prompt = command.prompt?.trim() || describeFirstMessageOfTask(repoPath, task);
      const started = await askToStartAgent(pid, repoPath, task.id, command.agent, prompt);
      if (!started.prompted) await sendFirstMessageThroughMoon(repoPath, task, started.run, pid, command.prompt);
      return `started ${started.run} on ${TAG_MARK}${task.handle}, working on its first message\n`;
    }
    case "view": {
      const running = requireRunningAgents(findNamedTask(repoPath, command.task));
      const shown: string[] = [];
      for (const agent of running) shown.push(await askShown(agent.heldBy, agent.terminalId, command.wanted));
      if (shown.length === 1) return shown[0]!;
      return running.map((agent, index) => `== ${agent.run} ==\n${shown[index]}`).join("");
    }
    case "tell": {
      const line = checkOneLine(command.line);
      let told = "";
      for (const agent of requireRunningAgents(findNamedTask(repoPath, command.task))) {
        try {
          await askToTell(agent.heldBy, agent.terminalId, line);
        } catch (error) {
          throw new Error(`${agent.run} was not told the line: ${describeError(error)}`);
        }
        told += `told ${agent.run}\n`;
      }
      return told;
    }
  }
}

/** What an agent started for somebody else is sent first: the card's title, then its notes. */
export function describeFirstMessageOfTask(repoPath: string, task: NamedTask): string {
  const title = task.metadata.title?.trim() || task.handle;
  const notes = readTaskNotes(repoPath, task.id).trim();
  return notes ? `${title}\n\n${notes}` : title;
}

/**
 * A moon window does not take the start's prompt: it types the card's title in the box,
 * unsent. The asked message is told after it, or a word that sends the title as it is.
 */
async function sendFirstMessageThroughMoon(repoPath: string, task: NamedTask, run: string, pid: number, asked: string | undefined): Promise<void> {
  const resource = readTaskOrEmpty(repoPath, task.id).resources?.find((each) => each.name === run && each.terminal_id);
  if (!resource?.terminal_id) throw new WireError(`${run} started on ${TAG_MARK}${task.handle}, but its first message was not sent: send it with \`${PROGRAM} agent tell\``);
  const line = asked?.trim() ? checkOneLine(`- ${asked.replace(/\s*\n\s*/gu, " ").trim()}`) : "- start on this task.";
  await askToTell(pid, resource.terminal_id, line);
}

function listBoardAgents(repoPath: string): string {
  const folders = listTaskFolderIds(repoPath);
  const running: Array<[string, string]> = [];
  for (const folder of folders) {
    const metadata = readTaskOrEmpty(repoPath, folder);
    for (const agent of listRunningAgents(metadata)) {
      running.push([`${TAG_MARK}${describeHandleOf(folder, folders)}`, describeRunIn(metadata, agent.terminalId)]);
    }
  }
  if (!running.length) return `no agent is running on the board in ${repoPath}/${TASKS_DIR_NAME}\n`;
  const widest = Math.max(...running.map(([handle]) => [...handle].length));
  return running.map(([handle, run]) => `${handle}${" ".repeat(widest - [...handle].length)}  ${run}\n`).join("");
}

/**
 * moon's `moon_for_board`: a moon window on the repo first, then the process whose shell this
 * is (MOON_INSTANCE, a lite server or `moon serve`) unless it is a lite server of another repo,
 * then any lite server on the repo.
 */
function findProcessForBoard(repoPath: string): number | null {
  const window = findMoonWindowsOfRepo(repoPath)[0];
  if (window !== undefined) return window;
  const ownProcess = Number(process.env[WINDOW_ENV]);
  // A lite server on another repo would refuse the board: a shell of it asks this repo's own.
  const ownRepo = Number.isInteger(ownProcess) && ownProcess > 0 ? readLiteServerRepo(ownProcess) : null;
  const servesThisBoard = ownRepo === null || ownRepo === repoPath;
  if (Number.isInteger(ownProcess) && ownProcess > 0 && servesThisBoard && existsSync(describeSocketPath(ownProcess))) return ownProcess;
  return findLiteServersOfRepo(repoPath)[0] ?? null;
}

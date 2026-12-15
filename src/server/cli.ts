#!/usr/bin/env node
// `moontasks-lite`: serve the board of the repo you are in and open it in its window (or the browser).
// `moontasks-lite tasks new "<title>"`, `tasks list` and `wire post "<line>"` work from a shell.

import { appendFileSync, existsSync, watch } from "node:fs";
import { createServer, type Server } from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AgentRuns } from "../agents/agent_runs.js";
import type { BoardEventMessage } from "../board_types.js";
import { PtyRegistry } from "../agents/pty_sessions.js";
import { HookRunner } from "../hooks/hook_runner.js";
import { ensureTasksRoot, findTasksRoot, readBoardConfig } from "../store/board_file.js";
import { createTaskFolder, listCardTasks, sortColumnTasks } from "../store/task_folders.js";
import { watchBoardFolder } from "../watcher/board_watcher.js";
import { createAccessToken } from "./access_token.js";
import { closeAllBoardWindows, openBoardWindow } from "./desktop_shell.js";
import { handleHttpRequest } from "./http_routes.js";
import { attachSocketRoutes } from "./socket_routes.js";

const DEFAULT_PORT = 4790;
const PORT_ATTEMPTS = 20;

const USAGE = `moontasks-lite - the moontasks board in its own window, or your browser

  moontasks-lite [--repo <path>] [--port <n>] [--no-open] [--browser]
  moontasks-lite tasks new [--column <id>] "<title>"
  moontasks-lite tasks list
  moontasks-lite wire post "<one line>"     (from a task's shell)
`;

interface CliOptions {
  repo: string | null;
  port: number | null;
  open: boolean;
  browser: boolean;
  column: string | null;
  words: string[];
}

async function runCli(argv: string[]): Promise<void> {
  const options = parseCliOptions(argv);
  if (options.words[0] === "help" || argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(USAGE);
    return;
  }
  const repoPath = findRepoPath(options.repo);
  const [command, subcommand, ...rest] = options.words;
  if (command === "tasks" && subcommand === "new") return printNewTaskFolder(repoPath, rest.join(" "), options.column);
  if (command === "tasks" && subcommand === "list") return printBoardTasks(repoPath);
  if (command === "wire" && subcommand === "post") return postWireLine(repoPath, rest.join(" "));
  if (command) throw new Error(`unknown command: ${options.words.join(" ")}\n\n${USAGE}`);
  await serveBoard(repoPath, options);
}

function parseCliOptions(argv: string[]): CliOptions {
  const options: CliOptions = { repo: null, port: null, open: true, browser: false, column: null, words: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]!;
    if (argument === "--repo") options.repo = argv[++index] ?? null;
    else if (argument === "--port") options.port = Number(argv[++index]);
    else if (argument === "--column") options.column = argv[++index] ?? null;
    else if (argument === "--no-open") options.open = false;
    else if (argument === "--browser") options.browser = true;
    else options.words.push(argument);
  }
  return options;
}

/** --repo, else the board a task shell was started on, else the git root above here. */
function findRepoPath(given: string | null): string {
  if (given) return resolve(given);
  if (process.env.MOONTASKS_REPO) return process.env.MOONTASKS_REPO;
  let directory = process.cwd();
  for (;;) {
    if (existsSync(join(directory, ".git")) || existsSync(join(directory, ".moontasks"))) return directory;
    const parent = dirname(directory);
    if (parent === directory) return process.cwd();
    directory = parent;
  }
}

async function serveBoard(repoPath: string, options: CliOptions): Promise<void> {
  ensureTasksRoot(repoPath);
  // `npm run dev` keeps one token across server restarts, so the open page stays signed in.
  const token = process.env.MOONTASKS_LITE_DEV_TOKEN || createAccessToken();
  const browserDir = join(dirname(fileURLToPath(import.meta.url)), "..", "browser");
  let broadcast: (message: BoardEventMessage) => void = () => {};
  const ptys = new PtyRegistry(() => broadcast({ type: "terminals_changed" }));
  const runs = new AgentRuns(repoPath, ptys);
  // moon's hooks: column hooks and schedules, fired from here while this board is open.
  const hooks = new HookRunner(repoPath, runs, ptys, { checksNetwork: process.env.MOONTASKS_LITE_SKIP_NETWORK_CHECK !== "1" });
  hooks.startLooking();
  const context = { repoPath, runs, hooks, token, port: 0, browserDir };
  const server = createServer((request, response) => handleHttpRequest(context, request, response));
  const port = await listenOnFreePort(server, options.port ?? DEFAULT_PORT, options.port === null);
  context.port = port;
  const sockets = attachSocketRoutes(server, ptys, token, port);
  broadcast = (message) => sockets.broadcastBoardEvent(message);
  const watcher = watchBoardFolder(repoPath, () => broadcast({ type: "board_changed" }));
  if (process.env.MOONTASKS_LITE_DEV_TOKEN) reloadPagesOnBrowserRebuild(browserDir, broadcast);

  const url = `http://127.0.0.1:${port}/?t=${token}`;
  process.stdout.write(`moontasks-lite: board of ${repoPath}\n  ${url}\n`);
  const shell = options.open
    ? await openBoardWindow(url, {
      forceBrowser: options.browser,
      // Agents run in this server, so quitting the window keeps it serving.
      onShellExit: () => process.stdout.write(`moontasks-lite: window closed; the board still serves at\n  ${url}\n  (ctrl+c stops it)\n`),
    })
    : null;
  if (shell) process.stdout.write("  opened in its window; any browser can open the URL too (--browser opens one instead)\n");

  const shutDown = () => {
    closeAllBoardWindows();
    watcher.stop();
    hooks.stopLooking();
    ptys.stopAllSessions();
    server.close();
    process.exit(0);
  };
  process.on("SIGINT", shutDown);
  process.on("SIGTERM", shutDown);
}

/** Dev only: tell every page to reload once the browser bundle settles after a rebuild. */
function reloadPagesOnBrowserRebuild(browserDir: string, broadcast: (message: BoardEventMessage) => void): void {
  let timer: NodeJS.Timeout | null = null;
  watch(browserDir, () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => broadcast({ type: "browser_rebuilt" }), 200);
  });
}

function listenOnFreePort(server: Server, firstPort: number, tryNext: boolean): Promise<number> {
  return new Promise((resolvePort, reject) => {
    let port = firstPort;
    const tryListening = () => {
      server.once("error", (error: NodeJS.ErrnoException) => {
        if (error.code === "EADDRINUSE" && tryNext && port < firstPort + PORT_ATTEMPTS) {
          port += 1;
          tryListening();
        } else reject(error);
      });
      server.listen(port, "127.0.0.1", () => resolvePort(port));
    };
    tryListening();
  });
}

function printNewTaskFolder(repoPath: string, title: string, column: string | null): void {
  const columnId = column ?? readBoardConfig(repoPath).columns[0]!.id;
  const taskId = createTaskFolder(repoPath, title, columnId, "top");
  process.stdout.write(`${join(findTasksRoot(repoPath), taskId)}\n`);
}

function printBoardTasks(repoPath: string): void {
  const tasks = listCardTasks(repoPath);
  for (const column of readBoardConfig(repoPath).columns) {
    process.stdout.write(`${column.label}\n`);
    for (const task of sortColumnTasks(tasks, column.id)) {
      process.stdout.write(`  ${task.id}  ${task.metadata.title}\n`);
    }
  }
}

/** Append to messageboard.txt as moon does: `YYYY-MM-DD HH:MM @handle: line`. */
function postWireLine(repoPath: string, line: string): void {
  const task = process.env.MOONTASKS_TASK;
  if (!task) throw new Error("wire post runs from a task's shell (MOONTASKS_TASK is not set)");
  if (!line.trim()) throw new Error("nothing to post");
  const handle = task.replace(/-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, "");
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
  appendFileSync(join(ensureTasksRoot(repoPath), "messageboard.txt"), `${stamp} @${handle}: ${line.trim()}\n`);
  process.stdout.write(`posted as @${handle}\n`);
}

runCli(process.argv.slice(2)).catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});

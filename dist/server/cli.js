#!/usr/bin/env node
// `moontasks-lite`: serve the board of the repo you are in and open it in its window (or the browser).
// `moontasks-lite tasks new "<title>"`, `tasks list`, `wire post "<line>"` and `agent …` work from a shell.
import { existsSync, watch } from "node:fs";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AgentRuns } from "../agents/agent_runs.js";
import { PtyRegistry } from "../agents/pty_sessions.js";
import { HookRunner } from "../hooks/hook_runner.js";
import { ensureTasksRoot, findTasksRoot, readBoardConfig } from "../store/board_file.js";
import { createTaskFolder, listCardTasks, sortColumnTasks } from "../store/task_folders.js";
import { watchBoardFolder } from "../watcher/board_watcher.js";
import { createAccessToken } from "./access_token.js";
import { closeAllBoardWindows, openBoardWindow, setLastWindowClosedHandler } from "./desktop_shell.js";
import { handleHttpRequest } from "./http_routes.js";
import { answerInstanceAsk } from "../wire/instance_asks.js";
import { askMoonProcess, findLiteServersOfRepo, listenOnOwnSocket, WINDOW_ENV } from "../wire/instance_socket.js";
import { installLauncher, isRepoWorthRemembering, LAUNCHER_NAME, listTempDirs, readLauncherRepo, recordLastServedRepo, uninstallLauncher } from "./launcher_install.js";
import { recordRecentProject } from "../project/project_switch.js";
import { findServersOfRepo, pickServerToRestart, startReplacementServer, stopServers } from "./server_restart.js";
import { ensureWireFile } from "../wire/wire_broadcasts.js";
import { runWireOrAgentCommand } from "../wire/wire_cli_entry.js";
import { runMcpCommand } from "../mcp/mcp_server.js";
import { runOpenCommand } from "../wire/open_cli.js";
import { EditWaits } from "../wire/edit_waits.js";
import { attachSocketRoutes } from "./socket_routes.js";
import { CliCommand, readCliCommand, readTasksSubcommand, TasksSubcommand } from "./cli_commands.js";
const DEFAULT_PORT = 4790;
const PORT_ATTEMPTS = 20;
const USAGE = `moontasks-lite - the moontasks board in its own window, or your browser

  moontasks-lite [--repo <path>] [--port <n>] [--no-open] [--browser]
  moontasks-lite tasks new [--column <id>] "<title>"
  moontasks-lite tasks list
  moontasks-lite restart | stop                          (restart: this shell's board server, or the only one, on the code installed; stop: quit every one of this repo)
  moontasks-lite edit [--wait] <path>[:<line>]           (a file tab in the open board; or: open)
  moontasks-lite wire post [@<handle>] "<one line>"     (from a task's shell)
  moontasks-lite agent list|start|view|tell ...         (moontasks-lite agent --help)
  moontasks-lite mcp [--repo <path>]                     (the board as an MCP server on stdio)
  moontasks-lite --install-launcher | --uninstall-launcher  (a "${LAUNCHER_NAME}" app: opens the last board served)
`;
async function runCli(argv) {
    const options = parseCliOptions(argv);
    const asksForHelp = argv.includes("--help") || argv.includes("-h");
    const [word, subword, ...rest] = options.words;
    const command = readCliCommand(word);
    if (word !== undefined && command === null)
        throw new Error(`unknown command: ${options.words.join(" ")}\n\n${USAGE}`);
    switch (command) {
        // moon's `wire` and `agent`, with their own --help.
        case CliCommand.Wire:
        case CliCommand.Agent:
            return runWireOrAgentCommand(options.words, asksForHelp, () => findRepoPath(options.repo));
        // moon's `mcp`: the board over MCP on stdin and stdout.
        case CliCommand.Mcp:
            if (options.words.filter((each) => each !== "--help" && each !== "-h").length > 1)
                throw new Error("`moontasks-lite mcp` takes `--repo <path>` and nothing else");
            return runMcpCommand(asksForHelp ? "" : findRepoPath(options.repo), asksForHelp);
        // moon's `open` / `edit`: a file in a file tab of the page already open.
        case CliCommand.Edit:
        case CliCommand.Open:
            return runOpenCommand(options.words.slice(1), asksForHelp);
        case CliCommand.Help:
            process.stdout.write(USAGE);
            return;
        default:
            break;
    }
    if (asksForHelp) {
        process.stdout.write(USAGE);
        return;
    }
    if (options.launcher === "install")
        return printInstalledLauncher(findRepoPath(options.repo));
    if (options.launcher === "uninstall")
        return printUninstalledLauncher();
    if (options.launcher === "click")
        return openBoardFromLauncher(options);
    const repoPath = findRepoPath(options.repo);
    const refuseSubcommand = () => {
        throw new Error(`unknown command: ${options.words.join(" ")}\n\n${USAGE}`);
    };
    switch (command) {
        case CliCommand.Tasks:
            switch (readTasksSubcommand(subword)) {
                case TasksSubcommand.New:
                    return printNewTaskFolder(repoPath, rest.join(" "), options.column);
                case TasksSubcommand.List:
                    return printBoardTasks(repoPath);
                default:
                    return refuseSubcommand();
            }
        case CliCommand.Stop:
            return subword === undefined ? printStoppedServers(repoPath) : refuseSubcommand();
        case CliCommand.Restart:
            return subword === undefined ? restartBoardServers(repoPath, options) : refuseSubcommand();
        default:
            break;
    }
    await serveBoard(repoPath, options);
}
function parseCliOptions(argv) {
    const options = { repo: null, port: null, open: true, browser: false, column: null, launcher: null, repoFallback: null, words: [] };
    for (let index = 0; index < argv.length; index += 1) {
        const argument = argv[index];
        if (argument === "--repo")
            options.repo = argv[++index] ?? null;
        else if (argument === "--port")
            options.port = Number(argv[++index]);
        else if (argument === "--column")
            options.column = argv[++index] ?? null;
        else if (argument === "--no-open")
            options.open = false;
        else if (argument === "--browser")
            options.browser = true;
        else if (argument === "--install-launcher")
            options.launcher = "install";
        else if (argument === "--uninstall-launcher")
            options.launcher = "uninstall";
        else if (argument === "--from-launcher")
            options.launcher = "click";
        else if (argument === "--repo-fallback")
            options.repoFallback = argv[++index] ?? null;
        else
            options.words.push(argument);
    }
    return options;
}
/** --repo, else the board a task shell was started on, else the git root above here. */
function findRepoPath(given) {
    if (given)
        return resolve(given);
    if (process.env.MOONTASKS_REPO)
        return process.env.MOONTASKS_REPO;
    let directory = process.cwd();
    for (;;) {
        if (existsSync(join(directory, ".git")) || existsSync(join(directory, ".moontasks")))
            return directory;
        const parent = dirname(directory);
        if (parent === directory)
            return process.cwd();
        directory = parent;
    }
}
async function serveBoard(repoPath, options) {
    ensureTasksRoot(repoPath);
    recordLastServedRepo(repoPath);
    // moon's recent projects, which the launch screen of either lists.
    if (isRepoWorthRemembering(repoPath, process.env, listTempDirs())) {
        try {
            recordRecentProject(repoPath);
        }
        catch (error) {
            process.stderr.write(`moontasks-lite: could not add ${repoPath} to the recent projects: ${error instanceof Error ? error.message : String(error)}\n`);
        }
    }
    // The wire: agents read messageboard.txt before they post, and its shells find this server
    // by MOON_INSTANCE, as moon's shells find their moon.
    ensureWireFile(repoPath);
    process.env[WINDOW_ENV] = String(process.pid);
    // `npm run dev` keeps one token across server restarts, so the open page stays signed in.
    const token = process.env.MOONTASKS_LITE_DEV_TOKEN || createAccessToken();
    const browserDir = join(dirname(fileURLToPath(import.meta.url)), "..", "browser");
    let broadcast = () => { };
    let countBoardPages = () => 0;
    let isFileTabOpen = (_path) => false;
    const ptys = new PtyRegistry(() => broadcast({ type: "terminals_changed" }));
    const runs = new AgentRuns(repoPath, ptys);
    // moon's hooks: column hooks and schedules, fired from here while this board is open.
    const hooks = new HookRunner(repoPath, runs, ptys, { checksNetwork: process.env.MOONTASKS_LITE_SKIP_NETWORK_CHECK !== "1" });
    hooks.startLooking();
    let stopServer = () => { };
    const context = { repoPath, runs, ptys, hooks, token, port: 0, browserDir, stopServer: () => stopServer() };
    let url = "";
    const editWaits = new EditWaits();
    const instanceSocket = listenOnOwnSocket(repoPath, (ask) => answerInstanceAsk({
        repoPath,
        runs,
        ptys,
        onWiredLine: (logged) => process.stdout.write(`moontasks-lite: wire ${logged}\n`),
        openFileInPages: (path, line, editing) => {
            const pages = countBoardPages();
            if (pages)
                broadcast({ type: "open_file", path, line, editing });
            return pages;
        },
        isFileTabOpen: (path) => isFileTabOpen(path),
        editWaits,
        openBoardWindowAgain: () => void openBoardWindow(url, { forceBrowser: options.browser, onShellExit: () => undefined }),
        describeBoardUrl: () => url,
    }, ask));
    const server = createServer((request, response) => handleHttpRequest(context, request, response));
    const port = await listenOnFreePort(server, options.port ?? DEFAULT_PORT, options.port === null);
    context.port = port;
    const sockets = attachSocketRoutes(server, ptys, token, port);
    broadcast = (message) => sockets.broadcastBoardEvent(message);
    countBoardPages = () => sockets.countBoardPages();
    isFileTabOpen = (path) => sockets.isFileTabOpen(path);
    const watcher = watchBoardFolder(repoPath, () => broadcast({ type: "board_changed" }));
    if (process.env.MOONTASKS_LITE_DEV_TOKEN)
        reloadPagesOnBrowserRebuild(browserDir, broadcast);
    url = `http://127.0.0.1:${port}/?t=${token}`;
    process.stdout.write(`moontasks-lite: board of ${repoPath}\n  ${url}\n`);
    const shell = options.open
        ? await openBoardWindow(url, {
            forceBrowser: options.browser,
            onShellExit: () => undefined,
        })
        : null;
    if (shell)
        process.stdout.write("  opened in its window; any browser can open the URL too (--browser opens one instead)\n");
    let shuttingDown = false;
    const shutDown = () => {
        // A second ctrl+c does not wait for the shells.
        if (shuttingDown)
            process.exit(0);
        shuttingDown = true;
        process.stdout.write("moontasks-lite: stopping the board, its agents and its shells\n");
        closeAllBoardWindows();
        instanceSocket.close();
        watcher.stop();
        hooks.stopLooking();
        server.close();
        void ptys.stopAllSessions().finally(() => process.exit(0));
    };
    stopServer = shutDown;
    // Closing the last window stops everything, as quitting an app does. A browser page never does.
    setLastWindowClosedHandler(() => {
        if (!shuttingDown)
            shutDown();
    });
    process.on("SIGINT", shutDown);
    process.on("SIGTERM", shutDown);
}
/** Dev only: tell every page to reload once the browser bundle settles after a rebuild. */
function reloadPagesOnBrowserRebuild(browserDir, broadcast) {
    let timer = null;
    watch(browserDir, () => {
        if (timer)
            clearTimeout(timer);
        timer = setTimeout(() => broadcast({ type: "browser_rebuilt" }), 200);
    });
}
function listenOnFreePort(server, firstPort, tryNext) {
    return new Promise((resolvePort, reject) => {
        let port = firstPort;
        const tryListening = () => {
            server.once("error", (error) => {
                if (error.code === "EADDRINUSE" && tryNext && port < firstPort + PORT_ATTEMPTS) {
                    port += 1;
                    tryListening();
                }
                else
                    reject(error);
            });
            server.listen(port, "127.0.0.1", () => resolvePort(port));
        };
        tryListening();
    });
}
function printInstalledLauncher(repoPath) {
    const path = installLauncher(repoPath);
    process.stdout.write(`moontasks-lite: launcher written to ${path}\n  it opens the last board served (now ${readLauncherRepo(repoPath)})\n`);
}
function printUninstalledLauncher() {
    const removed = uninstallLauncher();
    process.stdout.write(removed.length ? `moontasks-lite: removed ${removed.join(", ")}\n` : "moontasks-lite: no launcher to remove\n");
}
/** A click on the launcher: a new window on the board already served, else serve it. */
async function openBoardFromLauncher(options) {
    const repoPath = readLauncherRepo(options.repoFallback);
    if (!repoPath)
        throw new Error("the launcher has no board to open: run moontasks-lite in a repo once");
    for (const pid of findLiteServersOfRepo(repoPath)) {
        const answer = await askMoonProcess(pid, { ask: "open_window" }).catch(() => null);
        if (answer?.answer === "opened")
            return;
    }
    await serveBoard(repoPath, options);
}
function printNewTaskFolder(repoPath, title, column) {
    const columnId = column ?? readBoardConfig(repoPath).columns[0].id;
    const taskId = createTaskFolder(repoPath, title, columnId, "top");
    process.stdout.write(`${join(findTasksRoot(repoPath), taskId)}\n`);
}
function printStoppedServers(repoPath) {
    const stopped = stopServers(findServersOfRepo(repoPath));
    process.stdout.write(stopped.length ? `moontasks-lite: stopped the board server${stopped.length > 1 ? "s" : ""} of ${repoPath} (pid ${stopped.join(", ")})\n` : `moontasks-lite: no board server runs on ${repoPath}\n`);
}
/** A new server in its own session first (this shell may be one of the old server's), then the old one quits. */
async function restartBoardServers(repoPath, options) {
    const old = pickServerToRestart(repoPath, findServersOfRepo(repoPath), Number(process.env[WINDOW_ENV]));
    const url = await startReplacementServer(repoPath, options.open && !options.browser);
    stopServers(old);
    process.stdout.write(`moontasks-lite: restarted the board of ${repoPath}\n  ${url}\n`);
}
function printBoardTasks(repoPath) {
    const tasks = listCardTasks(repoPath);
    for (const column of readBoardConfig(repoPath).columns) {
        process.stdout.write(`${column.label}\n`);
        for (const task of sortColumnTasks(tasks, column.id)) {
            process.stdout.write(`  ${task.id}  ${task.metadata.title}\n`);
        }
    }
}
runCli(process.argv.slice(2)).catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
});

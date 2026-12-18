// Project › Switch Project… (classic moon's src/native/app/switching.rs): the launch screen's
// recent projects, and the board URL of another repo for the window to go to. Lite serves one repo
// per server, so a repo is reached through the lite server already serving it, or one started
// for it here, detached, with no window of its own. The old server keeps serving its agents.

import { execFileSync, spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { RecentProject } from "../board_types.js";
import { UserError } from "../store/board_file.js";
import { askMoonProcess, findLiteServersOfRepo, STILL_STARTING, WINDOW_ENV } from "../wire/instance_socket.js";
import { findSettingsPath } from "./workspace_colors.js";

/** moon_core settings.rs RECENT_PROJECTS_KEPT. */
const RECENT_PROJECTS_KEPT = 8;
/** A server started here has this long to listen and answer with its URL. */
const SERVER_START_MS = 15_000;
const SERVER_POLL_MS = 150;
/** How many folders the path box suggests. */
const FOLDER_SUGGESTIONS = 30;

function readSettingsOrEmpty(path: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** `recent_projects` of `~/.moontasks/settings.json`, shared with classic moon, newest first. */
export function readRecentProjectPaths(path = findSettingsPath()): string[] {
  const recent = readSettingsOrEmpty(path).recent_projects;
  return Array.isArray(recent) ? recent.filter((entry): entry is string => typeof entry === "string") : [];
}

/** The launch screen's rows: name, the folder it sits in, and whether it is still there. */
export function listRecentProjects(currentRepo: string, path = findSettingsPath()): RecentProject[] {
  return readRecentProjectPaths(path).map((repoPath) => ({
    path: repoPath,
    name: basename(repoPath) || repoPath,
    parent: dirname(repoPath),
    current: repoPath === currentRepo,
    missing: !existsSync(repoPath),
  }));
}

/** moon's `remember_project`: to the front, once, at most RECENT_PROJECTS_KEPT. Other settings stay. */
export function recordRecentProject(repoPath: string, path = findSettingsPath()): void {
  if (!existsSync(path) && !existsSync(dirname(path))) mkdirSync(dirname(path), { recursive: true });
  // A settings file that does not read is moon's to fix: it is not written over.
  if (existsSync(path) && !isSettingsFileReadable(path)) return;
  const settings = readSettingsOrEmpty(path);
  const recent = readRecentProjectPaths(path).filter((entry) => entry !== repoPath);
  settings.recent_projects = [repoPath, ...recent].slice(0, RECENT_PROJECTS_KEPT);
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(settings, null, 2)}\n`);
  renameSync(temporary, path);
}

function isSettingsFileReadable(path: string): boolean {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
    return Boolean(parsed) && typeof parsed === "object" && !Array.isArray(parsed);
  } catch {
    return false;
  }
}

/** `~/x` and relative paths as the person means them: from home. */
export function resolveTypedFolder(typed: string): string {
  const trimmed = typed.trim();
  if (!trimmed) throw new UserError("type the path of a folder");
  const home = process.env.HOME || homedir();
  if (trimmed === "~") return home;
  if (trimmed.startsWith("~/")) return resolve(home, trimmed.slice(2));
  return resolve(home, trimmed);
}

/** Folders that complete what is typed, for the path box's suggestions. Hidden ones only when asked for. */
export function suggestFolders(typed: string): string[] {
  const home = process.env.HOME || homedir();
  const raw = typed.trim() || "~/";
  const endsInSlash = raw.endsWith("/");
  const resolved = resolveTypedFolder(raw);
  const parent = endsInSlash ? resolved : dirname(resolved);
  const start = endsInSlash ? "" : basename(resolved);
  let names: string[];
  try {
    names = readdirSync(parent, { withFileTypes: true })
      .filter((entry) => (entry.isDirectory() || entry.isSymbolicLink()) && entry.name.startsWith(start))
      .filter((entry) => start.startsWith(".") || !entry.name.startsWith("."))
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
  const typedParent = endsInSlash ? raw : raw.slice(0, raw.lastIndexOf("/") + 1);
  return names.slice(0, FOLDER_SUGGESTIONS).map((name) => {
    const full = join(parent, name);
    // Shown the way it was typed: from ~ when the person typed ~.
    if (typedParent.startsWith("~")) return `~${full.slice(home.length)}/`;
    return typedParent ? `${typedParent}${name}/` : `${full}/`;
  });
}

/** moon's create_project_folder: a new folder with a git repo in it. Refuses a folder already there. */
export function createProjectFolder(folder: string): void {
  if (existsSync(folder)) throw new UserError(`${folder} is already there: open it instead`);
  mkdirSync(folder, { recursive: true });
  execFileSync("git", ["init", "--quiet"], { cwd: folder, stdio: "ignore" });
}

/** A folder to open: there, a directory. */
export function checkOpenableFolder(folder: string): void {
  if (!existsSync(folder)) throw new UserError(`no folder at ${folder}`);
  if (!statSync(folder).isDirectory()) throw new UserError(`${folder} is a file, not a folder`);
}

/** Where the window goes: a board URL, or nowhere when an older server opened its own window. */
export type BoardReached = { url: string } | { openedWindow: true };

/**
 * The URL of a lite server already serving `repoPath` (as typed, or by its real path). A server
 * from before `board_url` opens a window of its own instead, rather than a second server starting.
 */
async function askBoardUrlOfServedRepo(repoPath: string): Promise<BoardReached | null> {
  const older: number[] = [];
  for (const pid of listOtherLiteServersOfRepo(repoPath)) {
    const answer = await askMoonProcess(pid, { ask: "board_url" }).catch(() => null);
    if (answer?.answer === "board_url") return { url: answer.url };
    if (answer?.answer === "refused" && answer.reason !== STILL_STARTING) older.push(pid);
  }
  for (const pid of older) {
    const answer = await askMoonProcess(pid, { ask: "open_window" }).catch(() => null);
    if (answer?.answer === "opened") return { openedWindow: true };
  }
  return null;
}

/** The lite servers serving `repoPath` (as typed, or by its real path), this one left out. */
function listOtherLiteServersOfRepo(repoPath: string): number[] {
  const names = new Set([repoPath]);
  try {
    names.add(realpathSync(repoPath));
  } catch {
    // Only the name given.
  }
  return [...new Set([...names].flatMap((name) => findLiteServersOfRepo(name)))].filter((pid) => pid !== process.pid);
}

/**
 * Ask the lite server serving `repoPath` to open a window of its board, so the window lives and
 * quits with that server, not this one. False when no server opened one.
 */
export async function askServerOfRepoToOpenWindow(repoPath: string): Promise<boolean> {
  for (const pid of listOtherLiteServersOfRepo(repoPath)) {
    const answer = await askMoonProcess(pid, { ask: "open_window" }).catch(() => null);
    if (answer?.answer === "opened") return true;
  }
  return false;
}

/** `~/.moontasks/lite-servers.log`: what servers started by a switch print. */
function describeServerLogPath(): string {
  return join(process.env.HOME || homedir(), ".moontasks", "lite-servers.log");
}

export interface StartedServer {
  pid: number;
  /** Its exit code once it exited, undefined while it runs. */
  exited(): number | null | undefined;
}

/**
 * Start `moontasks-lite --repo <repoPath> <windowArgs>` on its own, in its own session, so it
 * outlives this server and the shell it was asked from. `--no-open` serves without a window.
 */
export function startDetachedServer(repoPath: string, windowArgs: string[]): StartedServer {
  const cliPath = join(dirname(fileURLToPath(import.meta.url)), "..", "server", "cli.js");
  const logPath = describeServerLogPath();
  mkdirSync(dirname(logPath), { recursive: true });
  const log = openSync(logPath, "a");
  const env = { ...process.env };
  // This server's own: its shells' window, its repo, and `npm run dev`'s shared token.
  delete env[WINDOW_ENV];
  delete env.MOONTASKS_REPO;
  delete env.MOONTASKS_LITE_DEV_TOKEN;
  const child = spawn(process.execPath, [cliPath, "--repo", repoPath, ...windowArgs], {
    cwd: repoPath,
    env,
    detached: true,
    stdio: ["ignore", log, log],
  });
  closeSync(log);
  let exitCode: number | null | undefined;
  child.on("exit", (code) => {
    exitCode = code;
  });
  child.unref();
  if (child.pid === undefined) throw new UserError(`could not start a server for ${repoPath}`);
  return { pid: child.pid, exited: () => exitCode };
}

/** The URL of a server just started, once it listens. */
export async function waitForStartedServerUrl(repoPath: string, started: StartedServer): Promise<string> {
  const deadline = Date.now() + SERVER_START_MS;
  while (Date.now() < deadline) {
    await new Promise((wake) => setTimeout(wake, SERVER_POLL_MS));
    const answer = await askMoonProcess(started.pid, { ask: "board_url" }).catch(() => null);
    if (answer?.answer === "board_url") return answer.url;
    const code = started.exited();
    if (code !== undefined) throw new UserError(`the board of ${repoPath} did not start (exit ${code ?? "signal"}): ${readLogTail()}`);
  }
  throw new UserError(`the board of ${repoPath} did not start within ${SERVER_START_MS / 1000} s; see ${describeServerLogPath()}`);
}

function readLogTail(): string {
  try {
    return readFileSync(describeServerLogPath(), "utf8").trim().split("\n").slice(-3).join("\n");
  } catch {
    return "";
  }
}

/** The board URL of `repoPath`: from the lite server serving it, or from one started for it. */
export async function findBoardUrlOfRepo(repoPath: string): Promise<BoardReached> {
  const served = await askBoardUrlOfServedRepo(repoPath);
  if (served) return served;
  return { url: await waitForStartedServerUrl(repoPath, startDetachedServer(repoPath, ["--no-open"])) };
}

/** Whether `folder` is the repo this server serves, by name or by real path. */
export function isSameRepo(folder: string, repoPath: string): boolean {
  if (folder === repoPath) return true;
  try {
    return realpathSync(folder) === realpathSync(repoPath);
  } catch {
    return false;
  }
}

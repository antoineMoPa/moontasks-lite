// `moontasks-lite edit <path>[:<line>]` (and `open`), as moon's cli/open.rs: a file of the shell's
// folder opens in a file tab of a page already open - a lite server's, or a moon window's. The
// windows are asked in moon's `windows_for` order: the one whose shell this is, then the ones
// whose project holds the file (innermost first), then the rest, latest in front first.

import { existsSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, resolve, sep } from "node:path";
import { askMoonProcess, describeError, listRunningWindows, WINDOW_ENV, type InstanceAsk, type WindowRecord } from "./instance_socket.js";

const PROGRAM = "moontasks-lite";
const STILL_OPEN_POLL_MS = 500;

export function describeOpenHelp(): string {
  return `${PROGRAM} edit [--wait] <path>[:<line>]

Opens a file in a file tab of the board already open on its repo (or of a moon window).

Usage:
  ${PROGRAM} edit <path>
  ${PROGRAM} edit <path>:<line>
  ${PROGRAM} open <path>            (the same)
  ${PROGRAM} edit --wait <path>     (returns once its tab is closed)

Examples:
  ${PROGRAM} edit .moontasks/work-log.org
  ${PROGRAM} edit src/server/cli.ts:42
  git config --global core.editor "${PROGRAM} edit --wait"

From a shell of the board, moon's \`moon edit <path>\` opens here too.
`;
}

export interface OpenRequest {
  path: string;
  line: number | null;
  wait: boolean;
}

/** moon's `parse_open`: `[--wait] <path>[:<line>]`, one path, no other option. */
export function parseOpenArguments(args: string[]): OpenRequest {
  const rest = [...args];
  const wait = rest[0] === "--wait";
  if (wait) rest.shift();
  const named = rest.shift();
  if (!named) throw new Error(`\`${PROGRAM} edit\` needs a file to open\n\n${describeOpenHelp()}`);
  if (named.startsWith("-")) throw new Error(`\`${PROGRAM} edit\` takes \`--wait\` and a file, not ${named}\n\n${describeOpenHelp()}`);
  if (rest.length) throw new Error(`\`${PROGRAM} edit\` opens one file, so it has nothing to do with ${rest[0]}`);
  return { ...splitLineNumber(named), wait };
}

/** `src/lib.rs:42` names line 42; a name whose tail is not a number is the whole name. */
export function splitLineNumber(named: string): { path: string; line: number | null } {
  const colon = named.lastIndexOf(":");
  if (colon <= 0) return { path: named, line: null };
  const tail = named.slice(colon + 1);
  if (!/^\d+$/.test(tail)) return { path: named, line: null };
  return { path: named.slice(0, colon), line: Number(tail) };
}

/** The absolute, symlink-free path of a file to open, read against the shell's folder. */
export function resolveFileToOpen(path: string, cwd = process.cwd()): string {
  const named = resolve(cwd, path);
  if (existsSync(named)) {
    const file = realpathSync(named);
    if (!statSync(file).isFile()) throw new Error(`${file} is not a file`);
    return file;
  }
  // moon opens a tab on a file not written yet; a lite page refuses it, a moon window takes it.
  const folder = dirname(named);
  if (!existsSync(folder)) throw new Error(`there is no folder to put ${path} in`);
  return resolve(realpathSync(folder), basename(named));
}

/** moon's `windows_for`. */
export function sortWindowsForFile(file: string, shellWindow: number | null, windows: WindowRecord[]): WindowRecord[] {
  const holds = (window: WindowRecord) => file === window.project_path || file.startsWith(`${window.project_path.replace(/\/+$/, "")}${sep}`);
  return [...windows].sort((a, b) =>
    Number(a.pid !== shellWindow) - Number(b.pid !== shellWindow)
    || Number(!holds(a)) - Number(!holds(b))
    || (holds(a) && holds(b) ? b.project_path.length - a.project_path.length : 0)
    || b.focused_at_unix - a.focused_at_unix);
}

export async function runOpenCommand(args: string[], asksForHelp: boolean, print = (text: string) => void process.stdout.write(text)): Promise<void> {
  if (asksForHelp) return print(describeOpenHelp());
  const request = parseOpenArguments(args);
  const file = resolveFileToOpen(request.path);
  const shellWindow = Number(process.env[WINDOW_ENV]);
  const candidates = sortWindowsForFile(file, Number.isInteger(shellWindow) ? shellWindow : null, listRunningWindows());
  if (!candidates.length) throw new Error(`no ${PROGRAM} or moon window is open on this machine to put ${file} in: start one with \`${PROGRAM}\``);
  const ask: InstanceAsk = { ask: "open_file", path: file, line: request.line, wait: request.wait };
  let refusal: string | null = null;
  for (const window of candidates) {
    let answer;
    try {
      answer = await askMoonProcess(window.pid, ask);
    } catch (error) {
      refusal = `the ${window.program} on ${window.project_path} (process ${window.pid}) did not answer: ${describeError(error)}`;
      continue;
    }
    if (answer.answer === "refused") {
      refusal = answer.reason;
      continue;
    }
    if (answer.answer !== "opened") throw new Error(`the window answered an open with ${JSON.stringify(answer)}`);
    print(`${file}${request.line ? `:${request.line}` : ""} → ${window.program} on ${window.project_path}\n`);
    if (request.wait) await waitUntilTabCloses(window.pid, file);
    return;
  }
  throw new Error(`no window opened ${file}: ${refusal ?? "the ones that were open have closed"}`);
}

/** moon's `wait_until_closed`: ask until the tab is gone, or the window is. */
async function waitUntilTabCloses(pid: number, file: string): Promise<void> {
  for (;;) {
    try {
      const answer = await askMoonProcess(pid, { ask: "still_open", path: file });
      if (answer.answer !== "still_open") return;
    } catch {
      return;
    }
    await new Promise((done) => setTimeout(done, STILL_OPEN_POLL_MS));
  }
}

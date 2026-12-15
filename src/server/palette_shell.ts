// moon's `! line` (palette/shell.rs): a line of shell typed in the palette, run at the repo's
// root with `sh -c` on the PATH the person's login shell has - not in the login shell itself,
// whose profile would print into the box and slow every run. Its own process group, so
// stopping it stops what it started. The page polls what it printed.
//
// A project turns it off with "palette_shell": false in .moontasks.json (moon's name now) or
// .moonreview.json (its name before).

import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ShellRunView } from "../board_types.js";
import { UserError } from "../store/board_file.js";

/** Past this many lines the oldest go: the box shows the newest. */
const LINES_KEPT = 5000;
const PROJECT_FILES = [".moontasks.json", ".moonreview.json"];

interface ShellRun {
  view: ShellRunView;
  child: ChildProcess;
  exited: boolean;
  streamsOpen: number;
}

const shellRuns = new Map<string, ShellRun>();
let loginPath: string | null = null;

/** Whether the project runs `!` lines, which it does until its file says otherwise. */
export function isPaletteShellOn(repoPath: string): boolean {
  for (const name of PROJECT_FILES) {
    const path = join(repoPath, name);
    if (!existsSync(path)) continue;
    try {
      const parsed = JSON.parse(readFileSync(path, "utf8")) as { palette_shell?: unknown };
      if (parsed.palette_shell === false) return false;
    } catch {
      // A file that does not parse turns nothing off.
    }
  }
  return true;
}

/** The PATH of the person's login shell, read once: tools installed through a profile are on it. */
function readLoginShellPath(): string {
  if (loginPath !== null) return loginPath;
  try {
    const shell = process.env.SHELL || "/bin/sh";
    loginPath = execFileSync(shell, ["-lc", 'printf %s "$PATH"'], { encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    loginPath = "";
  }
  if (!loginPath) loginPath = process.env.PATH ?? "/usr/bin:/bin";
  return loginPath;
}

/** Start `line` at the repo's root, in place of any line still running. */
export function startShellLine(repoPath: string, line: string): ShellRunView {
  if (!isPaletteShellOn(repoPath)) throw new UserError("this project turns shell lines off (palette_shell: false)");
  if (!line.trim()) throw new UserError("type a line of shell");
  for (const id of [...shellRuns.keys()]) stopShellRun(id);
  const child = spawn("sh", ["-c", line], {
    cwd: repoPath,
    env: { ...process.env, PATH: readLoginShellPath() },
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });
  const run: ShellRun = { view: { id: randomUUID(), line, busy: true, lines: [] }, child, exited: false, streamsOpen: 2 };
  shellRuns.set(run.view.id, run);
  readShellStream(run, child.stdout, false);
  readShellStream(run, child.stderr, true);
  child.on("error", (error) => {
    run.view.lines.push({ text: error.message, err: true });
    run.exited = true;
    run.streamsOpen = 0;
    run.view.busy = false;
  });
  child.on("exit", () => {
    run.exited = true;
    run.view.busy = run.streamsOpen > 0;
  });
  return { ...run.view, lines: [...run.view.lines] };
}

/** Read one stream line by line into the run, as moon's read_lines does. */
function readShellStream(run: ShellRun, stream: NodeJS.ReadableStream | null, err: boolean): void {
  if (!stream) {
    run.streamsOpen -= 1;
    return;
  }
  let pending = "";
  const pushLine = (text: string) => {
    run.view.lines.push({ text: text.replace(/\r$/, ""), err });
    if (run.view.lines.length > LINES_KEPT) run.view.lines.splice(0, run.view.lines.length - LINES_KEPT);
  };
  stream.setEncoding("utf8");
  stream.on("data", (chunk: string) => {
    const parts = (pending + chunk).split("\n");
    pending = parts.pop() ?? "";
    parts.forEach(pushLine);
  });
  stream.on("end", () => {
    if (pending) pushLine(pending);
    run.streamsOpen -= 1;
    run.view.busy = !run.exited || run.streamsOpen > 0;
  });
}

/** What a run has printed so far. */
export function readShellRun(id: string): ShellRunView {
  const run = shellRuns.get(id);
  if (!run) throw new UserError("that line of shell is gone");
  return { ...run.view, lines: [...run.view.lines] };
}

/** Thrown away: stopped, with whatever it started, if it still runs. */
export function stopShellRun(id: string): void {
  const run = shellRuns.get(id);
  if (!run) return;
  shellRuns.delete(id);
  if (!run.exited && run.child.pid) {
    try {
      process.kill(-run.child.pid, "SIGTERM");
    } catch {
      // Already gone.
    }
  }
}

// What a shell started, so ending it ends that too. Signalling the shell's process group is not
// enough: an interactive shell gives each job a group of its own, and claude runs its commands
// in sessions of their own, so a dev server either one started would go on with nothing attached.

import { execFileSync } from "node:child_process";

export interface ProcessRow {
  pid: number;
  ppid: number;
  pgid: number;
  /** null for a process with no terminal. */
  tty: string | null;
  /** With the pid, tells a process from a later one given the same pid. */
  startedAt: string;
  command: string;
}

/** Every process of the machine; none on Windows, or when `ps` fails. */
export function readProcessTable(): ProcessRow[] {
  if (process.platform === "win32") return [];
  try {
    const text = execFileSync("ps", ["-axo", "pid=,ppid=,pgid=,tty=,lstart=,command="], {
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
      env: { ...process.env, LC_ALL: "C" },
    });
    return parseProcessTable(text);
  } catch {
    return [];
  }
}

export function parseProcessTable(text: string): ProcessRow[] {
  const rows: ProcessRow[] = [];
  for (const line of text.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+\s+\S+\s+\S+\s+\S+\s+\S+)\s+(.*)$/.exec(line);
    if (!match) continue;
    rows.push({
      pid: Number(match[1]),
      ppid: Number(match[2]),
      pgid: Number(match[3]),
      tty: /^\?+$|^-$/.test(match[4]!) ? null : match[4]!,
      startedAt: match[5]!,
      command: match[6]!,
    });
  }
  return rows;
}

/**
 * The shell `rootPid`, everything under it, and what still holds its terminal after its parent
 * left. A board server started detached from it (`moontasks-lite restart`, a project switch) is
 * meant to outlive the shell, so it and its own shells are left out.
 */
export function findProcessesOfShell(rootPid: number, table: ProcessRow[]): ProcessRow[] {
  const root = table.find((row) => row.pid === rootPid);
  if (!root) return [];
  const childrenByParent = new Map<number, ProcessRow[]>();
  for (const row of table) {
    const siblings = childrenByParent.get(row.ppid);
    if (siblings) siblings.push(row);
    else childrenByParent.set(row.ppid, [row]);
  }
  const found = new Map<number, ProcessRow>();
  const pending = [root, ...table.filter((row) => root.tty !== null && row.tty === root.tty)];
  while (pending.length) {
    const row = pending.pop()!;
    if (found.has(row.pid) || row.pid === process.pid || isDetachedBoardServer(row)) continue;
    found.set(row.pid, row);
    pending.push(...(childrenByParent.get(row.pid) ?? []));
  }
  return [...found.values()];
}

/** The rows of `before` still running, and what they have started since. */
export function findSurvivingProcesses(before: ProcessRow[], table: ProcessRow[]): ProcessRow[] {
  const startedAtByPid = new Map(table.map((row) => [row.pid, row.startedAt]));
  const survivors = new Map<number, ProcessRow>();
  for (const row of before) {
    if (startedAtByPid.get(row.pid) !== row.startedAt) continue;
    for (const found of findProcessesOfShell(row.pid, table)) survivors.set(found.pid, found);
  }
  return [...survivors.values()];
}

function isDetachedBoardServer(row: ProcessRow): boolean {
  return row.tty === null && row.pid === row.pgid && /\/server\/cli\.js --repo /.test(row.command);
}

export function sendSignalToProcesses(rows: ProcessRow[], signal: NodeJS.Signals): void {
  for (const { pid } of rows) {
    try {
      process.kill(pid, signal);
    } catch {
      // Gone already.
    }
  }
}

export function isAnyProcessAlive(rows: ProcessRow[]): boolean {
  return rows.some(({ pid }) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  });
}

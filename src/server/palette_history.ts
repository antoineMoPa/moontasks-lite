// moon's palette history (palette_history.rs): what was run from the palette, one list per
// project path, in a file of lite's own - ~/.moontasks-lite/palette-history.json - so moon's
// ~/.moontasks/palette-history.json is never written by lite. Same shape and key as moon's.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { addRecordToHistory, type HistoryEntry, type HistoryRecord, type HistoryThing } from "../board_types.js";

/** The project's path → its entries, oldest first. */
type HistoryFile = Record<string, HistoryEntry[]>;

/** lite's own folder; MOONTASKS_LITE_HOME moves it (tests, demos). */
export function describeHistoryFilePath(): string {
  const base = process.env.MOONTASKS_LITE_HOME ?? join(homedir(), ".moontasks-lite");
  return join(base, "palette-history.json");
}

/** The history of the project at `repoPath`, without the files no longer in their repo. */
export function readProjectHistory(repoPath: string, path = describeHistoryFilePath()): HistoryEntry[] {
  return (readHistoryFile(path)[repoPath] ?? []).filter(isEntryStillOnDisk);
}

/** Add one record to the project's history; the files no longer there go with it. */
export function recordInProjectHistory(repoPath: string, record: HistoryRecord, path = describeHistoryFilePath()): void {
  const file = readHistoryFile(path);
  const history = (file[repoPath] ?? []).filter(isEntryStillOnDisk);
  file[repoPath] = addRecordToHistory(history, record);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(file, null, 2)}\n`);
}

/** Whether what an entry opens is still there: a file or a line is gone with its file. */
function isEntryStillOnDisk(entry: HistoryEntry): boolean {
  const thing = entry.thing;
  if (thing.kind === "file" || thing.kind === "line") return existsSync(resolve(thing.repo_path, thing.file_path));
  return true;
}

/** No file yet reads as no history; one that is there has to parse, or a write would lose every other project's. */
function readHistoryFile(path: string): HistoryFile {
  if (!existsSync(path)) return {};
  const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error(`${path} is not a history file`);
  return parsed as HistoryFile;
}

/** A record from the page, checked field by field: the file is shared by every project. */
export function parseHistoryRecord(value: unknown): HistoryRecord | null {
  if (typeof value !== "object" || value === null) return null;
  const { entry, gone } = value as { entry?: unknown; gone?: unknown };
  if (typeof entry !== "object" || entry === null) return null;
  const { thing, ran_at_unix: ranAt } = entry as { thing?: unknown; ran_at_unix?: unknown };
  const parsedThing = parseHistoryThing(thing);
  if (!parsedThing || typeof ranAt !== "number") return null;
  const goneThings = Array.isArray(gone) ? gone.map(parseHistoryThing).filter((one): one is HistoryThing => one !== null) : [];
  return { entry: { thing: parsedThing, ran_at_unix: Math.floor(ranAt) }, gone: goneThings };
}

function parseHistoryThing(value: unknown): HistoryThing | null {
  if (typeof value !== "object" || value === null) return null;
  const thing = value as Record<string, unknown>;
  const text = (key: string) => (typeof thing[key] === "string" ? (thing[key] as string) : null);
  switch (thing.kind) {
    case "command": {
      const [action, title, description] = [text("action"), text("title"), text("description")];
      return action !== null && title !== null && description !== null ? { kind: "command", action, title, description } : null;
    }
    case "file": {
      const [repoPath, filePath] = [text("repo_path"), text("file_path")];
      return repoPath !== null && filePath !== null ? { kind: "file", repo_path: repoPath, file_path: filePath } : null;
    }
    case "line": {
      const [repoPath, filePath, lineText] = [text("repo_path"), text("file_path"), text("text")];
      const lineNumber = thing.line_number;
      if (repoPath === null || filePath === null || lineText === null || typeof lineNumber !== "number") return null;
      return { kind: "line", repo_path: repoPath, file_path: filePath, line_number: lineNumber, text: lineText };
    }
    case "shell": {
      const line = text("line");
      return line !== null ? { kind: "shell", line } : null;
    }
    case "quick_task": {
      const [taskId, title] = [text("task_id"), text("title")];
      const agent = thing.agent;
      if (taskId === null || title === null || (agent !== "claude" && agent !== "codex")) return null;
      return { kind: "quick_task", task_id: taskId, title, agent };
    }
    default:
      return null;
  }
}

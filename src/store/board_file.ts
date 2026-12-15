// The `.moontasks` folder itself and its board.json: the columns, left to right.

import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import type { BoardColumn, BoardConfig, ColumnSort } from "../board_types.js";

export const TASKS_DIR_NAME = ".moontasks";
export const REVIEW_STATUS_FOLDERS = ["requested", "committed", "pushed", "deployed"] as const;

const BOARD_FILE_NAME = "board.json";

/** Same text moon writes: the board ignores itself until someone deletes this file. */
const TASKS_GITIGNORE = `# Written by moon when it created this board.
#
# A task folder holds running state - shells, agent sessions, scratch files - so by default
# none of it is committed and none of it shows up in \`git status\`.
#
# Delete this file to share the board with the rest of the team.
*
`;

export const DEFAULT_COLUMNS: BoardColumn[] = [
  { id: "todo", label: "TODO", marks_a_days_work: true },
  { id: "in_progress", label: "IN PROGRESS" },
  { id: "done", label: "DONE", arrivals: "top" },
];

export function findTasksRoot(repoPath: string): string {
  return join(repoPath, TASKS_DIR_NAME);
}

/** Make `.moontasks/` with its .gitignore and review folders, once, the way moon does. */
export function ensureTasksRoot(repoPath: string): string {
  const root = findTasksRoot(repoPath);
  if (existsSync(root)) return root;
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, ".gitignore"), TASKS_GITIGNORE);
  for (const status of REVIEW_STATUS_FOLDERS) {
    mkdirSync(join(root, "reviews", status), { recursive: true });
  }
  return root;
}

/** board.json, or moon's three default columns when the file is absent or broken. */
export function readBoardConfig(repoPath: string): BoardConfig {
  const path = join(findTasksRoot(repoPath), BOARD_FILE_NAME);
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
    if (isBoardConfig(parsed) && parsed.columns.length > 0) return parsed;
  } catch {
    // Missing or unreadable: a board that draws beats an error, as in moon.
  }
  return { columns: DEFAULT_COLUMNS.map((column) => ({ ...column })) };
}

export function writeBoardConfig(repoPath: string, config: BoardConfig): void {
  ensureTasksRoot(repoPath);
  writeJsonAtomically(join(findTasksRoot(repoPath), BOARD_FILE_NAME), config);
}

/** Add a column at `at` (columns to its left), or at the right-hand end. */
export function addColumnToBoard(repoPath: string, label: string, at?: number): BoardColumn {
  const config = readBoardConfig(repoPath);
  const trimmed = label.trim();
  if (!trimmed) throw new UserError("a column needs a name");
  const id = createUniqueColumnId(trimmed, config.columns);
  const column: BoardColumn = { id, label: trimmed };
  const index = at === undefined ? config.columns.length : Math.max(0, Math.min(Math.floor(at), config.columns.length));
  config.columns.splice(index, 0, column);
  writeBoardConfig(repoPath, config);
  return column;
}

export function renameColumnOnBoard(repoPath: string, columnId: string, label: string): void {
  const config = readBoardConfig(repoPath);
  const column = config.columns.find((candidate) => candidate.id === columnId);
  if (!column) throw new UserError(`the board has no ${columnId} column`);
  if (!label.trim()) throw new UserError("a column needs a name");
  column.label = label.trim();
  writeBoardConfig(repoPath, config);
}

/** The order a column keeps by itself; null puts back the order cards were dragged into. */
export function setColumnSortOnBoard(repoPath: string, columnId: string, sort: ColumnSort | null): void {
  const config = readBoardConfig(repoPath);
  const column = config.columns.find((candidate) => candidate.id === columnId);
  if (!column) throw new UserError(`the board has no ${columnId} column`);
  if (sort) column.sort = sort;
  else delete column.sort;
  writeBoardConfig(repoPath, config);
}

export function reorderBoardColumns(repoPath: string, orderedIds: string[]): void {
  const config = readBoardConfig(repoPath);
  const byId = new Map(config.columns.map((column) => [column.id, column]));
  if (orderedIds.length !== byId.size || !orderedIds.every((id) => byId.has(id))) {
    throw new UserError("the new order must name every column once");
  }
  config.columns = orderedIds.map((id) => byId.get(id)!);
  writeBoardConfig(repoPath, config);
}

/** Remove a column; the caller checks it holds no cards first. */
export function removeColumnFromBoard(repoPath: string, columnId: string): void {
  const config = readBoardConfig(repoPath);
  config.columns = config.columns.filter((column) => column.id !== columnId);
  if (config.columns.length === 0) throw new UserError("a board needs at least one column");
  writeBoardConfig(repoPath, config);
}

function createUniqueColumnId(label: string, columns: BoardColumn[]): string {
  const base = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "column";
  let id = base;
  for (let suffix = 2; columns.some((column) => column.id === id); suffix += 1) {
    id = `${base}_${suffix}`;
  }
  return id;
}

function isBoardConfig(value: unknown): value is BoardConfig {
  if (typeof value !== "object" || value === null) return false;
  const columns = (value as { columns?: unknown }).columns;
  return (
    Array.isArray(columns) &&
    columns.every(
      (column) =>
        typeof column === "object" &&
        column !== null &&
        typeof (column as BoardColumn).id === "string" &&
        typeof (column as BoardColumn).label === "string",
    )
  );
}

/** Write through a temporary file so moon never reads half a file. */
export function writeJsonAtomically(path: string, value: unknown): void {
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(temporary, path);
}

/** A mistake the person can fix; the server answers it with 400 and its message. */
export class UserError extends Error {}

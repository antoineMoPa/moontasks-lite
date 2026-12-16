// The task folders under `.moontasks/`: listing, creating, renaming and moving cards.

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ColumnEnd, TaskMetadata } from "../board_types.js";
import { ensureTasksRoot, findTasksRoot, readBoardConfig, UserError } from "./board_file.js";
import {
  findTaskDir,
  normalizeTag,
  nowUnix,
  isTaskIdValid,
  readTaskMetadata,
  updateTaskMetadata,
  writeTaskMetadata,
} from "./task_metadata.js";

export const NOTES_FILE_NAME = "notes.md";
export const DELETED_TASKS_DIR_NAME = ".deleted";

export interface StoredTask {
  id: string;
  metadata: TaskMetadata;
}

/** moon's slug: lower case words joined by dashes, cut near 40 characters. */
export function slugOfTitle(title: string): string {
  let slug = "";
  let pendingDash = false;
  for (const character of title) {
    if (/[\p{L}\p{N}]/u.test(character)) {
      if (pendingDash && slug) slug += "-";
      pendingDash = false;
      slug += character.toLowerCase();
      if (slug.length >= 40) break;
    } else {
      pendingDash = true;
    }
  }
  return slug || "task";
}

/** Every card on a column: folders with a metadata.json and a status, shown today or before. */
export function listCardTasks(repoPath: string): StoredTask[] {
  const root = findTasksRoot(repoPath);
  if (!existsSync(root)) return [];
  const today = new Date().toISOString().slice(0, 10);
  const tasks: StoredTask[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !isTaskIdValid(entry.name)) continue;
    const metadata = readTaskMetadata(repoPath, entry.name);
    if (!metadata || typeof metadata.status !== "string") continue;
    if (metadata.appears_on && metadata.appears_on > today) continue;
    tasks.push({ id: entry.name, metadata });
  }
  return tasks;
}

/** Cards of one column in board order: position, then creation time. */
export function sortColumnTasks(tasks: StoredTask[], columnId: string): StoredTask[] {
  return tasks
    .filter((task) => task.metadata.status === columnId)
    .sort(
      (a, b) =>
        (a.metadata.position ?? 0) - (b.metadata.position ?? 0) ||
        a.metadata.created_at_unix - b.metadata.created_at_unix,
    );
}

export function createTaskFolder(
  repoPath: string,
  title: string,
  columnId: string,
  end: ColumnEnd,
): string {
  const trimmed = title.trim();
  if (!trimmed) throw new UserError("a task needs a title");
  if (!readBoardConfig(repoPath).columns.some((column) => column.id === columnId)) {
    throw new UserError(`the board has no ${columnId} column`);
  }
  ensureTasksRoot(repoPath);
  const taskId = `${slugOfTitle(trimmed)}-${randomUUID()}`;
  const columnTasks = sortColumnTasks(listCardTasks(repoPath), columnId);
  const now = nowUnix();
  mkdirSync(findTaskDir(repoPath, taskId), { recursive: true });
  writeTaskMetadata(repoPath, taskId, {
    title: trimmed,
    status: columnId,
    created_at_unix: now,
    entered_column_at_unix: now,
    position: end === "top" ? 0 : columnTasks.length,
    resources: [],
  });
  writeFileSync(join(findTaskDir(repoPath, taskId), NOTES_FILE_NAME), "");
  if (end === "top") renumberColumnTasks(repoPath, [taskId, ...columnTasks.map((task) => task.id)]);
  return taskId;
}

/** The board's own task (moon's create_board_task): on no column, its runs listed above them. */
export const BOARD_TASK_ID = "board-task";
export const BOARD_TASK_TITLE = "board";

export function ensureBoardTask(repoPath: string): void {
  if (readTaskMetadata(repoPath, BOARD_TASK_ID)) return;
  ensureTasksRoot(repoPath);
  mkdirSync(findTaskDir(repoPath, BOARD_TASK_ID), { recursive: true });
  writeTaskMetadata(repoPath, BOARD_TASK_ID, { title: BOARD_TASK_TITLE, created_at_unix: nowUnix(), position: 0, resources: [] });
  const notes = join(findTaskDir(repoPath, BOARD_TASK_ID), NOTES_FILE_NAME);
  if (!existsSync(notes)) writeFileSync(notes, "");
}

export function renameTask(repoPath: string, taskId: string, title: string): void {
  if (!title.trim()) throw new UserError("a task needs a title");
  updateTaskMetadata(repoPath, taskId, (metadata) => {
    metadata.title = title.trim();
  });
}

export function setTaskTags(repoPath: string, taskId: string, tags: string[]): void {
  const normalized = [...new Set(tags.map(normalizeTag).filter((tag): tag is string => !!tag))];
  updateTaskMetadata(repoPath, taskId, (metadata) => {
    if (normalized.length) metadata.tags = normalized;
    else delete metadata.tags;
  });
}

/**
 * Put a card at `index` of a column and renumber that column from zero. A card arriving from
 * another column goes to the end the column asks for (DONE: the top), as in moon. A person's
 * move (`byPerson`) starts the card's hook runs in a row again.
 */
export function moveTaskToColumn(
  repoPath: string,
  taskId: string,
  columnId: string,
  index: number,
  byPerson = false,
): void {
  moveTasksToColumn(repoPath, [taskId], columnId, index, byPerson);
}

/**
 * Put several cards down as one run at `index` of a column, in the order the board had them,
 * as moon's drag of marked cards does. `index` counts the column without the moved cards. The
 * run goes to the column's arrival end when any of its cards arrives from another column.
 */
export function moveTasksToColumn(
  repoPath: string,
  taskIds: string[],
  columnId: string,
  index: number,
  byPerson = false,
): void {
  const board = readBoardConfig(repoPath);
  const column = board.columns.find((candidate) => candidate.id === columnId);
  if (!column) throw new UserError(`the board has no ${columnId} column`);
  const all = listCardTasks(repoPath);
  const moving = sortTasksInBoardOrder(all, board.columns.map((candidate) => candidate.id))
    .filter((task) => taskIds.includes(task.id));
  const missing = taskIds.find((id) => !moving.some((task) => task.id === id));
  if (missing) throw new UserError(`no task ${missing}`);
  const movingIds = moving.map((task) => task.id);
  const others = sortColumnTasks(all, columnId)
    .map((task) => task.id)
    .filter((id) => !movingIds.includes(id));
  const arrives = moving.some((task) => task.metadata.status !== columnId);
  let at = Math.max(0, Math.min(index, others.length));
  if (arrives && column.arrivals === "top") at = 0;
  if (arrives && column.arrivals === "bottom") at = others.length;
  others.splice(at, 0, ...movingIds);
  for (const task of moving) {
    const arrivesHere = task.metadata.status !== columnId;
    if (!arrivesHere && !(byPerson && task.metadata.hook_runs_in_a_row)) continue;
    updateTaskMetadata(repoPath, task.id, (metadata) => {
      if (byPerson) delete metadata.hook_runs_in_a_row;
      if (!arrivesHere) return;
      metadata.status = columnId;
      metadata.entered_column_at_unix = nowUnix();
    });
  }
  renumberColumnTasks(repoPath, others);
}

/** Cards column by column, left to right, each column in its own order. */
function sortTasksInBoardOrder(tasks: StoredTask[], columnIds: string[]): StoredTask[] {
  return columnIds.flatMap((columnId) => sortColumnTasks(tasks, columnId));
}

function renumberColumnTasks(repoPath: string, orderedIds: string[]): void {
  orderedIds.forEach((id, position) => {
    const metadata = readTaskMetadata(repoPath, id);
    if (metadata && metadata.position !== position) {
      metadata.position = position;
      writeTaskMetadata(repoPath, id, metadata);
    }
  });
}

export function readTaskNotes(repoPath: string, taskId: string): string {
  const path = join(findTaskDir(repoPath, taskId), NOTES_FILE_NAME);
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

export function writeTaskNotes(repoPath: string, taskId: string, notes: string): void {
  if (!readTaskMetadata(repoPath, taskId)) throw new UserError(`no task ${taskId}`);
  writeFileSync(join(findTaskDir(repoPath, taskId), NOTES_FILE_NAME), notes);
}

export function countColumnTasks(repoPath: string, columnId: string): number {
  return listCardTasks(repoPath).filter((task) => task.metadata.status === columnId).length;
}

/**
 * Take a task off the board without losing it, as moon does: its folder moves under
 * `.moontasks/.deleted/` with the name it had, and moving it back brings the card back.
 */
export function moveTaskFolderToDeleted(repoPath: string, taskId: string): void {
  if (!readTaskMetadata(repoPath, taskId)) throw new UserError(`no task ${taskId}`);
  const deletedRoot = join(findTasksRoot(repoPath), DELETED_TASKS_DIR_NAME);
  mkdirSync(deletedRoot, { recursive: true });
  const keptAt = join(deletedRoot, taskId);
  // A task id ends in a uuid: a folder already there is this task, put back and deleted again.
  if (existsSync(keptAt)) throw new UserError(`${keptAt} is already there`);
  renameSync(findTaskDir(repoPath, taskId), keptAt);
}

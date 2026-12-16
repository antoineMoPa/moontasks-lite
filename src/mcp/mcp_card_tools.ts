// The tools that read and change the cards: the list, one task read whole, a card made, and a
// card changed. A port of moon's crates/moon_core/src/cli/mcp/card_tools.rs. What comes back
// is short text an agent reads; a task is said by its handle.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { BoardColumn, TaskMetadata, TaskResource } from "../board_types.js";
import { DONE_COLUMN_ID } from "../server/board_snapshot.js";
import { readBoardConfig, UserError } from "../store/board_file.js";
import { isColumnSort, sortColumnCards } from "../store/column_sort.js";
import { listReviews } from "../store/reviews.js";
import { ATTACHMENTS_FILE_NAME } from "../store/task_files.js";
import {
  createTaskFolder,
  moveTaskToColumn,
  readTaskNotes,
  renameTask,
  setTaskTags,
  writeTaskNotes,
} from "../store/task_folders.js";
import { findTaskDir, normalizeTag, readTaskMetadata, updateTaskMetadata } from "../store/task_metadata.js";
import { isProcessAlive } from "../wire/instance_socket.js";
import { describeHandleOf } from "../wire/wire_handles.js";
import { HANDLE_MARK, type McpBoard, type NamedTask } from "./mcp_board.js";

/** How many cards of a column are listed when nobody says. */
const CARDS_LISTED_OF_A_COLUMN = 50;

/** moon's own files in a task folder: not documents the task is about. */
const NOT_LISTED = new Set([
  "metadata.json",
  "brief.md",
  "notes.md",
  ATTACHMENTS_FILE_NAME,
  "attach_files.md",
  "request_review.md",
  "coordination.md",
  "Coordination.md",
  "tracker_link.md",
]);

export interface ListedTasks {
  column?: string;
  tag?: string;
  matching?: string;
  limit?: number;
}

export interface CreatedTask {
  title: string;
  column?: string;
  tags?: string[];
  notes?: string;
  appears_on?: string;
}

export interface UpdatedTask {
  task?: string;
  title?: string;
  column?: string;
  tags?: string[];
  add_tags?: string[];
  remove_tags?: string[];
  notes?: string;
  append_notes?: string;
  tracker_url?: string;
}

interface ColumnCard {
  id: string;
  metadata: TaskMetadata;
}

/**
 * Every column by the name it is shown under, and under each its cards from the top. The
 * finished column is counted rather than listed, unless it is asked for or the list is narrowed.
 */
export function listTasks(board: McpBoard, listed: ListedTasks): string {
  const folders = board.listTaskFolders();
  const columns = readBoardConfig(board.repoPath).columns;
  const onlyColumn = listed.column === undefined ? null : findColumnCalled(columns, listed.column).id;
  const tag = listed.tag === undefined ? null : normalizeTag(listed.tag);
  const matching = listed.matching?.toLowerCase() ?? null;
  const isNarrowed = tag !== null || matching !== null;
  const limit = Math.max(1, listed.limit ?? CARDS_LISTED_OF_A_COLUMN);
  const today = describeToday();
  const allCards = readAllCards(board.repoPath, folders);

  let text = "";
  for (const column of columns) {
    if (onlyColumn !== null && onlyColumn !== column.id) continue;
    const cards = arrangeColumnCards(column, allCards)
      .filter((card) => tag === null || (card.metadata.tags ?? []).includes(tag))
      .filter((card) => matching === null || card.metadata.title.toLowerCase().includes(matching));
    const isOnlyCounted = column.id === DONE_COLUMN_ID && onlyColumn === null && !isNarrowed;
    if (isOnlyCounted && cards.length) {
      text += `${column.label}  (${countCards(cards.length)}, not listed: ask for column ${JSON.stringify(column.label)})\n`;
      continue;
    }
    text += `${column.label}\n`;
    for (const card of cards.slice(0, limit)) text += describeCardLine(card, folders, today);
    if (cards.length > limit) {
      text += `  ... and ${countCards(cards.length - limit)} more: narrow the list with \`tag\` or \`matching\`, or raise \`limit\`\n`;
    }
  }
  return text;
}

/** Everything written on one task, the notes last since they are the long part. */
export function readTask(board: McpBoard, task: string | undefined): string {
  const named = board.resolveTaskNamed(task);
  const metadata = requireTaskMetadata(board, named);
  const columns = readBoardConfig(board.repoPath).columns;
  const column = metadata.status === undefined
    ? "none: this is the board's own task"
    : (columns.find((candidate) => candidate.id === metadata.status)?.label ?? metadata.status);
  let text = `${HANDLE_MARK}${named.handle}  ${metadata.title}\ncolumn: ${column}\n`;
  if (metadata.tags?.length) text += `tags: ${metadata.tags.join(", ")}\n`;
  if (metadata.remote_task_tracker_url) text += `tracker: ${metadata.remote_task_tracker_url}\n`;
  if (metadata.appears_on) text += `appears on: ${metadata.appears_on}\n`;
  const folder = findTaskDir(board.repoPath, named.id);
  text += `folder: ${folder}\n`;

  const running = findRunningAgentRuns(metadata).map((resource) => resource.name ?? resource.terminal_id!);
  if (running.length) text += `agents running: ${running.join(", ")}\n`;
  const attached = readAttachmentLines(folder);
  if (attached.length) text += `attachments: ${attached.join(", ")}\n`;
  const files = listFolderFiles(folder, attached);
  if (files.length) text += `files: ${files.join(", ")}\n`;
  const reviews = listReviews(board.repoPath)
    .filter((review) => review.task === named.id)
    .map((review) => `${review.status}/${review.fileName.replace(/\.md$/, "")}`);
  if (reviews.length) text += `reviews: ${reviews.join(", ")}\n`;

  const notes = readTaskNotes(board.repoPath, named.id);
  text += notes.trim() ? `\nnotes:\n${notes.trimEnd()}\n` : "\nnotes: none\n";
  return text;
}

/** Make a card and say its handle and its folder, which is what an agent works from. */
/** Make the card; what is said back, and its id for what is done to it next. */
export function createTask(board: McpBoard, created: CreatedTask): { taskId: string; said: string } {
  const title = created.title.trim();
  if (!title) throw new UserError("a task needs a title");
  const columns = readBoardConfig(board.repoPath).columns;
  const column = created.column === undefined ? columns[0] : findColumnCalled(columns, created.column);
  if (!column) throw new UserError("the board has no columns to put a card in");
  const day = created.appears_on === undefined ? null : requireDay(created.appears_on);

  const taskId = createTaskFolder(board.repoPath, title, column.id, "top");
  if (day) updateTaskMetadata(board.repoPath, taskId, (metadata) => (metadata.appears_on = day));
  if (created.tags?.length) setTaskTags(board.repoPath, taskId, created.tags);
  if (created.notes) writeTaskNotes(board.repoPath, taskId, created.notes);
  const handle = describeHandleOf(taskId, board.listTaskFolders());
  return { taskId, said: `made ${HANDLE_MARK}${handle} in ${column.label}\nfolder: ${findTaskDir(board.repoPath, taskId)}\n` };
}

/** Change what a call asked to have changed, and say each thing done. The move comes last. */
export function updateTask(board: McpBoard, updated: UpdatedTask): string {
  const repoPath = board.repoPath;
  if (updated.notes !== undefined && updated.append_notes !== undefined) {
    throw new UserError("`notes` replaces the notes and `append_notes` adds to them: ask for one");
  }
  const named = board.resolveTaskNamed(updated.task);
  requireTaskMetadata(board, named);
  const handle = `${HANDLE_MARK}${named.handle}`;
  let done = "";

  if (updated.title !== undefined) {
    renameTask(repoPath, named.id, updated.title);
    done += `renamed ${handle} to ${JSON.stringify(updated.title.trim())}\n`;
  }
  const tags = collectTagsAskedFor(board, named, updated);
  if (tags !== null) {
    setTaskTags(repoPath, named.id, tags);
    const now = readTaskMetadata(repoPath, named.id)?.tags ?? [];
    done += now.length ? `${handle} is tagged ${now.join(", ")}\n` : `${handle} has no tags\n`;
  }
  if (updated.notes !== undefined) {
    writeTaskNotes(repoPath, named.id, updated.notes);
    done += `wrote the notes of ${handle}\n`;
  }
  if (updated.append_notes !== undefined) {
    appendTaskNotes(repoPath, named.id, updated.append_notes);
    done += `added to the notes of ${handle}\n`;
  }
  if (updated.tracker_url !== undefined) {
    const url = updated.tracker_url.trim();
    if (url && !/^https?:\/\//.test(url)) {
      throw new UserError(`a tracker link starts with https:// or http://, and \`${url}\` does not`);
    }
    updateTaskMetadata(repoPath, named.id, (metadata) => (metadata.remote_task_tracker_url = url));
    done += url ? `linked ${handle} to ${url}\n` : `took the tracker link off ${handle}\n`;
  }
  if (updated.column !== undefined) done += moveCardOfTask(board, named, updated.column);

  if (!done) throw new UserError(`nothing to change on ${handle}: name a title, a column, tags, notes or a tracker_url`);
  return done;
}

/** moon's column_called: the column the board shows under this name, letter for letter. */
export function findColumnCalled(columns: BoardColumn[], name: string): BoardColumn {
  const called = columns.filter((column) => column.label === name);
  if (called.length === 1) return called[0]!;
  if (!called.length) {
    throw new UserError(`${JSON.stringify(name)} is no column of this board: its columns are ${columns.map((column) => column.label).join(", ")}`);
  }
  throw new UserError(`${called.length} columns of this board are called ${JSON.stringify(name)}, so the name does not say which`);
}

/** moon's move_card_of_task: to the bottom of the column, or where the column takes arrivals. */
function moveCardOfTask(board: McpBoard, named: NamedTask, columnName: string): string {
  const column = findColumnCalled(readBoardConfig(board.repoPath).columns, columnName);
  if (readTaskMetadata(board.repoPath, named.id)?.status === column.id) return `@${named.handle} is already in ${column.label}\n`;
  moveTaskToColumn(board.repoPath, named.id, column.id, Number.MAX_SAFE_INTEGER);
  return `moved @${named.handle} to ${column.label}\n`;
}

function collectTagsAskedFor(board: McpBoard, named: NamedTask, updated: UpdatedTask): string[] | null {
  if (updated.tags === undefined && !updated.add_tags?.length && !updated.remove_tags?.length) return null;
  const tags = [...(updated.tags ?? readTaskMetadata(board.repoPath, named.id)?.tags ?? []), ...(updated.add_tags ?? [])];
  const removed = new Set((updated.remove_tags ?? []).map(normalizeTag).filter((tag): tag is string => tag !== null));
  return tags.map(normalizeTag).filter((tag): tag is string => tag !== null && !removed.has(tag));
}

/** moon's append_notes_in_repo: the text on a line of its own under what is there. */
function appendTaskNotes(repoPath: string, taskId: string, text: string): void {
  let notes = readTaskNotes(repoPath, taskId);
  if (notes && !notes.endsWith("\n")) notes += "\n";
  notes += text;
  if (!notes.endsWith("\n")) notes += "\n";
  writeTaskNotes(repoPath, taskId, notes);
}

function requireTaskMetadata(board: McpBoard, named: NamedTask): TaskMetadata {
  const metadata = readTaskMetadata(board.repoPath, named.id);
  if (!metadata) throw new UserError(`${HANDLE_MARK}${named.handle} has no readable metadata.json`);
  return metadata;
}

/** Every card on a column, appearing later or not: the list says when it appears. */
function readAllCards(repoPath: string, folders: string[]): ColumnCard[] {
  return folders
    .map((id) => ({ id, metadata: readTaskMetadata(repoPath, id) }))
    .filter((card): card is ColumnCard => card.metadata !== null && typeof card.metadata.status === "string");
}

function arrangeColumnCards(column: BoardColumn, cards: ColumnCard[]): ColumnCard[] {
  const inColumn = cards
    .filter((card) => card.metadata.status === column.id)
    .sort((a, b) => (a.metadata.position ?? 0) - (b.metadata.position ?? 0) || a.metadata.created_at_unix - b.metadata.created_at_unix);
  if (!isColumnSort(column.sort)) return inColumn;
  const sortable = inColumn.map((card) => ({ card, title: card.metadata.title, createdAtUnix: card.metadata.created_at_unix }));
  return sortColumnCards(column.sort, sortable).map(({ card }) => card);
}

/** One card of the list: `  @fix-the-races  Fix the races  #bug  (agent running)`. */
function describeCardLine(card: ColumnCard, folders: string[], today: string): string {
  let line = `  ${HANDLE_MARK}${describeHandleOf(card.id, folders)}  ${card.metadata.title}`;
  for (const tag of card.metadata.tags ?? []) line += `  #${tag}`;
  if (findRunningAgentRuns(card.metadata).length) line += "  (agent running)";
  if (card.metadata.appears_on && card.metadata.appears_on > today) line += `  (appears on ${card.metadata.appears_on})`;
  return `${line}\n`;
}

/** moon's running_agents: agent runs whose shell a live process still holds. */
function findRunningAgentRuns(metadata: TaskMetadata): TaskResource[] {
  return (metadata.resources ?? []).filter(
    (resource) => resource.kind === "agent" && !!resource.terminal_id && !!resource.terminal_owner && isProcessAlive(resource.terminal_owner),
  );
}

function countCards(count: number): string {
  return count === 1 ? "1 card" : `${count} cards`;
}

/** The day on this machine's clock: `2026-11-02`. */
function describeToday(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function requireDay(day: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  const date = match ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))) : null;
  if (!date || date.toISOString().slice(0, 10) !== day) throw new UserError(`${JSON.stringify(day)} is no day: a day is written like 2026-11-02`);
  return day;
}

function readAttachmentLines(taskDir: string): string[] {
  const path = join(taskDir, ATTACHMENTS_FILE_NAME);
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8").split("\n").map((line) => line.trim()).filter(Boolean);
}

function listFolderFiles(taskDir: string, attached: string[]): string[] {
  if (!existsSync(taskDir)) return [];
  return readdirSync(taskDir)
    .filter((name) => !name.startsWith(".") && !NOT_LISTED.has(name) && !attached.includes(name))
    .filter((name) => {
      try {
        return statSync(join(taskDir, name)).isFile();
      } catch {
        return false;
      }
    })
    .sort();
}

// The whole board as the browser draws it, read fresh from disk on every request.

import { basename } from "node:path";
import { HOOK_RUNS_IN_A_ROW_CAP, type BoardColumn, type BoardTaskView, type BoardView, type TaskCardView } from "../board_types.js";
import { isColumnSort, sortColumnCards } from "../store/column_sort.js";
import type { AgentRuns } from "../agents/agent_runs.js";
import { readBoardConfig } from "../store/board_file.js";
import { readBoardLanes } from "../store/board_lanes.js";
import { findLaneOfTask } from "../lanes.js";
import { listReviews } from "../store/reviews.js";
import { findPullRequestUrl, readRemoteWebUrl } from "../review/review_links.js";
import { BOARD_TASK_ID, listCardTasks, readTaskNotes } from "../store/task_folders.js";
import { readTaskMetadata } from "../store/task_metadata.js";
import { readBoardHooks } from "../hooks/hook_store.js";
import { listTaskFiles } from "../store/task_files.js";

const NOTES_PREVIEW_CHARS = 240;
/** moon pins its one automatic rule to this column id: a card here lets go of its shells. */
export const DONE_COLUMN_ID = "done";

export function readBoardSnapshot(repoPath: string, runs: AgentRuns): BoardView {
  const board = readBoardConfig(repoPath);
  const lanes = readBoardLanes(board);
  const columnIds = new Set(board.columns.map((column) => column.id));
  const reviews = listReviews(repoPath);
  const tasks = listCardTasks(repoPath)
    .filter((task) => columnIds.has(task.metadata.status!))
    .map(({ id, metadata }) => ({
      id,
      title: metadata.title,
      column: metadata.status!,
      lane: findLaneOfTask(metadata.lane, lanes),
      position: metadata.position ?? 0,
      tags: metadata.tags ?? [],
      notesPreview: readTaskNotes(repoPath, id).trim().slice(0, NOTES_PREVIEW_CHARS),
      enteredColumnAtUnix: metadata.entered_column_at_unix ?? null,
      runs: runs.describeTaskRuns(metadata.resources ?? []),
      files: listTaskFiles(repoPath, id, metadata),
      // A card in DONE asks for no review: its rows go, and come back if it moves out (moon).
      reviews: reviews
        .filter((review) => review.task === id && metadata.status !== DONE_COLUMN_ID)
        .map(({ task: _task, body: _body, ...review }) => {
          const prUrl = findPullRequestUrl(repoPath, review);
          return prUrl ? { ...review, prUrl } : review;
        }),
      trackerUrl: metadata.remote_task_tracker_url ?? "",
      hooksStopped: (metadata.hook_runs_in_a_row ?? 0) >= HOOK_RUNS_IN_A_ROW_CAP,
      createdAtUnix: metadata.created_at_unix,
    }))
    .sort((a, b) => a.position - b.position || a.createdAtUnix - b.createdAtUnix);
  return {
    repoName: basename(repoPath),
    repoPath,
    repoWebUrl: readRemoteWebUrl(repoPath),
    columns: board.columns,
    lanes,
    tasks: arrangeSortedColumns(board.columns, tasks),
    boardTask: readBoardTask(repoPath, runs),
    hooks: readBoardHooks(repoPath),
  };
}

/** The board's own task, once something has made it (a schedule, or moon). */
function readBoardTask(repoPath: string, runs: AgentRuns): BoardTaskView | null {
  const metadata = readTaskMetadata(repoPath, BOARD_TASK_ID);
  if (!metadata) return null;
  return { id: BOARD_TASK_ID, title: metadata.title, runs: runs.describeTaskRuns(metadata.resources ?? []) };
}

/** A sorted column lists its cards in its own order; the others keep their dragged order. */
function arrangeSortedColumns<Card extends TaskCardView & { createdAtUnix: number }>(
  columns: BoardColumn[],
  tasks: Card[],
): TaskCardView[] {
  const arranged = [...tasks];
  for (const column of columns) {
    if (!isColumnSort(column.sort)) continue;
    const slots = arranged.flatMap((task, index) => (task.column === column.id ? [index] : []));
    const sorted = sortColumnCards(column.sort, slots.map((index) => arranged[index]!));
    slots.forEach((slot, index) => (arranged[slot] = sorted[index]!));
  }
  return arranged.map(({ createdAtUnix: _created, ...card }) => card);
}

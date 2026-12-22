// How many runs a hook keeps: its PAST SESSIONS list holds the most recently used ones, and the
// older ones leave their task's metadata.json together with what they printed.

import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { AgentRuns } from "../agents/agent_runs.js";
import type { TaskResource } from "../board_types.js";
import { BOARD_TASK_ID, listCardTasks } from "../store/task_folders.js";
import { readTaskMetadata, updateTaskMetadata } from "../store/task_metadata.js";
import { findOutputsDir, listKeptRuns } from "./hook_store.js";

export const RUNS_KEPT_PER_HOOK = 32;

interface HookRunRecord {
  id: string;
  /** The task whose metadata.json records it; null for a run only `outputs/` keeps. */
  taskId: string | null;
  usedAt: number;
  ended: boolean;
}

/** Forget the least recently used runs of the hook called `label`. A run still going always stays. */
export function forgetOldRunsOfHook(repoPath: string, runs: Pick<AgentRuns, "describeRunState">, label: string): void {
  const forgotten = listRunsOfHook(repoPath, runs, label)
    .sort((a, b) => Number(a.ended) - Number(b.ended) || b.usedAt - a.usedAt)
    .slice(RUNS_KEPT_PER_HOOK)
    .filter((run) => run.ended);
  if (!forgotten.length) return;
  const ids = new Set(forgotten.map((run) => run.id));
  for (const taskId of new Set(forgotten.map((run) => run.taskId))) {
    if (taskId === null) continue;
    updateTaskMetadata(repoPath, taskId, (metadata) => {
      metadata.resources = (metadata.resources ?? []).filter((resource) => !ids.has(resource.id));
    });
  }
  removeOutputsOfRuns(findOutputsDir(repoPath), ids);
}

function listRunsOfHook(repoPath: string, runs: Pick<AgentRuns, "describeRunState">, label: string): HookRunRecord[] {
  const boardTask = readTaskMetadata(repoPath, BOARD_TASK_ID);
  const tasks = [...listCardTasks(repoPath), ...(boardTask ? [{ id: BOARD_TASK_ID, metadata: boardTask }] : [])];
  // By id: the board task is read once even if it has a column, and a kept run once if a card has it.
  const records = new Map<string, HookRunRecord>();
  for (const { id: taskId, metadata } of tasks) {
    for (const resource of metadata.resources ?? []) {
      if (resource.started_by_hook !== label) continue;
      records.set(resource.id, { id: resource.id, taskId, usedAt: readWhenRunWasUsed(resource), ended: runs.describeRunState(resource) === "ended" });
    }
  }
  for (const kept of listKeptRuns(repoPath)) {
    if (kept.hook_label !== label || records.has(kept.id)) continue;
    records.set(kept.id, { id: kept.id, taskId: null, usedAt: kept.started_at_unix, ended: true });
  }
  return [...records.values()];
}

function readWhenRunWasUsed(resource: TaskResource): number {
  return Math.max(resource.started_at_unix, resource.last_resumed_at_unix ?? 0);
}

function removeOutputsOfRuns(dir: string, ids: Set<string>): void {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    if (ids.has(name.replace(/\.[^.]+$/, ""))) rmSync(join(dir, name), { force: true });
  }
}

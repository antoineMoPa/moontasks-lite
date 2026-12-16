// One task folder's metadata.json: read, change, write back with every unknown field kept.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { TaskMetadata, TaskResource } from "../board_types.js";
import { findTasksRoot, UserError, writeJsonAtomically } from "./board_file.js";

export const METADATA_FILE_NAME = "metadata.json";

/**
 * A task id is a folder name: nothing that could step out of `.moontasks/`. Letters and digits
 * of any script pass, as slugOfTitle keeps them: "café" makes a folder too. A shell glob that
 * matched nothing (`mkdir -p` with `att-1097-*` in its path) leaves a folder that is no task.
 */
export function isTaskIdValid(taskId: string): boolean {
  return /^[\p{L}\p{N}][\p{L}\p{M}\p{N}._-]*$/u.test(taskId);
}

export function findTaskDir(repoPath: string, taskId: string): string {
  if (!isTaskIdValid(taskId)) throw new UserError(`no task ${taskId}`);
  return join(findTasksRoot(repoPath), taskId);
}

export function readTaskMetadata(repoPath: string, taskId: string): TaskMetadata | null {
  const path = join(findTaskDir(repoPath, taskId), METADATA_FILE_NAME);
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as TaskMetadata;
    return typeof parsed.title === "string" ? parsed : null;
  } catch {
    return null;
  }
}

export function writeTaskMetadata(repoPath: string, taskId: string, metadata: TaskMetadata): void {
  writeJsonAtomically(join(findTaskDir(repoPath, taskId), METADATA_FILE_NAME), metadata);
}

/** Read, let `change` edit it in place, write. Throws when the task does not exist. */
export function updateTaskMetadata(
  repoPath: string,
  taskId: string,
  change: (metadata: TaskMetadata) => void,
): TaskMetadata {
  const metadata = readTaskMetadata(repoPath, taskId);
  if (!metadata) throw new UserError(`no task ${taskId}`);
  change(metadata);
  writeTaskMetadata(repoPath, taskId, metadata);
  return metadata;
}

export function addResourceToTask(repoPath: string, taskId: string, resource: TaskResource): void {
  updateTaskMetadata(repoPath, taskId, (metadata) => {
    metadata.resources = [...(metadata.resources ?? []), resource];
  });
}

/** Take a run or shell off a task: its line in metadata.json goes, nothing else does. */
export function removeResourceOfTask(repoPath: string, taskId: string, resourceId: string): void {
  let found = false;
  updateTaskMetadata(repoPath, taskId, (metadata) => {
    const kept = (metadata.resources ?? []).filter((resource) => resource.id !== resourceId);
    found = kept.length !== (metadata.resources ?? []).length;
    metadata.resources = kept;
  });
  if (!found) throw new UserError(`task ${taskId} has no run ${resourceId}`);
}

export function updateResourceOfTask(
  repoPath: string,
  taskId: string,
  resourceId: string,
  change: (resource: TaskResource) => void,
): TaskResource {
  let found: TaskResource | undefined;
  updateTaskMetadata(repoPath, taskId, (metadata) => {
    found = metadata.resources?.find((resource) => resource.id === resourceId);
    if (found) change(found);
  });
  if (!found) throw new UserError(`task ${taskId} has no run ${resourceId}`);
  return found;
}

/** moon's tag spelling: lower case, runs of anything but letters, digits, - and _ become one dash. */
export function normalizeTag(text: string): string | null {
  const tag = text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_-]+/gu, "-")
    .replace(/^-+|-+$/g, "");
  return tag || null;
}

export function nowUnix(): number {
  return Math.floor(Date.now() / 1000);
}

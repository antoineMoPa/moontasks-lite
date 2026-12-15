// The files on a card, listed as moon lists them: files of the repo linked to the task, the
// documents in file_attachments.txt, then the other files left in the task's folder.

import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join, resolve } from "node:path";
import type { TaskFileView, TaskMetadata } from "../board_types.js";
import { UserError } from "./board_file.js";
import { findTaskDir, METADATA_FILE_NAME, updateTaskMetadata } from "./task_metadata.js";

export const ATTACHMENTS_FILE_NAME = "file_attachments.txt";

/** moon's own files in a task folder, and the docs older moons wrote there: not documents. */
const NOT_LISTED = new Set([
  METADATA_FILE_NAME,
  "brief.md",
  "notes.md",
  ATTACHMENTS_FILE_NAME,
  "attach_files.md",
  "request_review.md",
  "coordination.md",
  "tracker_link.md",
  "review_comments.json",
]);

export function listTaskFiles(repoPath: string, taskId: string, metadata: TaskMetadata): TaskFileView[] {
  const taskDir = findTaskDir(repoPath, taskId);
  const linked: TaskFileView[] = (metadata.resources ?? [])
    .filter((resource) => resource.kind === "file" && resource.file_path)
    .map((resource) => ({
      key: `linked:${resource.file_path!}`,
      name: resource.file_path!,
      source: "linked",
      absolutePath: resolve(repoPath, resource.file_path!),
    }));
  const attachedLines = readAttachmentLines(taskDir);
  const attached: TaskFileView[] = attachedLines.map((line) => ({
    key: `attached:${line}`,
    name: isAbsolute(line) ? basename(line) : line,
    source: "attached",
    absolutePath: resolve(taskDir, line),
  }));
  const folder: TaskFileView[] = existsSync(taskDir)
    ? readdirSync(taskDir)
        .filter((name) => !name.startsWith(".") && !NOT_LISTED.has(name) && !attachedLines.includes(name))
        .filter((name) => isRegularFile(join(taskDir, name)))
        .sort()
        .map((name) => ({ key: `folder:${name}`, name, source: "folder", absolutePath: join(taskDir, name) }))
    : [];
  return [...linked, ...attached, ...folder];
}

/**
 * The path a file key names, only when the task lists that file now: the browser can open what
 * the card shows and nothing else.
 */
export function resolveTaskFilePath(repoPath: string, taskId: string, metadata: TaskMetadata, key: string): string {
  if (!listTaskFiles(repoPath, taskId, metadata).some((file) => file.key === key)) {
    throw new UserError("that file is not on this task");
  }
  const taskDir = findTaskDir(repoPath, taskId);
  const [source, ...rest] = key.split(":");
  const value = rest.join(":");
  const path = source === "linked" ? resolve(repoPath, value) : resolve(taskDir, value);
  if (!isRegularFile(path)) throw new UserError("that file is gone");
  return path;
}

/**
 * Takes a linked or attached file off the card, as moon's × does: the file itself stays. Files
 * that only sit in the task's folder are not links, so there is nothing to take off.
 */
export function unlinkTaskFile(repoPath: string, taskId: string, key: string): void {
  const [source, ...rest] = key.split(":");
  const value = rest.join(":");
  if (source === "linked") {
    updateTaskMetadata(repoPath, taskId, (metadata) => {
      metadata.resources = (metadata.resources ?? []).filter(
        (resource) => !(resource.kind === "file" && resource.file_path === value),
      );
    });
  } else if (source === "attached") {
    const taskDir = findTaskDir(repoPath, taskId);
    const lines = readAttachmentLines(taskDir).filter((line) => line !== value);
    writeFileSync(join(taskDir, ATTACHMENTS_FILE_NAME), lines.length ? `${lines.join("\n")}\n` : "");
  } else throw new UserError("only linked and attached files come off a card");
}

/** moon's `file…` on [start]: a repo file, by its path under the repo, linked to the card. */
export function linkRepoFileToTask(repoPath: string, taskId: string, filePath: string): void {
  const relative = filePath.replace(/^\.?\/+/, "");
  const absolute = resolve(repoPath, relative);
  if (!relative || !absolute.startsWith(resolve(repoPath)) || !isRegularFile(absolute)) {
    throw new UserError(`no file ${filePath} in the repo`);
  }
  updateTaskMetadata(repoPath, taskId, (metadata) => {
    const resources = (metadata.resources ??= []);
    if (resources.some((resource) => resource.kind === "file" && resource.file_path === relative)) return;
    resources.push({ id: randomUUID(), kind: "file", file_path: relative, started_at_unix: Math.floor(Date.now() / 1000) });
  });
}

function readAttachmentLines(taskDir: string): string[] {
  const path = join(taskDir, ATTACHMENTS_FILE_NAME);
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

function isRegularFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

// Review comments, kept on disk so they survive a reload or a server restart: a task's in its
// folder as `review_comments.json`; a review with no task (the repo's or a submodule's local
// changes, which moon holds in its window's memory) in `.moontasks/repo_reviews/<repo>.json`.

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { CommentDispatch, ReviewComment } from "../board_types.js";
import { findTasksRoot, UserError, writeJsonAtomically } from "../store/board_file.js";
import { findTaskDir, nowUnix } from "../store/task_metadata.js";

export const COMMENTS_FILE_NAME = "review_comments.json";
const REPO_REVIEWS_DIR_NAME = "repo_reviews";

/** Whose comments: a task's, or the review of a repo (`.` or a submodule's path) with no task. */
export type CommentHome = { taskId: string } | { repo: string };

export function findCommentsFile(repoPath: string, home: CommentHome): string {
  if ("taskId" in home) return join(findTaskDir(repoPath, home.taskId), COMMENTS_FILE_NAME);
  // One flat file per repo: the path's slashes are encoded, so no name steps out of the folder.
  const name = home.repo === "." || home.repo === "" ? "root" : encodeURIComponent(home.repo);
  return join(findTasksRoot(repoPath), REPO_REVIEWS_DIR_NAME, `${name}.json`);
}

export function readReviewComments(repoPath: string, home: CommentHome): ReviewComment[] {
  const path = findCommentsFile(repoPath, home);
  if (!existsSync(path)) return [];
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
    return Array.isArray(parsed) ? (parsed as ReviewComment[]) : [];
  } catch {
    return [];
  }
}

function writeReviewComments(repoPath: string, home: CommentHome, comments: ReviewComment[]): void {
  const path = findCommentsFile(repoPath, home);
  mkdirSync(dirname(path), { recursive: true });
  writeJsonAtomically(path, comments);
}

export function addReviewComment(
  repoPath: string,
  home: CommentHome,
  draft: Pick<ReviewComment, "path" | "hunkId" | "firstLine" | "lastLine" | "patchExcerpt" | "header" | "selection" | "text">,
): ReviewComment {
  if (!draft.text.trim()) throw new UserError("a comment needs text");
  const comment: ReviewComment = {
    ...draft,
    id: randomUUID(),
    text: draft.text.trim(),
    resolved: false,
    createdAtUnix: nowUnix(),
    dispatch: { state: "draft" },
  };
  writeReviewComments(repoPath, home, [...readReviewComments(repoPath, home), comment]);
  return comment;
}

export function updateReviewComment(
  repoPath: string,
  home: CommentHome,
  commentId: string,
  change: { text?: string; resolved?: boolean; dispatch?: CommentDispatch },
): ReviewComment {
  const comments = readReviewComments(repoPath, home);
  const comment = comments.find((candidate) => candidate.id === commentId);
  if (!comment) throw new UserError("no such comment");
  if (change.text !== undefined) {
    if (!change.text.trim()) throw new UserError("a comment needs text");
    comment.text = change.text.trim();
  }
  if (change.resolved !== undefined) comment.resolved = change.resolved;
  if (change.dispatch) comment.dispatch = change.dispatch;
  writeReviewComments(repoPath, home, comments);
  return comment;
}

export function removeReviewComment(repoPath: string, home: CommentHome, commentId: string): void {
  writeReviewComments(repoPath, home, readReviewComments(repoPath, home).filter((comment) => comment.id !== commentId));
}

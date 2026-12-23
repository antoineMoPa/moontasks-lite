// /api/review/*: a review page's data, its comments, and sending comments to an agent. A review
// is a task's (`task`), or, with no task, the local changes of the repo or of a submodule
// (`repo`, `.` by default), as moon's "review" command and its submodule reviews.

import type { AgentRuns } from "../agents/agent_runs.js";
import type { CommentTarget, ReviewPageData } from "../board_types.js";
import { sendCommentsToAgent } from "../review/comment_dispatch.js";
import { addReviewComment, readReviewComments, removeReviewComment, updateReviewComment, type CommentHome } from "../review/review_comments.js";
import { findRepoOfHunk, readEveryReviewDiff, type EveryReviewDiff } from "../review/every_review_diff.js";
import { describePatchExcerpt, describeSelection, readReviewDiff, type ReviewSource } from "../review/review_diff.js";
import { fillCommitOfDoneReview } from "../review/review_links.js";
import { listRepoSubmodules, requireReviewableRepo } from "../review/submodules.js";
import { UserError } from "../store/board_file.js";
import { listReviews, type StoredReview } from "../store/reviews.js";
import { readTaskMetadata } from "../store/task_metadata.js";

export type JsonBody = Record<string, unknown>;
/** `gone` aborts when the page drops the request: work nobody waits for can stop. */
export type ApiHandler = (params: string[], body: JsonBody, url: URL, gone: AbortSignal) => unknown;

export function buildReviewRoutes(repoPath: string, runs: AgentRuns): Array<[string, RegExp, ApiHandler]> {
  return [
    ["GET", /^\/api\/review$/, (_, __, url) =>
      readReviewPageData(repoPath, runs, url.searchParams.get("task"), url.searchParams.get("review"), url.searchParams.get("repo"))],
    ["GET", /^\/api\/submodules$/, () => listRepoSubmodules(repoPath)],
    ["POST", /^\/api\/review\/comments$/, (_, body) => {
      const { home, review } = findReviewOfBody(repoPath, body);
      const every = readEveryReviewDiffOfBody(repoPath, body);
      const path = requireString(body, "path");
      const hunkId = requireString(body, "hunkId");
      const firstLine = requireNumber(body, "firstLine");
      const lastLine = requireNumber(body, "lastLine");
      // On a page of every review a path can stand in several changes: its hunk tells them apart.
      const file = (every?.diff ?? readReviewDiff(repoPath, review)).files.find((candidate) =>
        candidate.path === path && candidate.hunks.some((hunk) => hunk.id === hunkId));
      const hunk = file?.hunks.find((candidate) => candidate.id === hunkId);
      if (!file || !hunk) throw new UserError("that hunk changed; reload the review");
      if (firstLine < 0 || lastLine < firstLine || lastLine >= hunk.lines.length) throw new UserError("bad line range");
      return addReviewComment(repoPath, home, {
        path, hunkId, firstLine, lastLine,
        patchExcerpt: describePatchExcerpt(file, hunk, firstLine, lastLine),
        header: hunk.header,
        selection: describeSelection(hunk, firstLine, lastLine),
        text: requireString(body, "text"),
      });
    }],
    ["PATCH", /^\/api\/review\/comments\/([^/]+)$/, ([commentId], body) =>
      updateReviewComment(repoPath, findReviewOfBody(repoPath, body).home, commentId!, {
        ...(typeof body.text === "string" ? { text: body.text } : {}),
        ...(typeof body.resolved === "boolean" ? { resolved: body.resolved } : {}),
      })],
    ["DELETE", /^\/api\/review\/comments\/([^/]+)$/, ([commentId], _, url) =>
      removeReviewComment(repoPath, findCommentHome(repoPath, url.searchParams.get("task"), url.searchParams.get("repo")), commentId!)],
    ["POST", /^\/api\/review\/send$/, (_, body) => {
      const { home, review } = findReviewOfBody(repoPath, body);
      const ids = Array.isArray(body.commentIds) ? new Set(body.commentIds.filter((id): id is string => typeof id === "string")) : null;
      const comments = readReviewComments(repoPath, home).filter((comment) =>
        ids ? ids.has(comment.id) : !comment.resolved && comment.dispatch.state !== "sent");
      const every = readEveryReviewDiffOfBody(repoPath, body);
      const reviewRepo = every ? null : readReviewDiff(repoPath, review).repoPath;
      const findRepoOfComment = (comment: { hunkId: string }) => reviewRepo ?? findRepoOfHunk(every!, comment.hunkId);
      return sendCommentsToAgent(repoPath, findRepoOfComment, home, comments, readTarget(body.target), runs);
    }],
  ];
}

function readReviewPageData(
  repoPath: string,
  runs: AgentRuns,
  taskId: string | null,
  reviewKey: string | null,
  repo: string | null,
): ReviewPageData {
  if (!taskId) {
    const label = requireReviewableRepo(repoPath, repo ?? ".");
    return {
      task: null,
      review: null,
      diff: readReviewDiff(repoPath, { repo: label }),
      comments: readReviewComments(repoPath, { repo: label }),
      runningAgents: [],
    };
  }
  const metadata = readTaskMetadata(repoPath, taskId);
  if (!metadata) throw new UserError(`no task ${taskId}`);
  const every = readEveryReviewDiffOfTask(repoPath, taskId, reviewKey);
  if (every) {
    return {
      task: { id: taskId, title: metadata.title },
      review: null,
      diff: every.diff,
      sections: every.sections,
      comments: readReviewComments(repoPath, { taskId }),
      runningAgents: runs.listRunningAgents(taskId),
    };
  }
  const review = findTaskReview(repoPath, taskId, reviewKey);
  const { task: _task, body: _body, ...reviewView } = review ?? ({} as StoredReview);
  return {
    task: { id: taskId, title: metadata.title },
    review: review ? reviewView : null,
    diff: readReviewDiff(repoPath, review),
    comments: readReviewComments(repoPath, { taskId }),
    runningAgents: runs.listRunningAgents(taskId),
  };
}

/** Whose comments a request is about: its task's, else its repo's (`.` by default). */
function findCommentHome(repoPath: string, taskId: string | null, repo: string | null): CommentHome {
  return taskId ? { taskId } : { repo: requireReviewableRepo(repoPath, repo ?? ".") };
}

/** A body's comment home and the review it shows: a task's stored review, or a repo's local changes. */
export function findReviewOfBody(repoPath: string, body: JsonBody): { home: CommentHome; review: ReviewSource | null } {
  const taskId = typeof body.task === "string" && body.task ? body.task : null;
  const home = findCommentHome(repoPath, taskId, typeof body.repo === "string" ? body.repo : null);
  if ("repo" in home) return { home, review: { repo: home.repo } };
  return { home, review: findTaskReview(repoPath, home.taskId, typeof body.review === "string" ? body.review : null) };
}

/**
 * A task's page named on no review file shows every review at once, when it has several: null
 * when the page shows one review (named, or the only one) or no task at all.
 */
function readEveryReviewDiffOfTask(repoPath: string, taskId: string, reviewKey: string | null): EveryReviewDiff | null {
  if (reviewKey) return null;
  const reviews = listReviews(repoPath).filter((review) => review.task === taskId);
  return reviews.length > 1 ? readEveryReviewDiff(repoPath, reviews) : null;
}

export function readEveryReviewDiffOfBody(repoPath: string, body: JsonBody): EveryReviewDiff | null {
  const taskId = typeof body.task === "string" && body.task ? body.task : null;
  return taskId ? readEveryReviewDiffOfTask(repoPath, taskId, typeof body.review === "string" && body.review ? body.review : null) : null;
}

/** The review named `status/file`, else the task's first review, else none (the board's working tree). A committed one shows its commit. */
function findTaskReview(repoPath: string, taskId: string, reviewKey: string | null): StoredReview | null {
  const reviews = listReviews(repoPath).filter((review) => review.task === taskId);
  const review = reviewKey ? reviews.find((candidate) => `${candidate.status}/${candidate.fileName}` === reviewKey) : reviews[0];
  if (!review) {
    if (reviewKey) throw new UserError("no such review on this task");
    return null;
  }
  return fillCommitOfDoneReview(repoPath, review);
}

function readTarget(value: unknown): CommentTarget {
  if (typeof value === "object" && value !== null) {
    const target = value as Record<string, unknown>;
    if (typeof target.terminalId === "string") return { terminalId: target.terminalId };
    if (target.agent === "claude" || target.agent === "codex") return { agent: target.agent };
  }
  throw new UserError("target must be a running agent's terminalId or a new claude or codex");
}

function requireString(body: JsonBody, key: string): string {
  const value = body[key];
  if (typeof value !== "string" || !value.trim()) throw new UserError(`${key} is required`);
  return value;
}

function requireNumber(body: JsonBody, key: string): number {
  const value = body[key];
  if (typeof value !== "number" || !Number.isInteger(value)) throw new UserError(`${key} must be a whole number`);
  return value;
}

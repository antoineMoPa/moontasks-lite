// The review requests a commit is for: the message moon puts in the box, the messages
// "concat reviews" joins, and moving a review to committed/ and pushed/ as git moves on
// (moon's commit_pane/message.rs and moontasks/reviews/git_stage.rs).

import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { findTasksRoot } from "../store/board_file.js";
import { findTipOfCommit } from "../review/review_diff.js";
import { listReviews, type StoredReview } from "../store/reviews.js";
import { readTaskMetadata } from "../store/task_metadata.js";
import { runGit } from "./commit_state.js";

const DONE_COLUMN_ID = "done";
const FOLLOWS_GIT = ["requested", "committed"];

export interface ReviewMessage {
  key: string;
  subject: string;
  paragraph: string;
}

/**
 * Every review still waiting on this repo's working tree, oldest first: requested, about no
 * commit yet, on the branch the repo is on (or on none), its card on the board and not done.
 */
export function collectPendingReviews(boardRepo: string, repoPath: string, branch: string | null): StoredReview[] {
  const reviewsRoot = join(findTasksRoot(boardRepo), "reviews");
  return listReviews(boardRepo)
    .filter((review) => review.status === "requested" && !review.commit)
    .filter((review) => resolve(boardRepo, review.repo ?? ".") === resolve(repoPath))
    .filter((review) => !review.branch || review.branch === branch)
    .filter((review) => {
      const metadata = readTaskMetadata(boardRepo, review.task);
      return !!metadata && metadata.status !== DONE_COLUMN_ID;
    })
    .map((review) => ({ review, writtenAtMs: statSync(join(reviewsRoot, review.status, review.fileName)).mtimeMs }))
    .sort((a, b) => a.writtenAtMs - b.writtenAtMs)
    .map(({ review }) => review);
}

export function describeReviewMessage(review: StoredReview): ReviewMessage {
  const lines = review.body.split("\n");
  const first = lines.findIndex((line) => line.trim());
  return {
    key: `${review.status}/${review.fileName}`,
    subject: first >= 0 ? lines[first]!.trim() : review.subject,
    paragraph: first >= 0 ? lines.slice(first + 1).join("\n").trim() : "",
  };
}

/** The message for the box: the review the page shows when it still waits, else the newest waiting one. */
export function chooseRequestedMessage(pending: StoredReview[], shownKey: string | null): string | null {
  const shown = pending.find((review) => `${review.status}/${review.fileName}` === shownKey);
  const review = shown ?? pending.at(-1);
  return review ? review.body.trim() || null : null;
}

/**
 * Several reviews as one commit message: every subject first, one per line, so the first line
 * is still a subject; then every paragraph, a blank line between each.
 */
export function joinReviewMessagesSubjectsFirst(messages: ReviewMessage[]): string {
  const subjects = messages.map((message) => message.subject.trim()).filter(Boolean);
  const paragraphs = messages.map((message) => message.paragraph.trim()).filter(Boolean);
  return paragraphs.length ? `${subjects.join("\n")}\n\n${paragraphs.join("\n\n")}` : subjects.join("\n");
}

/**
 * After a commit: each waiting review whose subject is one of HEAD's subject lines moves to
 * committed/ with `commit: <sha>`. Returns the new key of each review moved, by its old key.
 */
export function moveReviewsOfHeadToCommitted(boardRepo: string, repoPath: string, pending: StoredReview[]): Map<string, string> {
  const moved = new Map<string, string>();
  const sha = runGit(repoPath, ["rev-parse", "HEAD"]).trim();
  const message = runGit(repoPath, ["log", "-1", "--format=%B"]);
  const subjectLines = new Set(message.split("\n\n")[0]!.split("\n").map((line) => line.trim()));
  for (const review of pending) {
    if (!subjectLines.has(describeReviewMessage(review).subject)) continue;
    moved.set(`${review.status}/${review.fileName}`, moveReviewFile(boardRepo, review, "committed", sha));
  }
  return moved;
}

/** After a push: each committed review of this repo whose commit a remote branch has moves to pushed/. */
export function moveReviewsOnRemoteToPushed(boardRepo: string, repoPath: string): Map<string, string> {
  const moved = new Map<string, string>();
  for (const review of listReviews(boardRepo)) {
    if (!FOLLOWS_GIT.includes(review.status) || !review.commit) continue;
    if (resolve(boardRepo, review.repo ?? ".") !== resolve(repoPath)) continue;
    let remotes = "";
    try {
      remotes = runGit(repoPath, ["branch", "-r", "--contains", findTipOfCommit(review.commit)]).trim();
    } catch {
      continue;
    }
    if (remotes) moved.set(`${review.status}/${review.fileName}`, moveReviewFile(boardRepo, review, "pushed", null));
  }
  return moved;
}

/** Moves the file to `status/`, writing `commit:` into its front matter when given. */
function moveReviewFile(boardRepo: string, review: StoredReview, status: string, commit: string | null): string {
  const reviewsRoot = join(findTasksRoot(boardRepo), "reviews");
  const from = join(reviewsRoot, review.status, review.fileName);
  mkdirSync(join(reviewsRoot, status), { recursive: true });
  let to = join(reviewsRoot, status, review.fileName);
  if (existsSync(to)) to = join(reviewsRoot, status, `${review.fileName.replace(/\.md$/, "")}-${Date.now()}.md`);
  if (commit) writeFileSync(from, addCommitField(readFileSync(from, "utf8"), commit));
  renameSync(from, to);
  return `${status}/${to.slice(to.lastIndexOf("/") + 1)}`;
}

export function addCommitField(text: string, commit: string): string {
  const lines = text.split("\n");
  if (lines[0]?.trim() === "---") {
    const end = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
    if (end > 0) {
      const kept = lines.slice(1, end).filter((line) => !/^commit:/.test(line));
      return ["---", ...kept, `commit: ${commit}`, ...lines.slice(end)].join("\n");
    }
  }
  return `---\ncommit: ${commit}\n---\n${text}`;
}

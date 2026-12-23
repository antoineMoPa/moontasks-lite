// Where a review leads: its pull request's web page when it names one (a URL, or a number
// read against the repo's remote), else the commit it was made as (`commit:`, or found by its
// subject once it left requested/), else the repo's working tree.

import { execFileSync } from "node:child_process";
import type { ReviewView } from "../board_types.js";
import { runGitInBackground } from "../repo/git_background.js";
import { findReviewRepoPath } from "./review_diff.js";

const REMOTE_CACHE_MS = 60_000;
const READ_ORIGIN_ARGS = ["remote", "get-url", "origin"];
const SUBJECT_SEARCH_COMMITS = 2000;
const remoteWebUrls = new Map<string, { url: string | null; readAtMs: number }>();

function readGitOrNull(repoPath: string, args: string[]): string | null {
  try {
    return execFileSync("git", ["-C", repoPath, ...args], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
}

/** `git@github.com:o/r.git`, `ssh://git@host/o/r`, `https://host/o/r.git` → `https://host/o/r`. */
export function convertRemoteToWebUrl(remote: string): string | null {
  const trimmed = remote.trim().replace(/\.git$/, "").replace(/\/$/, "");
  const scp = /^[^@/]+@([^:/]+):(.+)$/.exec(trimmed);
  if (scp) return `https://${scp[1]}/${scp[2]}`;
  const url = /^(?:https?|ssh|git):\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+)$/.exec(trimmed);
  return url ? `https://${url[1]}/${url[2]}` : null;
}

/** The pull request's page on the repo's host: GitLab names it a merge request. */
export function describePullRequestUrl(webUrl: string, number: string): string {
  return /gitlab/i.test(new URL(webUrl).hostname) ? `${webUrl}/-/merge_requests/${number}` : `${webUrl}/pull/${number}`;
}

/**
 * The repo's home page on its host, from its origin remote. The board asks for one per repo it
 * has reviews on: past the first time, an old answer is given at once and read again behind it.
 */
export function readRemoteWebUrl(repoPath: string): string | null {
  const cached = remoteWebUrls.get(repoPath);
  if (!cached) return keepRemoteWebUrl(repoPath, readGitOrNull(repoPath, READ_ORIGIN_ARGS));
  if (Date.now() - cached.readAtMs >= REMOTE_CACHE_MS) {
    cached.readAtMs = Date.now(); // One read at a time, however many ask meanwhile.
    void runGitInBackground(repoPath, READ_ORIGIN_ARGS).catch(() => null).then((remote) => keepRemoteWebUrl(repoPath, remote));
  }
  return cached.url;
}

function keepRemoteWebUrl(repoPath: string, remote: string | null): string | null {
  const url = remote ? convertRemoteToWebUrl(remote) : null;
  remoteWebUrls.set(repoPath, { url, readAtMs: Date.now() });
  return url;
}

/** The review's pull request as a URL: given as one, or `412` / `#412` on the repo's origin. */
export function findPullRequestUrl(boardRepo: string, review: Pick<ReviewView, "pr" | "repo">): string | null {
  const pr = review.pr?.trim();
  if (!pr) return null;
  if (/^https?:\/\//.test(pr)) return pr;
  const number = /^#?(\d+)$/.exec(pr)?.[1];
  if (!number) return null;
  let repoPath: string;
  try {
    repoPath = findReviewRepoPath(boardRepo, review);
  } catch {
    return null;
  }
  const webUrl = readRemoteWebUrl(repoPath);
  return webUrl ? describePullRequestUrl(webUrl, number) : null;
}

/** The newest commit whose subject line is this one, among the repo's recent commits. */
export async function findCommitOfSubject(repoPath: string, subject: string): Promise<string | null> {
  const wanted = subject.trim();
  if (!wanted) return null;
  const log = await runGitInBackground(repoPath, ["log", `-n${SUBJECT_SEARCH_COMMITS}`, "--format=%H%x09%s"]).catch(() => null);
  for (const line of log?.split("\n") ?? []) {
    const tab = line.indexOf("\t");
    if (tab > 0 && line.slice(tab + 1).trim() === wanted) return line.slice(0, tab);
  }
  return null;
}

/**
 * A review past requested/ is about a commit: the one it names, else the one its subject
 * finds, so its page shows that commit and not whatever the working tree holds now.
 */
export async function fillCommitOfDoneReview<T extends Pick<ReviewView, "status" | "commit" | "repo" | "subject">>(boardRepo: string, review: T): Promise<T> {
  if (review.commit || review.status === "requested") return review;
  let repoPath: string;
  try {
    repoPath = findReviewRepoPath(boardRepo, review);
  } catch {
    return review;
  }
  const commit = await findCommitOfSubject(repoPath, review.subject);
  return commit ? { ...review, commit } : review;
}

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ReviewView } from "../board_types.js";
import { convertRemoteToWebUrl, describePullRequestUrl, fillCommitOfDoneReview, findPullRequestUrl, readRemoteWebUrl } from "./review_links.js";

type ReviewSubject = Pick<ReviewView, "status" | "commit" | "repo" | "subject">;

function makeRepo(): string {
  const repo = mkdtempSync(join(tmpdir(), "review-links-"));
  const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  git("init", "-q");
  git("config", "user.email", "t@t");
  git("config", "user.name", "t");
  git("remote", "add", "origin", "git@github.com:owner/repo.git");
  writeFileSync(join(repo, "a.txt"), "a\n");
  git("add", ".");
  git("commit", "-q", "-m", "feat(x): first thing\n\nbody");
  writeFileSync(join(repo, "a.txt"), "b\n");
  git("commit", "-q", "-am", "fix(y): second thing");
  return repo;
}

test("remotes become web URLs", () => {
  assert.equal(convertRemoteToWebUrl("git@github.com:o/r.git"), "https://github.com/o/r");
  assert.equal(convertRemoteToWebUrl("https://github.com/o/r.git\n"), "https://github.com/o/r");
  assert.equal(convertRemoteToWebUrl("ssh://git@gitlab.com:22/g/sub/r.git"), "https://gitlab.com/g/sub/r");
  assert.equal(convertRemoteToWebUrl("/local/path"), null);
  assert.equal(describePullRequestUrl("https://gitlab.com/g/r", "7"), "https://gitlab.com/g/r/-/merge_requests/7");
});

test("a repo's home page is its origin's, none without a remote", () => {
  assert.equal(readRemoteWebUrl(makeRepo()), "https://github.com/owner/repo");
  const bare = mkdtempSync(join(tmpdir(), "review-links-none-"));
  execFileSync("git", ["init", "-q", bare]);
  assert.equal(readRemoteWebUrl(bare), null);
});

test("a PR number opens on the repo's origin, a URL as is", () => {
  const repo = makeRepo();
  assert.equal(findPullRequestUrl(repo, { pr: "412" }), "https://github.com/owner/repo/pull/412");
  assert.equal(findPullRequestUrl(repo, { pr: "#9" }), "https://github.com/owner/repo/pull/9");
  assert.equal(findPullRequestUrl(repo, { pr: "https://x.dev/p/1" }), "https://x.dev/p/1");
  assert.equal(findPullRequestUrl(repo, {}), null);
});

test("a committed review with no commit: finds its commit by subject", async () => {
  const repo = makeRepo();
  const first = execFileSync("git", ["-C", repo, "rev-parse", "HEAD~1"], { encoding: "utf8" }).trim();
  assert.equal((await fillCommitOfDoneReview<ReviewSubject>(repo, { status: "pushed", subject: "feat(x): first thing" })).commit, first);
  assert.equal((await fillCommitOfDoneReview<ReviewSubject>(repo, { status: "requested", subject: "feat(x): first thing" })).commit, undefined);
  assert.equal((await fillCommitOfDoneReview<ReviewSubject>(repo, { status: "committed", subject: "nothing like it" })).commit, undefined);
  assert.equal((await fillCommitOfDoneReview(repo, { status: "committed", subject: "feat(x): first thing", commit: "abc" })).commit, "abc");
});

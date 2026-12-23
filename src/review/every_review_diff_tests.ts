import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ReviewComment } from "../board_types.js";
import type { StoredReview } from "../store/reviews.js";
import { describeFreshAgentPrompt } from "./comment_dispatch.js";
import { findRepoOfHunk, readEveryReviewDiff, sortReviewsByOrder } from "./every_review_diff.js";

function runGitIn(directory: string, args: string[]): string {
  return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "-C", directory, ...args], { encoding: "utf8" });
}

/** A repo with two commits on one file and a local change on another. */
function createRepoOfTwoCommits(): { repo: string; first: string; second: string } {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), "lite-every-")));
  runGitIn(repo, ["init", "-q"]);
  writeFileSync(join(repo, "a.txt"), "one\n");
  runGitIn(repo, ["add", "."]);
  runGitIn(repo, ["commit", "-qm", "first"]);
  const first = runGitIn(repo, ["rev-parse", "HEAD"]).trim();
  writeFileSync(join(repo, "a.txt"), "one\ntwo\n");
  runGitIn(repo, ["commit", "-qam", "second"]);
  const second = runGitIn(repo, ["rev-parse", "HEAD"]).trim();
  writeFileSync(join(repo, "b.txt"), "local\n");
  return { repo, first, second };
}

function createStoredReview(fileName: string, fields: Partial<StoredReview>): StoredReview {
  return { fileName, status: "requested", subject: fileName, task: "t", body: "", ...fields };
}

test("reviews sort by their order, the unnumbered last", () => {
  const sorted = sortReviewsByOrder([
    createStoredReview("c.md", {}),
    createStoredReview("b.md", { order: 2 }),
    createStoredReview("a.md", { order: 1 }),
  ]);
  assert.deepEqual(sorted.map((review) => review.fileName), ["a.md", "b.md", "c.md"]);
});

test("every review of a task stacks as a section per change, reviews of one change sharing it", async () => {
  const { repo, first, second } = createRepoOfTwoCommits();
  const every = await readEveryReviewDiff(repo, [
    createStoredReview("second.md", { order: 2, commit: second, pr: "12" }),
    createStoredReview("first.md", { order: 1, commit: first }),
    createStoredReview("also-second.md", { order: 3, commit: second }),
    createStoredReview("local.md", { order: 4 }),
    createStoredReview("outside.md", { order: 5, repo: "../elsewhere" }),
  ]);
  assert.deepEqual(every.sections.map((section) => section.reviews.map((review) => review.fileName)), [
    ["first.md"], ["second.md", "also-second.md"], ["local.md"], ["outside.md"],
  ]);
  assert.ok(every.sections[3]!.error);
  assert.deepEqual(every.diff.files.map((file) => [file.section, file.path]), [[0, "a.txt"], [1, "a.txt"], [2, "b.txt"]]);
  assert.equal(every.diff.files[2]!.stage, undefined);
  assert.equal(findRepoOfHunk(every, every.diff.files[1]!.hunks[0]!.id), repo);
});

test("a fresh agent's prompt names each comment's repo when they stand on several", () => {
  const comment = (path: string): ReviewComment => ({
    id: path, path, hunkId: path, firstLine: 0, lastLine: 0, patchExcerpt: "", header: "@@", selection: "x",
    text: "fix", resolved: false, createdAtUnix: 0, dispatch: { state: "draft" },
  });
  const prompt = describeFreshAgentPrompt((found) => (found.path === "a" ? "/repo-a" : "/repo-b"), [comment("a"), comment("b")]);
  assert.match(prompt, /1\. Repository: \/repo-a\nFile: a/);
  assert.match(prompt, /2\. Repository: \/repo-b\nFile: b/);
  const single = describeFreshAgentPrompt(() => "/repo", [comment("a"), comment("b")]);
  assert.match(single, /Repository: \/repo\n\nComments:/);
});

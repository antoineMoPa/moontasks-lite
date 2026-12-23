import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { findTipOfCommit, readReviewDiff, splitCommitRange } from "./review_diff.js";

function createRepoOfThreeCommits(): { repo: string; shas: string[] } {
  const repo = mkdtempSync(join(tmpdir(), "moon-range-"));
  const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
  git("init", "-q");
  git("config", "user.email", "t@t");
  git("config", "user.name", "t");
  const shas: string[] = [];
  for (const [name, text] of [["a.txt", "a\n"], ["b.txt", "b\n"], ["c.txt", "c\n"]] as const) {
    writeFileSync(join(repo, name), text);
    git("add", name);
    git("commit", "-q", "-m", name);
    shas.push(git("rev-parse", "HEAD"));
  }
  return { repo, shas };
}

test("a commit range splits in its two ends", () => {
  assert.deepEqual(splitCommitRange("abc..def"), { base: "abc", tip: "def", mergeBase: false });
  assert.deepEqual(splitCommitRange("origin/main...my-branch"), { base: "origin/main", tip: "my-branch", mergeBase: true });
  assert.equal(splitCommitRange("abc1234"), null);
  assert.equal(findTipOfCommit("a..b"), "b");
  assert.equal(findTipOfCommit("abc"), "abc");
});

test("a review of a range shows every commit of it as one diff", async () => {
  const { repo, shas } = createRepoOfThreeCommits();
  const diff = await readReviewDiff(repo, { commit: `${shas[0]}..${shas[2]}` });
  assert.deepEqual(diff.files.map((file) => file.path), ["b.txt", "c.txt"]);
  const single = await readReviewDiff(repo, { commit: shas[2]! });
  assert.deepEqual(single.files.map((file) => file.path), ["c.txt"]);
});

test("a commit that reads as an option is refused", async () => {
  const { repo } = createRepoOfThreeCommits();
  await assert.rejects(() => readReviewDiff(repo, { commit: "--output=/tmp/x" }));
  await assert.rejects(() => readReviewDiff(repo, { commit: "HEAD..--output=x" }));
});

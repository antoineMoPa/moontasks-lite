import assert from "node:assert/strict";
import { test } from "node:test";
import type { CommitState } from "../board_types.js";
import { addCommitField, joinReviewMessagesSubjectsFirst } from "./commit_reviews.js";
import { describeCommitCommand } from "./commit_runs.js";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseFileStages, parsePorcelainStatus, readFileStages, setFileStaging } from "./commit_state.js";

const STATE: CommitState = {
  branchName: "feature", onDefaultBranch: false, upstreamRef: null, pushRef: null, ahead: 0, behind: 0,
  stagedFiles: [{ path: "a.ts", kind: "modified" }], unstagedCount: 0, ghInstalled: true,
};

test("porcelain status splits staged files from unstaged ones", () => {
  const output = ["M  a.ts", "MM b.ts", "A  c.ts", " M d.ts", "?? e.ts", "D  f.ts", ""].join("\0");
  const { stagedFiles, unstagedCount } = parsePorcelainStatus(output);
  assert.deepEqual(stagedFiles, [
    { path: "a.ts", kind: "modified" }, { path: "b.ts", kind: "modified" }, { path: "c.ts", kind: "added" }, { path: "f.ts", kind: "deleted" },
  ]);
  assert.equal(unstagedCount, 3);
});

test("each action runs as its whole chain, as moon's command_for", () => {
  assert.equal(describeCommitCommand({ kind: "commit", message: "x", pushesFirst: false }, STATE), 'git commit -F "$MOONTASKS_RUN_MESSAGE"');
  assert.equal(describeCommitCommand({ kind: "push", message: "x", pushesFirst: false }, STATE),
    'git commit -F "$MOONTASKS_RUN_MESSAGE" && git push -u origin HEAD');
  assert.equal(describeCommitCommand({ kind: "push", message: null, pushesFirst: false }, { ...STATE, pushRef: "origin/feature" }), "git push");
  assert.equal(describeCommitCommand({ kind: "pr", message: "x", pushesFirst: false }, STATE),
    'git commit -F "$MOONTASKS_RUN_MESSAGE" && git push -u origin HEAD && gh pr create -w');
  assert.equal(describeCommitCommand({ kind: "pr", message: null, pushesFirst: false }, STATE), "gh pr create -w");
  assert.throws(() => describeCommitCommand({ kind: "pr", message: null, pushesFirst: false }, { ...STATE, onDefaultBranch: true }));
  assert.throws(() => describeCommitCommand({ kind: "commit", message: "x", pushesFirst: false }, { ...STATE, stagedFiles: [] }));
  assert.throws(() => describeCommitCommand({ kind: "push", message: null, pushesFirst: false }, { ...STATE, branchName: null }));
});

test("concat puts every subject first, then every paragraph", () => {
  assert.equal(joinReviewMessagesSubjectsFirst([
    { key: "a", subject: "feat: a", paragraph: "Why a." },
    { key: "b", subject: "fix: b", paragraph: "" },
    { key: "c", subject: "chore: c", paragraph: "Why c." },
  ]), "feat: a\nfix: b\nchore: c\n\nWhy a.\n\nWhy c.");
  assert.equal(joinReviewMessagesSubjectsFirst([{ key: "a", subject: "a", paragraph: "" }, { key: "b", subject: "b", paragraph: "" }]), "a\nb");
});

test("a committed review gets its commit in the front matter", () => {
  assert.equal(addCommitField("---\ntask: t\n---\nfeat: x\n", "abc"), "---\ntask: t\ncommit: abc\n---\nfeat: x\n");
  assert.equal(addCommitField("---\ntask: t\ncommit: old\n---\nx", "new"), "---\ntask: t\ncommit: new\n---\nx");
});

test("each changed file stands staged, unstaged or partial", () => {
  const output = ["M  a.ts", "MM b.ts", " M c.ts", "?? d.ts", "D  e.ts", "AM f.ts", ""].join("\0");
  assert.deepEqual(Object.fromEntries(parseFileStages(output)),
    { "a.ts": "staged", "b.ts": "partial", "c.ts": "unstaged", "d.ts": "unstaged", "e.ts": "staged", "f.ts": "partial" });
});

test("a file stages and unstages alone, its neighbours untouched", () => {
  const repo = mkdtempSync(join(tmpdir(), "moontasks-stage-"));
  const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { stdio: "ignore" });
  git("init", "-q");
  writeFileSync(join(repo, "a[1].ts"), "a\n");
  writeFileSync(join(repo, "b.ts"), "b\n");
  setFileStaging(repo, ["a[1].ts"], true);
  assert.deepEqual(Object.fromEntries(readFileStages(repo)), { "a[1].ts": "staged", "b.ts": "unstaged" });
  setFileStaging(repo, ["a[1].ts"], false);
  assert.deepEqual(Object.fromEntries(readFileStages(repo)), { "a[1].ts": "unstaged", "b.ts": "unstaged" });
});

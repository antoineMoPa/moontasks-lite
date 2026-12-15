import assert from "node:assert/strict";
import { test } from "node:test";
import type { CommitState } from "../board_types.js";
import { addCommitField, joinReviewMessagesSubjectsFirst } from "./commit_reviews.js";
import { describeCommitCommand } from "./commit_runs.js";
import { parsePorcelainStatus } from "./commit_state.js";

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

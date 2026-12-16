import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { buildAgentResumeArgs, buildAgentStartArgs } from "../agents/agent_runs.js";
import { addColumnToBoard, readBoardConfig } from "./board_file.js";
import { parseReviewFile } from "./reviews.js";
import { createTaskFolder, listCardTasks, moveTaskToColumn, moveTasksToColumn, slugOfTitle, sortColumnTasks } from "./task_folders.js";
import { findTaskDir, normalizeTag } from "./task_metadata.js";

function createEmptyRepo(): string {
  return mkdtempSync(join(tmpdir(), "moontasks-lite-"));
}

function readColumnTitles(repo: string, column: string): string[] {
  return sortColumnTasks(listCardTasks(repo), column).map((task) => task.metadata.title);
}

test("slugs follow moon's: lower case words joined by dashes, cut near 40", () => {
  assert.equal(slugOfTitle("Fix the  Login page!"), "fix-the-login-page");
  assert.equal(slugOfTitle("???"), "task");
  assert.equal(slugOfTitle("moontasks-lite for npx install, in typescript"), "moontasks-lite-for-npx-install-in-typesc");
});

test("a board without board.json has moon's three default columns", () => {
  assert.deepEqual(readBoardConfig(createEmptyRepo()).columns.map((column) => column.id), ["todo", "in_progress", "done"]);
});

test("new cards go to the end asked for", () => {
  const repo = createEmptyRepo();
  createTaskFolder(repo, "first", "todo", "bottom");
  createTaskFolder(repo, "second", "todo", "bottom");
  createTaskFolder(repo, "zeroth", "todo", "top");
  assert.deepEqual(readColumnTitles(repo, "todo"), ["zeroth", "first", "second"]);
});

test("a folder a shell glob left in .moontasks/ is skipped, not an error for the whole board", () => {
  const repo = createEmptyRepo();
  createTaskFolder(repo, "real", "todo", "bottom");
  // `mkdir -p .moontasks/att-1097-*/qa` when the glob matches nothing.
  mkdirSync(join(repo, ".moontasks", "att-1097-*", "qa"), { recursive: true });
  writeFileSync(join(repo, ".moontasks", "att-1097-*", "metadata.json"), JSON.stringify({ title: "stray", status: "todo" }));
  assert.deepEqual(readColumnTitles(repo, "todo"), ["real"]);
});

test("moving renumbers the column, and DONE takes arrivals at the top", () => {
  const repo = createEmptyRepo();
  const a = createTaskFolder(repo, "a", "todo", "bottom");
  createTaskFolder(repo, "b", "todo", "bottom");
  const c = createTaskFolder(repo, "c", "todo", "bottom");
  moveTaskToColumn(repo, c, "todo", 0);
  assert.deepEqual(readColumnTitles(repo, "todo"), ["c", "a", "b"]);
  createTaskFolder(repo, "old", "done", "bottom");
  moveTaskToColumn(repo, a, "done", 5);
  assert.deepEqual(readColumnTitles(repo, "done"), ["a", "old"]);
  assert.deepEqual(readColumnTitles(repo, "todo"), ["c", "b"]);
});

test("marked cards move as one run, in the order the board had them", () => {
  const repo = createEmptyRepo();
  const a = createTaskFolder(repo, "a", "todo", "bottom");
  createTaskFolder(repo, "b", "todo", "bottom");
  const c = createTaskFolder(repo, "c", "todo", "bottom");
  const x = createTaskFolder(repo, "x", "in_progress", "bottom");
  createTaskFolder(repo, "y", "in_progress", "bottom");
  moveTasksToColumn(repo, [c, a], "in_progress", 1);
  assert.deepEqual(readColumnTitles(repo, "in_progress"), ["x", "a", "c", "y"]);
  assert.deepEqual(readColumnTitles(repo, "todo"), ["b"]);
  createTaskFolder(repo, "old", "done", "bottom");
  moveTasksToColumn(repo, [x, c, a], "done", 9);
  assert.deepEqual(readColumnTitles(repo, "done"), ["x", "a", "c", "old"]);
});

test("fields lite does not know survive a write", () => {
  const repo = createEmptyRepo();
  const id = createTaskFolder(repo, "keep me", "todo", "top");
  const path = join(findTaskDir(repo, id), "metadata.json");
  const metadata = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  writeFileSync(path, JSON.stringify({ ...metadata, hook_runs_in_a_row: 2, future_field: { x: 1 } }));
  moveTaskToColumn(repo, id, "in_progress", 0);
  const after = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  assert.equal(after.status, "in_progress");
  assert.equal(after.hook_runs_in_a_row, 2);
  assert.deepEqual(after.future_field, { x: 1 });
});

test("task ids cannot step out of .moontasks", () => {
  assert.throws(() => findTaskDir("/repo", "../etc"));
  assert.throws(() => findTaskDir("/repo", "a/b"));
  assert.throws(() => findTaskDir("/repo", "a\\b"));
  assert.throws(() => findTaskDir("/repo", ".hidden"));
});

test("a card whose title has accents stays on the board", () => {
  const repo = createEmptyRepo();
  const id = createTaskFolder(repo, "Café crème", "todo", "top");
  assert.match(id, /^café-crème-/);
  // macOS may hand the folder name back decomposed: e + a combining accent.
  assert.ok(findTaskDir(repo, id.normalize("NFD")));
  assert.deepEqual(readColumnTitles(repo, "todo"), ["Café crème"]);
});

test("added columns get unique ids", () => {
  const repo = createEmptyRepo();
  assert.equal(addColumnToBoard(repo, "In Review").id, "in_review");
  assert.equal(addColumnToBoard(repo, "in review").id, "in_review_2");
});

test("tags take moon's single spelling", () => {
  assert.equal(normalizeTag(" Needs   Tests "), "needs-tests");
  assert.equal(normalizeTag("!!"), null);
});

test("review files: front matter and subject", () => {
  const parsed = parseReviewFile("---\ntask: fix-1234\nrepo: .   # the board's own\npr: 412\n---\nfeat(x): subject\n\nbody\n");
  assert.deepEqual(parsed.fields, { task: "fix-1234", repo: ".", pr: "412" });
  assert.equal(parsed.subject, "feat(x): subject");
});

test("claude starts on its session id and resumes it exactly", () => {
  assert.deepEqual(buildAgentStartArgs("claude", "s-1", "brief"), ["--session-id", "s-1", "--append-system-prompt", "brief"]);
  assert.deepEqual(buildAgentResumeArgs("claude", "s-1", "brief"), ["--resume", "s-1", "--append-system-prompt", "brief"]);
  assert.deepEqual(buildAgentResumeArgs("codex", null, "b").slice(-1), ["resume"]);
});

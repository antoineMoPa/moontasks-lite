import assert from "node:assert/strict";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { addColumnToBoard, readBoardConfig } from "./board_file.js";
import { sortColumnCards } from "./column_sort.js";
import { createTaskFolder, listCardTasks, moveTaskFolderToDeleted } from "./task_folders.js";

const cardsTitled = (titles: string[]) => titles.map((title, index) => ({ title, createdAtUnix: index }));
const titlesOf = (cards: Array<{ title: string }>) => cards.map((card) => card.title);

test("alphabetical reads digit runs as numbers, as moon's column_sort", () => {
  assert.deepEqual(titlesOf(sortColumnCards("alphabetical", cardsTitled(["Step 10", "step 2", "Apple", "01 b", "02 a"]))), ["01 b", "02 a", "Apple", "step 2", "Step 10"]);
});

test("numerical puts titles without a number last", () => {
  assert.deepEqual(titlesOf(sortColumnCards("numerical", cardsTitled(["no number", "PR 412", "PR 99"]))), ["PR 99", "PR 412", "no number"]);
});

test("newest first and oldest first go by creation time", () => {
  const cards = cardsTitled(["a", "b", "c"]);
  assert.deepEqual(titlesOf(sortColumnCards("newest_first", cards)), ["c", "b", "a"]);
  assert.deepEqual(titlesOf(sortColumnCards("oldest_first", cards)), ["a", "b", "c"]);
});

test("a column added at an index lands there", () => {
  const repo = mkdtempSync(join(tmpdir(), "moontasks-lite-"));
  addColumnToBoard(repo, "Review", 1);
  assert.deepEqual(readBoardConfig(repo).columns.map((column) => column.id), ["todo", "review", "in_progress", "done"]);
});

test("a deleted task's folder moves under .moontasks/.deleted", () => {
  const repo = mkdtempSync(join(tmpdir(), "moontasks-lite-"));
  const id = createTaskFolder(repo, "Gone soon", "todo", "top");
  moveTaskFolderToDeleted(repo, id);
  assert.equal(listCardTasks(repo).length, 0);
  assert.ok(existsSync(join(repo, ".moontasks", ".deleted", id, "metadata.json")));
});

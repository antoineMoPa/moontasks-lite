import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { findLaneOfTask } from "../lanes.js";
import { putTasksInLaneOfBody } from "../server/lane_routes.js";
import { readBoardConfig } from "./board_file.js";
import { addLaneToBoard, readBoardLanes, removeLaneFromBoard, renameLaneOnBoard, reorderBoardLanes, setTasksLane } from "./board_lanes.js";
import { createTaskFolder } from "./task_folders.js";
import { readTaskMetadata } from "./task_metadata.js";

function createEmptyRepo(): string {
  return mkdtempSync(join(tmpdir(), "moontasks-lite-lanes-"));
}

function readLaneLabels(repo: string): string[] {
  return readBoardLanes(readBoardConfig(repo)).map((lane) => lane.label);
}

function readBoardFile(repo: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(repo, ".moontasks", "board.json"), "utf8")) as Record<string, unknown>;
}

test("a board starts with one TASKS lane, which holds every card", () => {
  const repo = createEmptyRepo();
  assert.deepEqual(readLaneLabels(repo), ["TASKS"]);
  assert.equal(findLaneOfTask(undefined, readBoardLanes(readBoardConfig(repo))), "tasks");
});

test("a card whose lane is gone sits in the default lane", () => {
  assert.equal(findLaneOfTask("gone", [{ id: "tasks" }, { id: "product" }]), "tasks");
  assert.equal(findLaneOfTask("product", [{ id: "tasks" }, { id: "product" }]), "product");
});

test("lanes are added at the bottom, with ids of their own", () => {
  const repo = createEmptyRepo();
  assert.deepEqual(addLaneToBoard(repo, "Product work"), { id: "product_work", label: "Product work" });
  assert.equal(addLaneToBoard(repo, "product work").id, "product_work_2");
  assert.deepEqual(readLaneLabels(repo), ["TASKS", "Product work", "product work"]);
});

test("lanes are not tags: a board.json of tag names reads as the default lane alone", () => {
  const repo = createEmptyRepo();
  addLaneToBoard(repo, "x");
  const board = readBoardFile(repo);
  writeFileSync(join(repo, ".moontasks", "board.json"), JSON.stringify({ ...board, lanes: ["cancelled", "test"] }));
  assert.deepEqual(readLaneLabels(repo), ["TASKS"]);
});

test("renaming changes the label, not the id the cards name", () => {
  const repo = createEmptyRepo();
  const lane = addLaneToBoard(repo, "refactor");
  const id = createTaskFolder(repo, "split a file", "todo", "bottom");
  setTasksLane(repo, [id], lane.id);
  renameLaneOnBoard(repo, lane.id, "Cleanup");
  assert.deepEqual(readLaneLabels(repo), ["TASKS", "Cleanup"]);
  assert.equal(readTaskMetadata(repo, id)?.lane, "refactor");
});

test("the default lane can be renamed and moved, never removed", () => {
  const repo = createEmptyRepo();
  const product = addLaneToBoard(repo, "product");
  renameLaneOnBoard(repo, "tasks", "Inbox");
  reorderBoardLanes(repo, [product.id, "tasks"]);
  assert.deepEqual(readLaneLabels(repo), ["product", "Inbox"]);
  assert.throws(() => removeLaneFromBoard(repo, "tasks"), /default lane/);
});

test("a lane that holds cards cannot be removed; an empty one can, and the field goes with the last", () => {
  const repo = createEmptyRepo();
  const product = addLaneToBoard(repo, "product");
  const id = createTaskFolder(repo, "export csv", "todo", "bottom");
  setTasksLane(repo, [id], product.id);
  assert.throws(() => removeLaneFromBoard(repo, product.id), /move the 1 card of product out first/);
  setTasksLane(repo, [id], "tasks");
  assert.equal(readTaskMetadata(repo, id)?.lane, undefined);
  removeLaneFromBoard(repo, product.id);
  assert.equal("lanes" in readBoardFile(repo), false);
});

test("reordering must name every lane once", () => {
  const repo = createEmptyRepo();
  const product = addLaneToBoard(repo, "product");
  assert.throws(() => reorderBoardLanes(repo, [product.id]), /every lane/);
});

test("a move names a lane to put cards in it; without one they stay", () => {
  const repo = createEmptyRepo();
  const product = addLaneToBoard(repo, "product");
  const id = createTaskFolder(repo, "export csv", "todo", "bottom");
  putTasksInLaneOfBody(repo, [id], { lane: product.id });
  assert.equal(readTaskMetadata(repo, id)?.lane, "product");
  putTasksInLaneOfBody(repo, [id], {});
  assert.equal(readTaskMetadata(repo, id)?.lane, "product");
  assert.throws(() => putTasksInLaneOfBody(repo, [id], { lane: "nope" }), /no nope lane/);
});

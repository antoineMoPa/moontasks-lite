// board.json's `lanes`: the swimlanes, top to bottom, each an id and a label as a column. A card
// names its lane in its metadata. The default lane is always there; a lane that holds cards stays
// until they leave it, as a column.

import type { BoardConfig, BoardLane } from "../board_types.js";
import { createDefaultLane, DEFAULT_LANE_ID, DEFAULT_LANE_LABEL, findLaneOfTask } from "../lanes.js";
import { readBoardConfig, UserError, writeBoardConfig } from "./board_file.js";
import { listCardTasks } from "./task_folders.js";
import { readTaskMetadata, updateTaskMetadata } from "./task_metadata.js";

/** board.json's lanes, the default one among them; a board that lists none has just that one. */
export function readBoardLanes(config: BoardConfig): BoardLane[] {
  const listed = Array.isArray(config.lanes) ? config.lanes.filter(isBoardLane) : [];
  const lanes = listed.filter((lane, index) => listed.findIndex((other) => other.id === lane.id) === index);
  return lanes.some((lane) => lane.id === DEFAULT_LANE_ID) ? lanes : [createDefaultLane(), ...lanes];
}

/** Add a lane at the bottom. */
export function addLaneToBoard(repoPath: string, label: string): BoardLane {
  const config = readBoardConfig(repoPath);
  const lanes = readBoardLanes(config);
  const lane: BoardLane = { id: createUniqueLaneId(readLaneLabel(label), lanes), label: readLaneLabel(label) };
  writeBoardLanes(repoPath, config, [...lanes, lane]);
  return lane;
}

export function renameLaneOnBoard(repoPath: string, laneId: string, label: string): void {
  const config = readBoardConfig(repoPath);
  const lanes = readBoardLanes(config);
  findBoardLane(lanes, laneId).label = readLaneLabel(label);
  writeBoardLanes(repoPath, config, lanes);
}

export function reorderBoardLanes(repoPath: string, orderedIds: string[]): void {
  const config = readBoardConfig(repoPath);
  const lanes = readBoardLanes(config);
  const byId = new Map(lanes.map((lane) => [lane.id, lane]));
  if (orderedIds.length !== byId.size || !orderedIds.every((id) => byId.has(id))) {
    throw new UserError("the new order must name every lane once");
  }
  writeBoardLanes(repoPath, config, orderedIds.map((id) => byId.get(id)!));
}

/** Remove a lane that holds no card. The default lane stays: cards of no lane sit there. */
export function removeLaneFromBoard(repoPath: string, laneId: string): void {
  const config = readBoardConfig(repoPath);
  const lanes = readBoardLanes(config);
  const lane = findBoardLane(lanes, laneId);
  if (lane.id === DEFAULT_LANE_ID) throw new UserError("the board keeps its default lane: cards of no lane sit there");
  const held = countLaneTasks(repoPath, lanes, lane.id, config);
  if (held > 0) throw new UserError(`move the ${held} card${held === 1 ? "" : "s"} of ${lane.label} out first`);
  writeBoardLanes(repoPath, config, lanes.filter((each) => each !== lane));
}

/** Put cards in a lane; the default lane is no lane at all in their metadata. */
export function setTasksLane(repoPath: string, taskIds: string[], laneId: string): void {
  const lane = findBoardLane(readBoardLanes(readBoardConfig(repoPath)), laneId);
  for (const id of taskIds) {
    if (!readTaskMetadata(repoPath, id)) throw new UserError(`no task ${id}`);
    updateTaskMetadata(repoPath, id, (metadata) => {
      if (lane.id === DEFAULT_LANE_ID) delete metadata.lane;
      else metadata.lane = lane.id;
    });
  }
}

/** The cards on the board's columns that sit in a lane. */
function countLaneTasks(repoPath: string, lanes: BoardLane[], laneId: string, config: BoardConfig): number {
  const columnIds = new Set(config.columns.map((column) => column.id));
  return listCardTasks(repoPath).filter(
    (task) => columnIds.has(task.metadata.status ?? "") && findLaneOfTask(task.metadata.lane, lanes) === laneId,
  ).length;
}

function findBoardLane(lanes: BoardLane[], laneId: string): BoardLane {
  const lane = lanes.find((each) => each.id === laneId);
  if (!lane) throw new UserError(`the board has no ${laneId} lane`);
  return lane;
}

function readLaneLabel(label: string): string {
  const trimmed = label.trim();
  if (!trimmed) throw new UserError("a lane needs a name");
  return trimmed;
}

function createUniqueLaneId(label: string, lanes: BoardLane[]): string {
  const base = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "lane";
  let id = base;
  for (let suffix = 2; lanes.some((lane) => lane.id === id); suffix += 1) id = `${base}_${suffix}`;
  return id;
}

/** Only the default lane, as it starts: the field goes, and board.json reads as before lanes. */
function writeBoardLanes(repoPath: string, config: BoardConfig, lanes: BoardLane[]): void {
  const onlyDefault = lanes.length === 1 && lanes[0]!.id === DEFAULT_LANE_ID && lanes[0]!.label === DEFAULT_LANE_LABEL && Object.keys(lanes[0]!).length === 2;
  if (onlyDefault) delete config.lanes;
  else config.lanes = lanes;
  writeBoardConfig(repoPath, config);
}

function isBoardLane(value: unknown): value is BoardLane {
  return typeof value === "object" && value !== null && typeof (value as BoardLane).id === "string" && typeof (value as BoardLane).label === "string";
}

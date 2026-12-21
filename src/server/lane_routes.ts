// The board's swimlanes over HTTP: add, rename, reorder, remove, and the lane moved cards take.

import { UserError } from "../store/board_file.js";
import { addLaneToBoard, removeLaneFromBoard, renameLaneOnBoard, reorderBoardLanes, setTasksLane } from "../store/board_lanes.js";
import type { ApiHandler, JsonBody } from "./review_routes.js";

export function buildLaneRoutes(repoPath: string): Array<[string, RegExp, ApiHandler]> {
  return [
    ["POST", /^\/api\/lanes$/, (_, body) => addLaneToBoard(repoPath, readLaneLabel(body))],
    ["PUT", /^\/api\/lanes\/order$/, (_, body) => {
      const ids = Array.isArray(body.ids) ? body.ids.filter((id): id is string => typeof id === "string") : [];
      reorderBoardLanes(repoPath, ids);
    }],
    ["PATCH", /^\/api\/lanes\/([^/]+)$/, ([id], body) => renameLaneOnBoard(repoPath, id!, readLaneLabel(body))],
    ["DELETE", /^\/api\/lanes\/([^/]+)$/, ([id]) => removeLaneFromBoard(repoPath, id!)],
  ];
}

/** A move or a new card that names a `lane` puts the cards in it; without one, they stay where they are. */
export function putTasksInLaneOfBody(repoPath: string, taskIds: string[], body: JsonBody): void {
  if (!("lane" in body)) return;
  if (typeof body.lane !== "string") throw new UserError("lane must be a lane's id");
  setTasksLane(repoPath, taskIds, body.lane);
}

function readLaneLabel(body: JsonBody): string {
  if (typeof body.label !== "string" || !body.label.trim()) throw new UserError("a lane needs a name");
  return body.label;
}

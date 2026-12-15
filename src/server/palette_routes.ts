// The palette's own API: its history (GET, POST a record) and `! line` shell runs.

import { UserError } from "../store/board_file.js";
import { parseHistoryRecord, readProjectHistory, recordInProjectHistory } from "./palette_history.js";
import { isPaletteShellOn, readShellRun, startShellLine, stopShellRun } from "./palette_shell.js";
import type { ApiHandler } from "./review_routes.js";

export function buildPaletteRoutes(repoPath: string): Array<[string, RegExp, ApiHandler]> {
  return [
    ["GET", /^\/api\/palette\/history$/, () => ({ entries: readProjectHistory(repoPath), shell: isPaletteShellOn(repoPath) })],
    ["POST", /^\/api\/palette\/history$/, (_, body) => {
      const record = parseHistoryRecord(body);
      if (!record) throw new UserError("not a history record");
      recordInProjectHistory(repoPath, record);
    }],
    ["POST", /^\/api\/palette\/shell$/, (_, body) => startShellLine(repoPath, typeof body.line === "string" ? body.line.trim() : "")],
    ["GET", /^\/api\/palette\/shell\/([^/]+)$/, ([id]) => readShellRun(id!)],
    ["DELETE", /^\/api\/palette\/shell\/([^/]+)$/, ([id]) => stopShellRun(id!)],
  ];
}

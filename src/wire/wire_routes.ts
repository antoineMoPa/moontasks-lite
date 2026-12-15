// The Wire tab's API: the file's text, who a line from the person would reach, and sending one
// (moon's open_wire, list_working_agents and tell_working_agents).

import type { PtyRegistry } from "../agents/pty_sessions.js";
import { UserError } from "../store/board_file.js";
import type { ApiHandler, JsonBody } from "../server/review_routes.js";
import { askToTell, isProcessAlive } from "./instance_socket.js";
import { tellTerminalLine } from "./told_lines.js";
import { listWorkingAgents, tellWorkingAgents, type IsShellHeld, type ToldResult } from "./wire_agents.js";
import { ensureWireFile, readWireText, WIRE_POST_COMMAND } from "./wire_broadcasts.js";
import { WireError } from "./wire_lines.js";

export interface WireText {
  path: string;
  text: string;
  /** The command that is the file's only writer: the tab is read-only and says so. */
  onlyWrittenBy: string;
}

export function buildWireRoutes(repoPath: string, ptys: PtyRegistry): Array<[string, RegExp, ApiHandler]> {
  return [
    ["GET", /^\/api\/wire$/, (): WireText => ({ path: ensureWireFile(repoPath), text: readWireText(repoPath), onlyWrittenBy: WIRE_POST_COMMAND })],
    ["GET", /^\/api\/wire\/working-agents$/, () => ({ handles: listWorkingAgents(repoPath, describeShellHeld(ptys)).map((agent) => agent.handle) })],
    ["POST", /^\/api\/wire\/broadcast$/, (_, body) => broadcastPersonLine(repoPath, ptys, readLine(body))],
  ];
}

/** A shell this server holds is typed into here; one another process holds, over its socket. */
async function broadcastPersonLine(repoPath: string, ptys: PtyRegistry, line: string): Promise<ToldResult> {
  try {
    return await tellWorkingAgents(repoPath, line, async (agent, told) => {
      if (agent.heldBy === process.pid) tellTerminalLine(ptys, agent.terminalId, told);
      else await askToTell(agent.heldBy, agent.terminalId, told);
    }, describeShellHeld(ptys));
  } catch (error) {
    if (error instanceof WireError) throw new UserError(error.message);
    throw error;
  }
}

/**
 * moon takes an ended shell off its run; lite keeps the run's terminal id, so a shell of this
 * server counts while its PTY runs, and another process's while that process lives.
 */
function describeShellHeld(ptys: PtyRegistry): IsShellHeld {
  return (owner, terminalId) => (owner === process.pid ? ptys.isSessionRunning(terminalId) : isProcessAlive(owner));
}

function readLine(body: JsonBody): string {
  return typeof body.line === "string" ? body.line : "";
}

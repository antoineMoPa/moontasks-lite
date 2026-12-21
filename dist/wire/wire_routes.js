// The Wire tab's API: the file's text, who a line from the person would reach, and sending one
// (moon's open_wire, list_working_agents and tell_working_agents).
import { UserError } from "../store/board_file.js";
import { askToTell, isProcessAlive } from "./instance_socket.js";
import { tellTerminalLine } from "./told_lines.js";
import { listWorkingAgents, tellWorkingAgents } from "./wire_agents.js";
import { ensureWireFile, readWireText, WIRE_POST_COMMAND } from "./wire_broadcasts.js";
import { WireError } from "./wire_lines.js";
export function buildWireRoutes(repoPath, ptys) {
    return [
        ["GET", /^\/api\/wire$/, () => ({ path: ensureWireFile(repoPath), text: readWireText(repoPath), onlyWrittenBy: WIRE_POST_COMMAND })],
        ["GET", /^\/api\/wire\/working-agents$/, () => ({ handles: listWorkingAgents(repoPath, describeShellHeld(ptys)).map((agent) => agent.handle) })],
        ["POST", /^\/api\/wire\/broadcast$/, (_, body) => broadcastPersonLine(repoPath, ptys, readLine(body))],
    ];
}
/** A shell this server holds is typed into here; one another process holds, over its socket. */
async function broadcastPersonLine(repoPath, ptys, line) {
    try {
        return await tellWorkingAgents(repoPath, line, async (agent, told) => {
            if (agent.heldBy === process.pid)
                tellTerminalLine(ptys, agent.terminalId, told);
            else
                await askToTell(agent.heldBy, agent.terminalId, told);
        }, describeShellHeld(ptys));
    }
    catch (error) {
        if (error instanceof WireError)
            throw new UserError(error.message);
        throw error;
    }
}
/**
 * moon takes an ended shell off its run; lite keeps the run's terminal id, so a shell of this
 * server counts while its PTY runs, and another process's while that process lives.
 */
function describeShellHeld(ptys) {
    return (owner, terminalId) => (owner === process.pid ? ptys.isSessionRunning(terminalId) : isProcessAlive(owner));
}
function readLine(body) {
    return typeof body.line === "string" ? body.line : "";
}

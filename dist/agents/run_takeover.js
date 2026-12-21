// Taking over an agent another live moon holds (a server whose window was closed, an older
// lite, classic moon): end its claude, found by the `--session-id` it was started with, so this
// server can `claude --resume` the same session.
import { execFileSync } from "node:child_process";
const STOP_WAIT_MS = 5000;
const POLL_MS = 100;
/** Pids whose command line carries `--session-id <id>` or `--resume <id>`: that claude. */
export function findAgentPidsOfSession(sessionId, processList = readProcessList()) {
    const pids = [];
    for (const line of processList.split("\n")) {
        const match = /^\s*(\d+)\s+(.*)$/.exec(line);
        if (!match)
            continue;
        const command = match[2];
        if (command.includes(`--session-id ${sessionId}`) || command.includes(`--resume ${sessionId}`))
            pids.push(Number(match[1]));
    }
    return pids.filter((pid) => pid !== process.pid);
}
/** Hang up the session's claude (it saves its session on SIGHUP), then kill what is left. */
export async function stopAgentOfSessionElsewhere(sessionId) {
    const pids = findAgentPidsOfSession(sessionId);
    sendSignalToPids(pids, "SIGHUP");
    const deadline = Date.now() + STOP_WAIT_MS;
    while (Date.now() < deadline && pids.some(isPidAlive))
        await new Promise((done) => setTimeout(done, POLL_MS));
    sendSignalToPids(pids.filter(isPidAlive), "SIGKILL");
}
function readProcessList() {
    if (process.platform === "win32")
        return "";
    return execFileSync("ps", ["-axo", "pid=,command="], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
}
function sendSignalToPids(pids, signal) {
    for (const pid of pids) {
        try {
            process.kill(pid, signal);
        }
        catch {
            // Gone already.
        }
    }
}
function isPidAlive(pid) {
    try {
        process.kill(pid, 0);
        return true;
    }
    catch {
        return false;
    }
}

// How one process of the board reaches the one holding an agent's shell, as moon_core
// instances/mod.rs does: a unix socket at `~/.moontasks/instances/<pid>.sock`, one JSON line
// asked and one JSON line answered per connection. A lite server listens on its own, as a
// `moon serve` does, so moon can type a wire line into a lite agent's shell and back.
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
/** moon's WINDOW_ENV: the pid of the process whose shell this is, written into every shell. */
export const WINDOW_ENV = "MOON_INSTANCE";
/** moon's ANSWER_TIMEOUT. */
export const ANSWER_TIMEOUT_MS = 2000;
/** A lite server writes this beside moon's records, under a name moon does not read. */
const LITE_RECORD_SUFFIX = ".lite";
/** What a lite server calls itself in the window record moon reads (moon's `Instance.program`). */
export const LITE_PROGRAM = "moontasks-lite";
/** A lite server's refusal of `board_url` before it listens. */
export const STILL_STARTING = "this board is still starting";
/** `~/.moontasks/instances`, or the directory tests point MOONTASKS_LITE_INSTANCES_DIR at. */
export function findInstancesDir() {
    return process.env.MOONTASKS_LITE_INSTANCES_DIR || join(process.env.HOME || homedir(), ".moontasks", "instances");
}
export function describeSocketPath(pid) {
    return join(findInstancesDir(), `${pid}.sock`);
}
/** Ask the process `pid` something and wait `withinMs` for its one-line answer. */
export function askMoonProcess(pid, ask, withinMs = ANSWER_TIMEOUT_MS) {
    const path = describeSocketPath(pid);
    return new Promise((resolveAnswer, reject) => {
        let received = "";
        let settled = false;
        const socket = createConnection(path);
        const finish = (error, answer) => {
            if (settled)
                return;
            settled = true;
            clearTimeout(timer);
            socket.destroy();
            if (error)
                reject(error);
            else
                resolveAnswer(answer);
        };
        const timer = setTimeout(() => finish(new Error("the window said nothing")), withinMs);
        socket.on("connect", () => socket.write(`${JSON.stringify(ask)}\n`));
        socket.on("data", (data) => {
            received += data.toString("utf8");
            const end = received.indexOf("\n");
            if (end < 0)
                return;
            const line = received.slice(0, end).trim();
            try {
                finish(null, JSON.parse(line));
            }
            catch {
                finish(new Error(`the window answered with ${JSON.stringify(`${line}\n`)}`));
            }
        });
        socket.on("error", (error) => finish(new Error(`failed to reach ${path}: ${error.message}`)));
        socket.on("end", () => finish(new Error("the window said nothing")));
    });
}
/** moon's `wire`: only the moon holding the shell will do, so its refusal is the answer. */
export async function askToWire(pid, ask) {
    let answer;
    try {
        answer = await askMoonProcess(pid, ask);
    }
    catch (error) {
        throw new Error(`the moon holding that shell (process ${pid}) did not answer: ${describeError(error)}`);
    }
    if (answer.answer === "wired")
        return;
    if (answer.answer === "refused")
        throw new Error(`the moon holding that shell (process ${pid}) refused the line: ${answer.reason}`);
    throw new Error(`the moon answered a line of the wire with ${JSON.stringify(answer)}`);
}
/** moon's `ask_about_an_agent`. */
async function askAboutAnAgent(pid, ask) {
    let answer;
    try {
        answer = await askMoonProcess(pid, ask);
    }
    catch (error) {
        throw new Error(`the moon (process ${pid}) did not answer - one started by an older moon does not know what was asked, and has to be restarted: ${describeError(error)}`);
    }
    if (answer.answer === "refused")
        throw new Error(`the moon (process ${pid}) refused: ${answer.reason}`);
    return answer;
}
/** moon's `instances::tell`: have the process holding a shell type a line into it and send it. */
export async function askToTell(pid, terminalId, line) {
    const answer = await askAboutAnAgent(pid, { ask: "tell", terminal_id: terminalId, line });
    if (answer.answer !== "told")
        throw new Error(`the moon answered a line for a shell with ${JSON.stringify(answer)}`);
}
export async function askShown(pid, terminalId, wanted) {
    const answer = await askAboutAnAgent(pid, { ask: "shown", terminal_id: terminalId, wanted });
    if (answer.answer !== "shown")
        throw new Error(`the moon answered a look at a shell with ${JSON.stringify(answer)}`);
    return answer.text;
}
export async function askToStartAgent(pid, repoPath, taskId, agent, prompt) {
    const ask = { ask: "start_agent", repo_path: repoPath, task_id: taskId, agent, ...(prompt ? { prompt } : {}) };
    const answer = await askAboutAnAgent(pid, ask);
    if (answer.answer !== "started")
        throw new Error(`the moon answered a start with ${JSON.stringify(answer)}`);
    return { run: answer.run, prompted: answer.prompted === true };
}
export function describeError(error) {
    return error instanceof Error ? error.message : String(error);
}
/**
 * Listen on this process's socket, answering each ask with `answerAsk`, and write a record of
 * the repo it serves so a lite CLI outside its shells can find it. Both go on close.
 */
export function listenOnOwnSocket(repoPath, answerAsk) {
    const dir = findInstancesDir();
    mkdirSync(dir, { recursive: true });
    const path = describeSocketPath(process.pid);
    // A pid handed out again may have left its socket behind.
    rmSync(path, { force: true });
    const server = createServer((socket) => answerOneAsk(socket, answerAsk));
    server.on("error", (error) => process.stderr.write(`moontasks-lite: the wire's socket failed: ${error.message}\n`));
    server.listen(path);
    const recordPath = join(dir, `${process.pid}${LITE_RECORD_SUFFIX}`);
    writeFileSync(recordPath, `${JSON.stringify({ pid: process.pid, repo_path: repoPath })}\n`);
    // moon's own window record, so `moon edit` typed in one of this server's shells opens here.
    const windowRecordPath = join(dir, `${process.pid}.json`);
    writeFileSync(windowRecordPath, `${JSON.stringify(describeOwnWindowRecord(repoPath), null, 2)}\n`);
    return {
        close() {
            server.close();
            rmSync(path, { force: true });
            rmSync(recordPath, { force: true });
            rmSync(windowRecordPath, { force: true });
        },
    };
}
function answerOneAsk(socket, answerAsk) {
    let received = "";
    socket.setTimeout(ANSWER_TIMEOUT_MS, () => socket.destroy());
    socket.on("error", () => socket.destroy());
    socket.on("data", (data) => {
        received += data.toString("utf8");
        const end = received.indexOf("\n");
        if (end < 0)
            return;
        socket.removeAllListeners("data");
        let ask;
        try {
            ask = JSON.parse(received.slice(0, end).trim());
        }
        catch {
            socket.destroy();
            return;
        }
        answerAsk(ask)
            .catch((error) => ({ answer: "refused", reason: describeError(error) }))
            .then((answer) => socket.end(`${JSON.stringify(answer)}\n`));
    });
}
/** The lite servers serving this repo, by their records, live ones only. */
export function findLiteServersOfRepo(repoPath) {
    const dir = findInstancesDir();
    if (!existsSync(dir))
        return [];
    const found = [];
    for (const name of readdirSync(dir)) {
        if (!name.endsWith(LITE_RECORD_SUFFIX))
            continue;
        try {
            const record = JSON.parse(readFileSync(join(dir, name), "utf8"));
            if (typeof record.pid === "number" && record.repo_path === repoPath && isProcessAlive(record.pid))
                found.push(record.pid);
        }
        catch {
            // A record being written right now: the next look reads it.
        }
    }
    return found;
}
/** The repo the lite server `pid` serves, by its record, or null when it left none. */
export function readLiteServerRepo(pid) {
    try {
        const record = JSON.parse(readFileSync(join(findInstancesDir(), `${pid}${LITE_RECORD_SUFFIX}`), "utf8"));
        return typeof record.repo_path === "string" ? record.repo_path : null;
    }
    catch {
        return null;
    }
}
function describeOwnWindowRecord(repoPath) {
    let projectPath = repoPath;
    try {
        projectPath = realpathSync(repoPath);
    }
    catch {
        // A repo that is not there yet keeps the name it was given.
    }
    return { pid: process.pid, program: LITE_PROGRAM, project_path: projectPath, focused_at_unix: 0 };
}
/** moon's `running`: every `<pid>.json` record of a live process, moon's windows and lite servers. */
export function listRunningWindows() {
    const dir = findInstancesDir();
    if (!existsSync(dir))
        return [];
    const windows = [];
    for (const name of readdirSync(dir)) {
        if (!name.endsWith(".json"))
            continue;
        try {
            const record = JSON.parse(readFileSync(join(dir, name), "utf8"));
            if (typeof record.pid !== "number" || typeof record.project_path !== "string" || !isProcessAlive(record.pid))
                continue;
            windows.push({ pid: record.pid, program: record.program ?? "moon", project_path: record.project_path, focused_at_unix: record.focused_at_unix ?? 0 });
        }
        catch {
            // Not a record moon wrote whole.
        }
    }
    return windows;
}
/** moon's windows open on this repo, newest focus first: `<pid>.json` records. */
export function findMoonWindowsOfRepo(repoPath) {
    return listRunningWindows()
        .filter((window) => window.project_path === repoPath)
        .sort((a, b) => b.focused_at_unix - a.focused_at_unix)
        .map((window) => window.pid);
}
/** Signal 0: there, or somebody else's (EPERM), is not gone. */
export function isProcessAlive(pid) {
    try {
        process.kill(pid, 0);
        return true;
    }
    catch (error) {
        return error.code === "EPERM";
    }
}

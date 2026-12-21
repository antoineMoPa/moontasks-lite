// The wire's broadcasts, kept in `.moontasks/messageboard.txt` as moon_core
// moontasks/wire/broadcasts.rs keeps them: the latest KEPT_LINES lines, oldest first, every one
// in the wire's shape. A line of any other shape (one written by hand) stops the post.
//
// moon takes flock(2) on the file from before it reads it until it has written it back. Node
// has no flock, so the read-and-write runs in a child under the system's lock command
// (`lockf -k` on macOS, `flock` on Linux): the same lock, so moon and lite posts never cross.
import { spawnSync } from "node:child_process";
import { closeSync, existsSync, ftruncateSync, openSync, readFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ensureTasksRoot, findTasksRoot } from "../store/board_file.js";
import { checkOneLine, formatWireStamp, isWireLine, KEPT_LINES, WIRE_FILE_NAME, WireError } from "./wire_lines.js";
/** The command a lite agent posts with, named in what is said about a hand-written line. */
export const WIRE_POST_COMMAND = "moontasks-lite wire post";
/** The child's exit code for a post refused because of the file: its stderr says why. */
const REFUSED_EXIT_CODE = 3;
const LOCKED_WRITE_SCRIPT = fileURLToPath(new URL("./wire_locked_write.js", import.meta.url));
export function describeWireFilePath(repoPath) {
    return join(findTasksRoot(repoPath), WIRE_FILE_NAME);
}
/** moon's `ensure_wire_file`: the file is there, empty if nobody has posted. */
export function ensureWireFile(repoPath) {
    const path = join(ensureTasksRoot(repoPath), WIRE_FILE_NAME);
    closeSync(openSync(path, "a"));
    return path;
}
export function readWireText(repoPath) {
    const path = describeWireFilePath(repoPath);
    return existsSync(path) ? readFileSync(path, "utf8") : "";
}
/** Post a line to every agent of the board, signed with the handle of the task posting it. */
export function postBroadcastLine(repoPath, handle, message, at = new Date()) {
    const text = checkOneLine(message);
    const line = `${formatWireStamp(at)} @${handle}: ${text}`;
    // Nothing is written that the next post would refuse to read back.
    if (!isWireLine(line))
        throw new WireError(`@${handle} cannot sign a line of the wire: a handle is one word`);
    const path = ensureWireFile(repoPath);
    const lock = findLockCommand(path);
    if (!lock)
        return appendLineToWireFile(path, line);
    const ran = spawnSync(lock.file, [...lock.args, process.execPath, LOCKED_WRITE_SCRIPT, path, line], { encoding: "utf8" });
    if (ran.status === 0)
        return;
    const said = (ran.stderr || ran.error?.message || `exit ${ran.status}`).trim();
    if (ran.status === REFUSED_EXIT_CODE)
        throw new WireError(said);
    throw new Error(`failed to write ${path}: ${said}`);
}
/** The system command that holds flock(2) on `path` while it runs another, if there is one. */
function findLockCommand(path) {
    if (process.platform === "darwin" || process.platform === "freebsd") {
        return existsSync("/usr/bin/lockf") ? { file: "/usr/bin/lockf", args: ["-k", path] } : null;
    }
    if (process.platform === "linux") {
        for (const file of ["/usr/bin/flock", "/bin/flock"])
            if (existsSync(file))
                return { file, args: [path] };
    }
    return null;
}
/**
 * Read the file, check each line is the wire's, add `line` and keep the latest KEPT_LINES.
 * Runs under the lock the lock command holds; the lock is advisory, so this needs no descriptor
 * of its own on it. Truncated and written in place, as moon does, so the lock's file stays.
 */
export function appendLineToWireFile(path, line) {
    const lines = [...listKeptLines(existsSync(path) ? readFileSync(path, "utf8") : "", path), line];
    const written = lines.slice(Math.max(0, lines.length - KEPT_LINES)).map((each) => `${each}\n`).join("");
    const descriptor = openSync(path, existsSync(path) ? "r+" : "w");
    try {
        ftruncateSync(descriptor, 0);
        writeSync(descriptor, written, 0, "utf8");
    }
    finally {
        closeSync(descriptor);
    }
}
/** The lines the file holds, or the first one that is not as a post writes it. */
export function listKeptLines(kept, path) {
    const lines = [];
    const pieces = kept.split(/(?<=\n)/);
    pieces.forEach((written, index) => {
        if (!written)
            return;
        const number = index + 1;
        if (!written.endsWith("\n")) {
            throw new WireError(`${path} line ${number} does not end in a line break, so it was written by hand: \`${WIRE_POST_COMMAND}\` is the only writer of that file. Put the line right or take it out`);
        }
        const line = written.slice(0, -1);
        if (!isWireLine(line)) {
            throw new WireError(`${path} line ${number} is not a line of the wire, so it was written by hand: \`${WIRE_POST_COMMAND}\` is the only writer of that file. Put the line right or take it out`);
        }
        lines.push(line);
    });
    return lines;
}
export { REFUSED_EXIT_CODE };

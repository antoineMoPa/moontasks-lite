// The shells this server holds: one PTY each, with the recent output kept so a page that
// reloads or reopens a tab gets its screen back.
import { randomBytes } from "node:crypto";
import * as pty from "@lydell/node-pty";
import { AGENT_QUIET_SECS } from "../board_types.js";
import { findProcessesOfShell, findSurvivingProcesses, isAnyProcessAlive, readProcessTable, sendSignalToProcesses, } from "./process_tree.js";
import { renderTerminalText } from "./terminal_text.js";
import { addUtf8LocaleToEnv } from "./utf8_locale.js";
const REPLAY_LIMIT_CHARS = 256 * 1024;
/** An ended shell stays listed this long so its tab can show how it ended. */
const ENDED_LINGER_MS = 60_000;
const SPAWN_FALLBACK_MS = 3000;
/** moon's graceful stop: SIGHUP, then SIGKILL to what is still there after this long. */
const STOP_GRACE_MS = 3000;
const STOP_POLL_MS = 50;
/** The type-ahead waits for this much silence: the agent has drawn its input box. */
const TYPE_AHEAD_QUIET_MS = 250;
/** It types anyway once this long has passed since the process started. */
const TYPE_AHEAD_DEADLINE_MS = 3000;
const TYPE_AHEAD_POLL_MS = 20;
export class PtySession {
    launch;
    onEnded;
    id;
    exitCode = null;
    process = null;
    replay = [];
    replayLength = 0;
    /** The size it draws at now, for reading its output back as a terminal shows it. */
    cols = 120;
    rows = 32;
    listeners = new Set();
    fallbackTimer;
    spawnedAtMs = null;
    /** When the process last printed: how the type-ahead and the quiet dot tell it waits. */
    lastOutputAtMs = null;
    /** A person typed into it: the type-ahead is called off. */
    typedInto = false;
    pendingTypeAhead = null;
    quietTimer = null;
    /** Called once the process has printed nothing for AGENT_QUIET_SECS. */
    onQuiet = null;
    /** The last OSC 9 / OSC 777 notification it printed since it was last typed into (moon's attention). */
    lastNotification = null;
    /** A person's keys reached it: a hook's run is theirs now and is never closed for them. */
    wasTypedIntoByPerson = false;
    notificationTail = "";
    /** When a person last typed into it: a told wire line waits 5 s after (moon's told.rs). */
    lastTypedIntoAtMs = null;
    /**
     * The process starts at the first terminal's size, from its first resize message: an agent
     * drawn at a guessed size and then reflowed to the real one comes out garbled. With no
     * terminal attached it starts anyway after a few seconds, at the launch's size.
     */
    constructor(id, launch, onEnded) {
        this.launch = launch;
        this.onEnded = onEnded;
        this.id = id;
        this.fallbackTimer = setTimeout(() => this.spawnProcess(launch.cols ?? 120, launch.rows ?? 32), SPAWN_FALLBACK_MS);
    }
    get isRunning() {
        return this.exitCode === null;
    }
    readReplayOutput() {
        return this.replay.join("");
    }
    attachListener(listener) {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }
    /**
     * A person's keystrokes. A terminal's answer to the program's own query (an escape sequence
     * such as a device-attributes reply) is not typing, so it does not call off the type-ahead.
     */
    writeInput(data) {
        if (!this.isRunning)
            return;
        if (!data.startsWith("\x1b")) {
            this.typedInto = true;
            this.wasTypedIntoByPerson = true;
            this.lastTypedIntoAtMs = Date.now();
            this.lastNotification = null;
        }
        this.process?.write(data);
    }
    /** Text typed on somebody else's behalf (a told wire line): not a person's typing. */
    writeToldText(data) {
        if (!this.isRunning || !this.process)
            return false;
        this.process.write(data);
        return true;
    }
    /** When the process started, or null before its first size arrived. */
    get startedAtMs() {
        return this.spawnedAtMs;
    }
    get agentKind() {
        return this.launch.agent ?? null;
    }
    /**
     * Types text into the program once it has drawn a box to take it, as moon does with the card's
     * title: after a quarter second of silence, or 3s after it started; never with Enter, and not
     * at all once the person has typed.
     */
    typeTextWhenInputReady(text) {
        this.pendingTypeAhead = text;
        if (this.process)
            this.waitToTypeAhead();
    }
    /** Seconds since the process last printed, while it runs. */
    describeQuietSeconds() {
        if (!this.isRunning || this.lastOutputAtMs === null)
            return null;
        return Math.floor((Date.now() - this.lastOutputAtMs) / 1000);
    }
    waitToTypeAhead() {
        const text = this.pendingTypeAhead;
        if (text === null)
            return;
        const poll = () => {
            if (!this.isRunning || this.typedInto)
                return;
            const now = Date.now();
            const quiet = this.lastOutputAtMs !== null && now - this.lastOutputAtMs >= TYPE_AHEAD_QUIET_MS;
            const late = now - (this.spawnedAtMs ?? now) >= TYPE_AHEAD_DEADLINE_MS;
            if (quiet || late) {
                this.pendingTypeAhead = null;
                this.process?.write(text);
            }
            else
                setTimeout(poll, TYPE_AHEAD_POLL_MS).unref();
        };
        setTimeout(poll, TYPE_AHEAD_POLL_MS).unref();
    }
    resizeTerminal(cols, rows) {
        if (!this.isRunning)
            return;
        const safeCols = Math.max(2, Math.min(1000, Math.floor(cols)));
        const safeRows = Math.max(1, Math.min(500, Math.floor(rows)));
        this.cols = safeCols;
        this.rows = safeRows;
        if (this.process)
            this.process.resize(safeCols, safeRows);
        else
            this.spawnProcess(safeCols, safeRows);
    }
    /**
     * Hangs up the shell and all it started first, so an agent like codex can save its session and
     * resume later, then kills what is still there after STOP_GRACE_MS. Done once nothing is left.
     */
    async stopProcess(table) {
        if (!this.isRunning)
            return;
        const child = this.process;
        if (!child)
            return this.markEnded(-1);
        if (process.platform === "win32")
            return child.kill();
        const started = findProcessesOfShell(child.pid, table ?? readProcessTable());
        this.signalShellGroup(child, "SIGHUP");
        sendSignalToProcesses(started.filter((row) => row.pgid !== child.pid), "SIGHUP");
        const deadline = Date.now() + STOP_GRACE_MS;
        while (this.isRunning || isAnyProcessAlive(started)) {
            if (Date.now() >= deadline) {
                sendSignalToProcesses(findSurvivingProcesses(started, readProcessTable()), "SIGKILL");
                if (this.isRunning)
                    this.signalShellGroup(child, "SIGKILL");
                return;
            }
            await new Promise((wake) => setTimeout(wake, STOP_POLL_MS));
        }
    }
    signalShellGroup(child, signal) {
        try {
            process.kill(-child.pid, signal);
        }
        catch {
            try {
                child.kill(signal);
            }
            catch {
                // Gone already.
            }
        }
    }
    spawnProcess(cols, rows) {
        clearTimeout(this.fallbackTimer);
        if (this.process || !this.isRunning)
            return;
        try {
            this.cols = cols;
            this.rows = rows;
            this.process = pty.spawn(this.launch.file, this.launch.args, {
                name: "xterm-256color",
                cols,
                rows,
                cwd: this.launch.cwd,
                env: addUtf8LocaleToEnv(this.launch.env),
            });
        }
        catch (error) {
            this.keepReplayOutput(`moontasks-lite could not start ${this.launch.file}: ${String(error)}\r\n`);
            this.markEnded(-1);
            return;
        }
        this.spawnedAtMs = Date.now();
        if (this.pendingTypeAhead !== null)
            this.waitToTypeAhead();
        this.process.onData((data) => {
            this.lastOutputAtMs = Date.now();
            this.restartQuietTimer();
            this.noteNotifications(data);
            this.keepReplayOutput(data);
            for (const listener of this.listeners)
                listener.onOutput(data);
        });
        this.process.onExit(({ exitCode }) => this.markEnded(exitCode));
    }
    /** The text it printed lately, laid out as its terminal shows it: a hook run's kept output. */
    readPlainOutput() {
        return renderTerminalText(this.readReplayOutput(), this.cols, this.rows);
    }
    noteNotifications(data) {
        const text = this.notificationTail + data;
        const pattern = /\x1b\](?:9|777;notify);([^\x07\x1b]*)(?:\x07|\x1b\\)/g;
        let match;
        let consumed = 0;
        while ((match = pattern.exec(text))) {
            // OSC 9;4 is a progress report, not a notification.
            if (!/^4;/.test(match[1]))
                this.lastNotification = match[1].trim();
            consumed = pattern.lastIndex;
        }
        const open = text.lastIndexOf("\x1b]");
        this.notificationTail = open >= consumed && text.length - open < 1024 ? text.slice(open) : "";
    }
    restartQuietTimer() {
        if (!this.onQuiet)
            return;
        if (this.quietTimer)
            clearTimeout(this.quietTimer);
        this.quietTimer = setTimeout(() => {
            if (this.isRunning)
                this.onQuiet?.();
        }, AGENT_QUIET_SECS * 1000 + 100);
        this.quietTimer.unref();
    }
    markEnded(exitCode) {
        clearTimeout(this.fallbackTimer);
        if (this.quietTimer)
            clearTimeout(this.quietTimer);
        this.exitCode = exitCode;
        for (const listener of this.listeners)
            listener.onExit(exitCode);
        this.onEnded(this);
    }
    keepReplayOutput(data) {
        this.replay.push(data);
        this.replayLength += data.length;
        while (this.replayLength > REPLAY_LIMIT_CHARS && this.replay.length > 1) {
            this.replayLength -= this.replay.shift().length;
        }
    }
}
/** Text without escape sequences and carriage returns: what a screen of it reads as. */
export function stripTerminalCodes(text) {
    return text
        .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
        .replace(/\x1b\[[0-?]*[ -\/]*[@-~]/g, "")
        .replace(/\x1b[@-Z\\-_]/g, "")
        .replace(/\r+\n/g, "\n")
        .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");
}
/** Every shell of this server, by terminal id. */
export class PtyRegistry {
    onSessionsChanged;
    sessions = new Map();
    constructor(onSessionsChanged) {
        this.onSessionsChanged = onSessionsChanged;
    }
    startSession(launch) {
        const id = `terminal-${randomBytes(5).toString("hex")}`;
        const session = new PtySession(id, launch, (ended) => {
            this.onSessionsChanged();
            setTimeout(() => {
                if (this.sessions.get(ended.id) === ended)
                    this.sessions.delete(ended.id);
            }, ENDED_LINGER_MS).unref();
        });
        this.sessions.set(id, session);
        this.onSessionsChanged();
        return session;
    }
    /** An agent's session redraws the board once it goes quiet, so its dot turns amber. */
    redrawBoardWhenQuiet(session) {
        session.onQuiet = () => this.onSessionsChanged();
    }
    findSession(id) {
        return this.sessions.get(id);
    }
    isSessionRunning(id) {
        return !!id && !!this.sessions.get(id)?.isRunning;
    }
    /** Done once every shell, and what it started, is gone. */
    async stopAllSessions() {
        const running = [...this.sessions.values()].filter((session) => session.isRunning);
        if (!running.length)
            return;
        const table = readProcessTable();
        await Promise.all(running.map((session) => session.stopProcess(table)));
    }
}

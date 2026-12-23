// Runs on a task: start an agent or a shell in the repo, resume an ended agent, and say which
// runs are going. Each run is a `resources` entry of the task's metadata.json, as in moon.
import { randomUUID } from "node:crypto";
import { UserError } from "../store/board_file.js";
import { addResourceToTask, findTaskDir, nowUnix, readTaskMetadata, updateResourceOfTask, removeResourceOfTask, } from "../store/task_metadata.js";
import { BOARD_TASK_ID, ensureBoardTask } from "../store/task_folders.js";
import { prepareIdleMarkerPath } from "../hooks/hook_store.js";
import { ensureAgentDocs, writeBoardTaskBrief, writeTaskBrief } from "./agent_docs.js";
import { describeClaudeMcpConfig, describeCodexMcpOverride, describeLiteMcpServer, } from "../mcp/mcp_launch.js";
import { resolve } from "node:path";
import { requireReviewableRepo } from "../review/submodules.js";
import { stopAgentOfSessionElsewhere } from "./run_takeover.js";
export class AgentRuns {
    repoPath;
    ptys;
    constructor(repoPath, ptys) {
        this.repoPath = repoPath;
        this.ptys = ptys;
    }
    /**
     * `prompt`, when given, is the agent's first message: comments sent from a review.
     * `opensIn` is for a shell: the repo, or the task's own folder, where its notes and brief are.
     */
    startRunOnTask(taskId, agent, prompt, opensIn = "repo") {
        if (opensIn === "task_folder" && agent !== "shell")
            throw new UserError("only a shell opens in the task folder");
        // The board's `[start]` makes the board task on a board that has none yet, as moon does.
        if (taskId === BOARD_TASK_ID)
            ensureBoardTask(this.repoPath);
        const metadata = readTaskMetadata(this.repoPath, taskId);
        if (!metadata)
            throw new UserError(`no task ${taskId}`);
        const runId = randomUUID();
        const sessionId = agent === "claude" ? randomUUID() : null;
        const runNumber = pickNextRunNumber(metadata.resources ?? [], agent);
        const brief = agent === "shell"
            ? null
            : this.prepareAgentBrief(taskId, metadata.title, metadata.remote_task_tracker_url ?? "");
        const args = agent === "shell" ? [] : [...buildAgentStartArgs(agent, sessionId, brief, describeLiteMcpServer()), ...buildPromptArgs(prompt)];
        const launch = this.buildLaunch(taskId, agent, args);
        if (opensIn === "task_folder")
            launch.cwd = findTaskDir(this.repoPath, taskId);
        const session = this.ptys.startSession(launch);
        if (agent !== "shell") {
            this.ptys.redrawBoardWhenQuiet(session);
            // moon types the card's title into the agent's box, never with Enter.
            if (!prompt && metadata.title.trim())
                session.typeTextWhenInputReady(metadata.title.trim());
        }
        addResourceToTask(this.repoPath, taskId, {
            id: runId,
            kind: agent === "shell" ? "shell" : "agent",
            agent: agent === "shell" ? "none" : agent,
            terminal_id: session.id,
            terminal_owner: process.pid,
            agent_session_id: sessionId,
            name: `${agent} - ${runNumber}`,
            started_at_unix: nowUnix(),
        });
        return { runId, terminalId: session.id };
    }
    /**
     * The run a hook fires, as moon's start_hook_run: an agent handed the prompt, or a shell the
     * prompt is typed into as commands, marked with the hook's label. It leaves the card where it
     * is: the column is what fired it. `harness` names a harness of the person's: moon's only.
     */
    startHookRun(taskId, start, harness, label, prompt) {
        if (harness)
            throw new UserError(`${harness} is a harness: moon starts those, lite does not`);
        if (start !== "claude" && start !== "codex" && start !== "shell") {
            throw new UserError(`lite cannot start ${start}: claude, codex and shell only`);
        }
        const metadata = readTaskMetadata(this.repoPath, taskId);
        if (!metadata)
            throw new UserError(`no task ${taskId}`);
        const runId = randomUUID();
        const sessionId = start === "claude" ? randomUUID() : null;
        const runNumber = pickNextRunNumber(metadata.resources ?? [], start);
        let args = [];
        if (start !== "shell") {
            const brief = this.prepareAgentBrief(taskId, metadata.title, metadata.remote_task_tracker_url ?? "");
            args = buildAgentStartArgs(start, sessionId, brief, describeLiteMcpServer());
            if (start === "claude")
                args.push("--settings", buildClaudeHookRunSettings(prepareIdleMarkerPath(this.repoPath, runId)));
            args.push(...buildPromptArgs(prompt));
        }
        const session = this.ptys.startSession(this.buildLaunch(taskId, start, args));
        if (start === "shell") {
            if (prompt.trim())
                session.typeTextWhenInputReady(`${prompt.trimEnd().replaceAll("\n", "\r")}\r`);
        }
        else
            this.ptys.redrawBoardWhenQuiet(session);
        const title = metadata.title.trim();
        addResourceToTask(this.repoPath, taskId, {
            id: runId,
            kind: start === "shell" ? "shell" : "agent",
            agent: start === "shell" ? "none" : start,
            terminal_id: session.id,
            terminal_owner: process.pid,
            agent_session_id: sessionId,
            name: `${title === "board" ? "board " : ""}${start} - ${runNumber}`,
            started_at_unix: nowUnix(),
            started_by_hook: label,
        });
        return { runId, terminalId: session.id };
    }
    /** A shell that belongs to no task: what moon's "+" opens, at the repo root, or at one of
     * its submodules (`repo`, checked against `git submodule status`). */
    async startRepoShell(repo = ".") {
        const cwd = resolve(this.repoPath, await requireReviewableRepo(this.repoPath, repo));
        const env = {};
        for (const [key, value] of Object.entries(process.env))
            if (value !== undefined)
                env[key] = value;
        Object.assign(env, { TERM: "xterm-256color", COLORTERM: "truecolor", MOONTASKS_REPO: this.repoPath });
        const shell = process.env.SHELL || (process.platform === "win32" ? "powershell.exe" : "/bin/bash");
        const args = process.platform === "win32" ? [] : ["-l"];
        const session = this.ptys.startSession({ file: shell, args, cwd, env });
        return { terminalId: session.id };
    }
    /**
     * An agent at `cwd` (a repo under the board) that belongs to no task, given `prompt` as its
     * first message: what review comments of a task-less review start, as moon's comment agents.
     */
    startRepoAgent(agent, prompt, cwd) {
        const env = {};
        for (const [key, value] of Object.entries(process.env))
            if (value !== undefined)
                env[key] = value;
        Object.assign(env, { TERM: "xterm-256color", COLORTERM: "truecolor", MOONTASKS_REPO: this.repoPath });
        const shell = process.env.SHELL || (process.platform === "win32" ? "powershell.exe" : "/bin/bash");
        const launch = process.platform === "win32"
            ? { file: `${agent}.cmd`, args: buildPromptArgs(prompt), cwd, env }
            : { file: shell, args: ["-l", "-c", 'exec "$0" "$@"', agent, ...buildPromptArgs(prompt)], cwd, env };
        const session = this.ptys.startSession(launch);
        this.ptys.redrawBoardWhenQuiet(session);
        return { terminalId: session.id };
    }
    /**
     * Start an ended agent again where it left off. One another live moon holds (its window
     * closed, say) is ended there first, by its session id, and resumed here.
     */
    async resumeRunOfTask(taskId, runId) {
        const metadata = readTaskMetadata(this.repoPath, taskId);
        const run = metadata?.resources?.find((resource) => resource.id === runId);
        if (!metadata || !run)
            throw new UserError(`task ${taskId} has no run ${runId}`);
        const agent = run.agent;
        if (agent !== "claude" && agent !== "codex")
            throw new UserError("only claude and codex runs resume");
        const state = this.describeRunState(run);
        if (state === "running_here")
            throw new UserError("that run is still going");
        if (state === "running_elsewhere") {
            if (!run.agent_session_id)
                throw new UserError("that run goes on in another moon, and has no session id to resume it by");
            await stopAgentOfSessionElsewhere(run.agent_session_id);
        }
        const brief = this.prepareAgentBrief(taskId, metadata.title, metadata.remote_task_tracker_url ?? "");
        const args = buildAgentResumeArgs(agent, run.agent_session_id ?? null, brief, describeLiteMcpServer());
        const session = this.ptys.startSession(this.buildLaunch(taskId, agent, args));
        this.ptys.redrawBoardWhenQuiet(session);
        updateResourceOfTask(this.repoPath, taskId, runId, (resource) => {
            resource.terminal_id = session.id;
            resource.terminal_owner = process.pid;
            resource.last_resumed_at_unix = nowUnix();
        });
        return { runId, terminalId: session.id };
    }
    /** Paste text into a running terminal and press Enter, as moon tells a running agent. */
    pasteIntoTerminal(terminalId, text) {
        const session = this.ptys.findSession(terminalId);
        if (!session?.isRunning)
            throw new UserError("that agent is not running");
        session.writeInput(`\x1b[200~${text}\x1b[201~`);
        setTimeout(() => session.writeInput("\r"), 200);
    }
    describeTerminalName(taskId, terminalId) {
        const run = readTaskMetadata(this.repoPath, taskId)?.resources?.find((resource) => resource.terminal_id === terminalId);
        return run?.name ?? terminalId;
    }
    /** The task's agents (not shells) this server is running, newest first. */
    listRunningAgents(taskId) {
        const resources = readTaskMetadata(this.repoPath, taskId)?.resources ?? [];
        return this.describeTaskRuns(resources)
            .filter((run) => run.kind === "agent" && run.state === "running_here" && run.terminalId)
            .map((run) => ({ terminalId: run.terminalId, name: run.name }))
            .reverse();
    }
    stopTerminal(terminalId) {
        const session = this.ptys.findSession(terminalId);
        if (!session)
            throw new UserError(`no terminal ${terminalId}`);
        session.stopProcess();
    }
    /** moon's tab rename: the run's name, which its tab and the card show. */
    renameRunOfTask(taskId, runId, name) {
        const trimmed = name.trim();
        if (!trimmed)
            throw new UserError("a run needs a name");
        updateResourceOfTask(this.repoPath, taskId, runId, (resource) => {
            resource.name = trimmed;
        });
    }
    /** moon's × on a run: end it if this server holds it, then take it off the task. A run
     * another process holds goes on there; only its line here goes. */
    removeRunOfTask(taskId, runId) {
        const resource = readTaskMetadata(this.repoPath, taskId)?.resources?.find((candidate) => candidate.id === runId);
        if (resource && this.ptys.isSessionRunning(resource.terminal_id))
            this.ptys.findSession(resource.terminal_id)?.stopProcess();
        removeResourceOfTask(this.repoPath, taskId, runId);
    }
    /** A card moved to DONE lets go of its shells, as in moon. */
    stopRunsOfTask(taskId) {
        for (const resource of readTaskMetadata(this.repoPath, taskId)?.resources ?? []) {
            if (this.ptys.isSessionRunning(resource.terminal_id))
                this.ptys.findSession(resource.terminal_id)?.stopProcess();
        }
    }
    /** Runs and shells of a task, files left out, in the order they were started, as moon lists them. */
    describeTaskRuns(resources) {
        return resources
            .filter((resource) => resource.kind === "agent" || resource.kind === "shell")
            .map((resource) => {
            const state = this.describeRunState(resource);
            const agent = resource.agent ?? "none";
            return {
                id: resource.id,
                kind: resource.kind,
                agent,
                name: resource.name ?? (resource.kind === "shell" ? "shell" : agent),
                state,
                terminalId: state === "running_here" ? (resource.terminal_id ?? null) : null,
                startedAtUnix: resource.started_at_unix,
                canResume: (agent === "claude" || agent === "codex")
                    && (state === "ended" || (state === "running_elsewhere" && !!resource.agent_session_id)),
                quietForSecs: resource.kind === "agent" && state === "running_here"
                    ? (this.ptys.findSession(resource.terminal_id ?? "")?.describeQuietSeconds() ?? null)
                    : null,
                startedByHook: typeof resource.started_by_hook === "string" ? resource.started_by_hook : null,
            };
        })
            .sort((a, b) => a.startedAtUnix - b.startedAtUnix);
    }
    /** Here when this server holds its shell; elsewhere when another live process owns it. */
    describeRunState(resource) {
        if (this.ptys.isSessionRunning(resource.terminal_id))
            return "running_here";
        const owner = resource.terminal_owner;
        if (owner && owner !== process.pid && isProcessAlive(owner))
            return "running_elsewhere";
        return "ended";
    }
    /** A card's brief, or moon's board brief for the board's own task (on no column). */
    prepareAgentBrief(taskId, title, trackerUrl) {
        ensureAgentDocs(this.repoPath);
        if (typeof readTaskMetadata(this.repoPath, taskId)?.status !== "string")
            return writeBoardTaskBrief(this.repoPath, taskId).brief;
        return writeTaskBrief(this.repoPath, taskId, title, trackerUrl).brief;
    }
    /** The launch, marked with its agent: a told wire line is typed into it as into that agent. */
    buildLaunch(taskId, agent, args) {
        const launch = this.buildShellLaunch(taskId, agent, args);
        return agent === "shell" ? launch : { ...launch, agent };
    }
    buildShellLaunch(taskId, agent, args) {
        const env = {};
        for (const [key, value] of Object.entries(process.env))
            if (value !== undefined)
                env[key] = value;
        Object.assign(env, {
            TERM: "xterm-256color",
            COLORTERM: "truecolor",
            MOONTASKS_REPO: this.repoPath,
            MOONTASKS_TASK: taskId,
            MOONTASKS_TASK_DIR: findTaskDir(this.repoPath, taskId),
        });
        const shell = process.env.SHELL || (process.platform === "win32" ? "powershell.exe" : "/bin/bash");
        if (process.platform === "win32") {
            return agent === "shell"
                ? { file: shell, args: [], cwd: this.repoPath, env }
                : { file: `${agent}.cmd`, args, cwd: this.repoPath, env };
        }
        // A login shell, so the agent finds the PATH the person's terminal has. `exec "$0" "$@"`
        // runs the agent with its arguments as given, no quoting involved.
        return agent === "shell"
            ? { file: shell, args: ["-l"], cwd: this.repoPath, env }
            : { file: shell, args: ["-l", "-c", 'exec "$0" "$@"', agent, ...args], cwd: this.repoPath, env };
    }
}
/**
 * The settings of a claude a hook starts. It asks for a person through the terminal (OSC 9), as
 * in moon, and makes the file `idleMarkerPath` once it has finished and waits to be typed at:
 * how its run is seen to be done. The notification's words cannot say it: claude rewords them.
 */
export function buildClaudeHookRunSettings(idleMarkerPath) {
    const command = `: > '${idleMarkerPath.replaceAll("'", "'\\''")}'`;
    return JSON.stringify({
        preferredNotifChannel: "iterm2_with_bell",
        hooks: { Notification: [{ matcher: "idle_prompt", hooks: [{ type: "command", command }] }] },
    });
}
/**
 * moon's AGENT_LAUNCHES: the brief, and the board's MCP server when given. `--mcp-config` takes
 * every word up to the next flag, so it is never last; codex's `-c` is global, so it leads.
 */
export function buildAgentStartArgs(agent, sessionId, brief, mcpServer = null) {
    if (agent === "claude") {
        return [...(sessionId ? ["--session-id", sessionId] : []), ...buildClaudeMcpArgs(mcpServer), "--append-system-prompt", brief];
    }
    return [...buildCodexMcpArgs(mcpServer), "-c", `developer_instructions=${JSON.stringify(brief)}`];
}
/** The number in a new run's name: past every one in use, as old runs of a hook are forgotten. */
export function pickNextRunNumber(resources, agent) {
    const sameKind = resources.filter((resource) => (agent === "shell" ? resource.kind === "shell" : resource.agent === agent));
    const named = sameKind.map((resource) => Number(new RegExp(`^(?:board )?${agent} - (\\d+)$`).exec(resource.name ?? "")?.[1] ?? 0));
    return Math.max(sameKind.length, ...named) + 1;
}
/** The first message, last on the line. After `--`, so one that starts with "-" (a list) is no option. */
export function buildPromptArgs(prompt) {
    return prompt?.trim() ? ["--", prompt] : [];
}
function buildClaudeMcpArgs(mcpServer) {
    return mcpServer ? ["--mcp-config", describeClaudeMcpConfig(mcpServer)] : [];
}
function buildCodexMcpArgs(mcpServer) {
    return mcpServer ? ["-c", describeCodexMcpOverride(mcpServer)] : [];
}
export function buildAgentResumeArgs(agent, sessionId, brief, mcpServer = null) {
    if (agent === "claude") {
        const mcp = buildClaudeMcpArgs(mcpServer);
        return sessionId
            ? ["--resume", sessionId, ...mcp, "--append-system-prompt", brief]
            : ["--continue", ...mcp, "--append-system-prompt", brief];
    }
    return [...buildCodexMcpArgs(mcpServer), "-c", `developer_instructions=${JSON.stringify(brief)}`, "resume", ...(sessionId ? [sessionId] : [])];
}
function isProcessAlive(pid) {
    try {
        process.kill(pid, 0);
        return true;
    }
    catch (error) {
        return error.code === "EPERM";
    }
}

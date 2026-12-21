// Commit, push and pull request runs (moon's committing.rs). Each runs as one line in a login
// shell on a PTY, not as a captured process: a signed commit asks for its passphrase through
// pinentry, and a terminal pinentry needs a terminal. The shell stays after the line, with
// its output above, for whoever wants to carry on from where the run left off.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UserError } from "../store/board_file.js";
import { collectPendingReviews, moveReviewsOfHeadToCommitted, moveReviewsOnRemoteToPushed } from "./commit_reviews.js";
import { readCommitState } from "./commit_state.js";
/** Named rather than spelled out, so the line the terminal shows is the one a person would type. */
const MESSAGE_VARIABLE = "MOONTASKS_RUN_MESSAGE";
const STATUS_VARIABLE = "MOONTASKS_RUN_STATUS";
/** The status of a run whose shell went away before the line said how it went. */
const SHELL_WENT_AWAY = -1;
/** The line one request runs as, or why it cannot run (moon's `command_for`). */
export function describeCommitCommand(request, state) {
    const steps = [];
    if (request.message !== null) {
        if (!state.stagedFiles.length)
            throw new UserError("nothing is staged to commit");
        if (!request.message.trim())
            throw new UserError("a commit needs a message");
        steps.push(`git commit -F "$${MESSAGE_VARIABLE}"`);
    }
    if (request.kind === "push" || (request.kind === "pr" && (request.message !== null || request.pushesFirst))) {
        steps.push(describePushStep(state));
    }
    if (request.kind === "pr") {
        if (!state.ghInstalled)
            throw new UserError("gh is not installed, so there is nothing to open a pull request with");
        if (state.onDefaultBranch)
            throw new UserError("this is the default branch, so there is nothing to open a pull request from");
        steps.push("gh pr create -w");
    }
    if (!steps.length)
        throw new UserError("nothing to run");
    // `&&`: a failed commit is not followed by a push of whatever was there before it.
    return steps.join(" && ");
}
/**
 * A branch git cannot push as it stands (no upstream, or one named differently) goes to
 * origin under its own name. `HEAD` keeps the branch name, which may hold `$`, off the line.
 */
function describePushStep(state) {
    if (!state.branchName)
        throw new UserError("HEAD is detached, so there is no branch to push");
    return state.pushRef ? "git push" : "git push -u origin HEAD";
}
function quoteForShell(text) {
    return `'${text.replaceAll("'", `'\\''`)}'`;
}
/** Prints the line as a prompt would, runs it, writes down its status, then stays as a shell. */
export function describeRunScript(command, loginShell) {
    return [
        `printf '%s\\n' ${quoteForShell(command)}`,
        command,
        `echo $? > "$${STATUS_VARIABLE}"`,
        `exec ${quoteForShell(loginShell)} -l`,
    ].join("\n");
}
export class CommitRuns {
    ptys;
    /** The last run of each repo, by its path: a repo runs one line at a time. */
    runsByRepo = new Map();
    constructor(ptys) {
        this.ptys = ptys;
    }
    findLastRunOfRepo(repoPath) {
        const run = this.runsByRepo.get(repoPath);
        return run ? this.followCommitRun(run) : null;
    }
    readCommitRun(runId) {
        const run = [...this.runsByRepo.values()].find((candidate) => candidate.id === runId);
        if (!run)
            throw new UserError("that run is gone");
        return this.followCommitRun(run);
    }
    startCommitRun(boardRepo, repoPath, request, shownReviewKey) {
        const last = this.runsByRepo.get(repoPath);
        if (last && this.followCommitRun(last).exitCode === null)
            throw new UserError("a run is still going in this repo");
        if (last)
            this.ptys.findSession(last.terminalId)?.stopProcess();
        const command = describeCommitCommand(request, readCommitState(repoPath));
        const id = randomBytes(5).toString("hex");
        const messagePath = join(tmpdir(), `moontasks-run-${id}.message`);
        const statusPath = join(tmpdir(), `moontasks-run-${id}.status`);
        if (request.message !== null)
            writeFileSync(messagePath, request.message.trimEnd() + "\n");
        const shell = process.env.SHELL || "/bin/sh";
        const env = {};
        for (const [key, value] of Object.entries(process.env))
            if (value !== undefined)
                env[key] = value;
        Object.assign(env, { TERM: "xterm-256color", COLORTERM: "truecolor", [MESSAGE_VARIABLE]: messagePath, [STATUS_VARIABLE]: statusPath });
        const session = this.ptys.startSession({ file: shell, args: ["-l", "-c", describeRunScript(command, shell)], cwd: repoPath, env });
        const run = {
            id, kind: request.kind, terminalId: session.id, command, commits: request.message !== null,
            exitCode: null, reviewKey: null, repoPath, boardRepo, messagePath, statusPath, shownReviewKey,
        };
        this.runsByRepo.set(repoPath, run);
        return this.describeRunView(run);
    }
    /** Reads the status the line wrote down, once; a run that worked moves its reviews along. */
    followCommitRun(run) {
        if (run.exitCode !== null)
            return this.describeRunView(run);
        if (existsSync(run.statusPath)) {
            run.exitCode = Number.parseInt(readFileSync(run.statusPath, "utf8").trim(), 10);
            if (Number.isNaN(run.exitCode))
                run.exitCode = SHELL_WENT_AWAY;
        }
        else if (!this.ptys.isSessionRunning(run.terminalId)) {
            run.exitCode = SHELL_WENT_AWAY;
        }
        else
            return this.describeRunView(run);
        rmSync(run.statusPath, { force: true });
        rmSync(run.messagePath, { force: true });
        if (run.exitCode === 0)
            this.moveReviewsAfterRun(run);
        return this.describeRunView(run);
    }
    moveReviewsAfterRun(run) {
        try {
            const moves = new Map();
            if (run.commits) {
                const branch = readCommitState(run.repoPath).branchName;
                const pending = collectPendingReviews(run.boardRepo, run.repoPath, branch);
                for (const [from, to] of moveReviewsOfHeadToCommitted(run.boardRepo, run.repoPath, pending))
                    moves.set(from, to);
            }
            if (run.kind !== "commit") {
                for (const [from, to] of moveReviewsOnRemoteToPushed(run.boardRepo, run.repoPath)) {
                    const original = [...moves].find(([, moved]) => moved === from)?.[0] ?? from;
                    moves.set(original, to);
                }
            }
            if (run.shownReviewKey)
                run.reviewKey = moves.get(run.shownReviewKey) ?? null;
        }
        catch {
            // The commit is made either way; a review file that would not move stays where it is.
        }
    }
    describeRunView(run) {
        const { id, kind, terminalId, command, commits, exitCode, reviewKey } = run;
        return { id, kind, terminalId, command, commits, exitCode, reviewKey };
    }
}

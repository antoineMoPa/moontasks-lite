// The repo's `.moontasks.json`, in moon's shape (src/project.rs): the targets the Project menu
// builds and runs, plus `indent`, `day_ends_at` and `palette_shell`, which lite keeps as found.
// moon refuses a file with a field it does not know, so lite writes only these.
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { UserError } from "../store/board_file.js";
const PROJECT_FILE_NAME = ".moontasks.json";
/** What it was called before moon was moontasks: read while the new one is missing. */
const OLD_PROJECT_FILE_NAME = ".moonreview.json";
/** moon's run word that restarts its window, not a line of shell (RESTART_RUN_COMMAND). */
export const RESTART_RUN_COMMAND = "@restart";
const KNOWN_FIELDS = new Set(["targets", "build", "run", "indent", "day_ends_at", "palette_shell"]);
/** The fields lite carries over untouched when it writes the targets. */
const KEPT_FIELDS = ["indent", "day_ends_at", "palette_shell"];
function findReadableProjectPath(repoPath) {
    const path = join(repoPath, PROJECT_FILE_NAME);
    const old = join(repoPath, OLD_PROJECT_FILE_NAME);
    return !existsSync(path) && existsSync(old) ? old : path;
}
/** A command box left blank is a command the target does not have. */
function readCommandText(value) {
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
}
function parseBuildTarget(value) {
    if (!value || typeof value !== "object" || Array.isArray(value))
        throw new Error("a target is not an object");
    const entry = value;
    for (const key of Object.keys(entry))
        if (!["name", "build", "run"].includes(key))
            throw new Error(`unknown target field ${key}`);
    if (typeof entry.name !== "string")
        throw new Error("a target has no name");
    const target = { name: entry.name };
    const build = readCommandText(entry.build);
    const run = readCommandText(entry.run);
    if (build)
        target.build = build;
    if (run)
        target.run = run;
    return target;
}
/** What the repo's file says; no targets when it is missing or not moon's shape (moon's read_project). */
export function readProjectFile(repoPath) {
    const path = findReadableProjectPath(repoPath);
    if (!existsSync(path))
        return { targets: [], kept: {}, problem: null };
    try {
        const parsed = JSON.parse(readFileSync(path, "utf8"));
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
            throw new Error("not a JSON object");
        const file = parsed;
        for (const key of Object.keys(file))
            if (!KNOWN_FIELDS.has(key))
                throw new Error(`unknown field ${key}`);
        const targets = Array.isArray(file.targets) ? file.targets.map(parseBuildTarget) : [];
        // A file from before targets: its build and run are a first target named after the repo.
        const build = readCommandText(file.build);
        const run = readCommandText(file.run);
        if (build || run)
            targets.unshift({ name: basename(repoPath), ...(build ? { build } : {}), ...(run ? { run } : {}) });
        const kept = {};
        for (const key of KEPT_FIELDS)
            if (key in file)
                kept[key] = file[key];
        return { targets, kept, problem: null };
    }
    catch (error) {
        return { targets: [], kept: {}, problem: `${basename(path)}: ${error.message}` };
    }
}
/** The targets as typed in the pane: blank names dropped, blank commands unset. */
export function cleanTypedTargets(value) {
    if (!Array.isArray(value))
        throw new UserError("targets must be a list");
    return value.flatMap((entry) => {
        if (!entry || typeof entry !== "object")
            return [];
        const typed = entry;
        const name = typeof typed.name === "string" ? typed.name.trim() : "";
        if (!name)
            return [];
        const target = { name };
        const build = readCommandText(typed.build);
        const run = readCommandText(typed.run);
        if (build)
            target.build = build;
        if (run)
            target.run = run;
        return [target];
    });
}
/** Writes the targets, keeping the file's other fields; the old `.moonreview.json` goes, as in moon. */
export function writeProjectTargets(repoPath, targets) {
    const current = readProjectFile(repoPath);
    if (current.problem)
        throw new UserError(`fix ${current.problem} first: moon would refuse the file`);
    const file = {};
    if (targets.length)
        file.targets = targets;
    Object.assign(file, current.kept);
    const path = join(repoPath, PROJECT_FILE_NAME);
    const temporary = `${path}.${process.pid}.tmp`;
    writeFileSync(temporary, `${JSON.stringify(file, null, 2)}\n`);
    renameSync(temporary, path);
    rmSync(join(repoPath, OLD_PROJECT_FILE_NAME), { force: true });
}
/** The shell line one command of a target runs (moon's BuildTarget::line). */
export function describeTargetLine(target, which) {
    if (which === "build")
        return target.build ?? null;
    if (which === "run") {
        if (target.run === RESTART_RUN_COMMAND)
            throw new UserError(`${target.name}'s run is ${RESTART_RUN_COMMAND}, which restarts classic moon's window: lite has none to restart`);
        return target.run ?? null;
    }
    if (!target.build || !target.run)
        return null;
    // moon's build and run of a restarting target ends the build shell on success.
    return target.run === RESTART_RUN_COMMAND ? `${target.build} && exit` : `${target.build} && ${target.run}`;
}
/** Whether the menu offers this command for this target: it has what it needs. */
export function canTargetRunCommand(target, which) {
    if (which === "build")
        return !!target.build;
    if (which === "run")
        return !!target.run && target.run !== RESTART_RUN_COMMAND;
    return !!target.build && !!target.run;
}

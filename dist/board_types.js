// Types shared by the server and the browser. The on-disk shapes follow moon's own
// (crates/moon_core/src/moontasks/store/folder.rs), so both apps read each other's files.
/** moon's amber dot: an agent this long without output waits on the person. */
export const AGENT_QUIET_SECS = 10;
// ---- Hooks: moon's column hooks and schedules (crates/moon_core/src/moontasks/hooks.rs) ----
/** How many runs hooks start on one card before they stop for it, until a person moves it. */
export const HOOK_RUNS_IN_A_ROW_CAP = 5;
/** The words a hook's `start:` may say, as moon's HOOK_STARTS. `shell` types the prompt as commands. */
export const HOOK_STARTS = ["claude", "codex", "opencode", "pi", "minerve", "shell"];
export const SCHEDULE_EVERY = ["minute", "hour", "day", "weekdays"];
export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
/** How many entries a project keeps: running a 101st drops the oldest. */
export const HISTORY_KEPT = 100;
/** Whether the two run the same thing, which makes them one entry. */
export function isSameHistoryThing(a, b) {
    switch (a.kind) {
        case "command": return b.kind === "command" && a.action === b.action;
        case "file": return b.kind === "file" && a.repo_path === b.repo_path && a.file_path === b.file_path;
        case "line":
            return b.kind === "line" && a.repo_path === b.repo_path && a.file_path === b.file_path && a.line_number === b.line_number;
        case "shell": return b.kind === "shell" && a.line === b.line;
        case "quick_task": return b.kind === "quick_task" && a.task_id === b.task_id;
    }
}
/**
 * Add `record` to `history`, oldest first: the entry goes to the end, any earlier entry of the
 * same thing and every gone thing come out, and the oldest past HISTORY_KEPT go.
 */
export function addRecordToHistory(history, record) {
    const kept = history.filter((entry) => !isSameHistoryThing(entry.thing, record.entry.thing) && !record.gone.some((thing) => isSameHistoryThing(thing, entry.thing)));
    kept.push(record.entry);
    return kept.slice(Math.max(0, kept.length - HISTORY_KEPT));
}
/** A color a moon window is marked with, so one instance tells from another (moon's WorkspaceColor). */
export const WORKSPACE_COLORS = ["plain", "ember", "amber", "moss", "teal", "ocean", "indigo", "plum", "rose"];
/** What the Project menu runs of a target: moon's ProjectCommand. */
export const PROJECT_COMMANDS = ["build", "run", "build-and-run"];

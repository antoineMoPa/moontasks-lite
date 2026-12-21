// The color a project's window is marked with: `workspace_colors` in `~/.moontasks/settings.json`,
// by the repo's path, as moon keeps it (moon_core settings.rs). The person's choice, not the
// repo's. Lite rewrites only that map and keeps every other setting as the file had it.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { WORKSPACE_COLORS } from "../board_types.js";
import { UserError } from "../store/board_file.js";
/** `~/.moontasks/settings.json`, or the file named by MOONTASKS_SETTINGS_FILE (tests). */
export function findSettingsPath() {
    return process.env.MOONTASKS_SETTINGS_FILE || join(homedir(), ".moontasks", "settings.json");
}
function readSettingsObject(path) {
    if (!existsSync(path))
        return {};
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        throw new UserError(`${path} is not a JSON object`);
    return parsed;
}
export function isWorkspaceColor(value) {
    return typeof value === "string" && WORKSPACE_COLORS.includes(value);
}
/** The color this repo's window is painted; plain when nobody marked it or the file is unreadable. */
export function readWorkspaceColor(repoPath, path = findSettingsPath()) {
    try {
        const colors = readSettingsObject(path).workspace_colors;
        const color = colors?.[repoPath];
        return isWorkspaceColor(color) ? color : "plain";
    }
    catch {
        return "plain";
    }
}
/** Marks this repo's window. Plain takes the repo out of the map, as moon's mark_workspace does. */
export function writeWorkspaceColor(repoPath, color, path = findSettingsPath()) {
    const settings = readSettingsObject(path);
    const colors = { ...(settings.workspace_colors ?? {}) };
    if (color === "plain")
        delete colors[repoPath];
    else
        colors[repoPath] = color;
    // moon writes the map in key order (a BTreeMap): the file reads the same either way.
    settings.workspace_colors = Object.fromEntries(Object.entries(colors).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    mkdirSync(dirname(path), { recursive: true });
    const temporary = `${path}.${process.pid}.tmp`;
    writeFileSync(temporary, `${JSON.stringify(settings, null, 2)}\n`);
    renameSync(temporary, path);
}

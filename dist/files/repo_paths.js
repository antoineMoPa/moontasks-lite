// Where a file tab's path is on disk, checked: inside the repo, no `..`, no absolute path, no
// symlink that leaves the repo, and never a write inside `.git` - unless a shell granted that
// exact file by its absolute path (granted_files.ts). Writes go through a temporary
// file and a rename, so nothing ever reads half a file.
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, lstatSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { UserError } from "../store/board_file.js";
import { isFileGrantedToTabs } from "./granted_files.js";
/** A path the browser sent, split into its parts once it is known to be a plain relative one. */
export function splitRepoRelativePath(path) {
    if (typeof path !== "string" || !path.trim())
        throw new UserError("a file path is required");
    if (path.includes("\0"))
        throw new UserError("a file path cannot hold a NUL");
    if (isAbsolute(path) || /^[A-Za-z]:/.test(path) || path.startsWith("\\")) {
        throw new UserError(`${path} is absolute: only paths inside the repo open here`);
    }
    const parts = path.split(/[/\\]+/).filter((part) => part !== "" && part !== ".");
    if (parts.some((part) => part === ".."))
        throw new UserError(`${path} climbs out with "..": only paths inside the repo open here`);
    if (!parts.length)
        throw new UserError("a file path is required");
    return parts;
}
/** Whether `inner` is `outer` or under it. Both absolute and already resolved. */
export function isPathInsideFolder(outer, inner) {
    const between = relative(outer, inner);
    return between === "" || (!between.startsWith(`..${sep}`) && between !== ".." && !isAbsolute(between));
}
/** Whether a path, as parts from the repo root, is in the repo's `.git` (any case: macOS folds it). */
export function isInsideGitFolder(parts) {
    return parts.some((part) => part.toLowerCase() === ".git");
}
/**
 * The real path of an existing file of the repo, for reading. Refuses what leaves the repo,
 * including through a symlink, and anything that is not a file.
 */
export function resolveRepoFileForReading(repoPath, path) {
    if (isFileGrantedToTabs(path)) {
        if (!existsSync(path) || !statSync(path).isFile())
            throw new UserError(`${path} is no longer a file`);
        return path;
    }
    const parts = splitRepoRelativePath(path);
    const root = realpathSync(repoPath);
    const full = join(root, ...parts);
    if (!existsSync(full))
        throw new UserError(`no file ${parts.join("/")} in the repo`);
    const real = realpathSync(full);
    if (!isPathInsideFolder(root, real))
        throw new UserError(`${parts.join("/")} leads outside the repo`);
    if (isInsideGitFolder(relative(root, real).split(sep)))
        throw new UserError("files inside .git are not opened here");
    if (!statSync(real).isFile())
        throw new UserError(`${parts.join("/")} is not a file`);
    return real;
}
/**
 * Where a write to a file of the repo goes. The file may not exist yet, but its folder must,
 * and neither the file, its folder, nor what a symlink points at may leave the repo or be in
 * `.git`.
 */
export function resolveRepoFileForWriting(repoPath, path) {
    if (isFileGrantedToTabs(path)) {
        if (existsSync(path) && !statSync(path).isFile())
            throw new UserError(`${path} is not a file`);
        return path;
    }
    const parts = splitRepoRelativePath(path);
    if (isInsideGitFolder(parts))
        throw new UserError("files inside .git are not written here");
    const root = realpathSync(repoPath);
    const full = join(root, ...parts);
    const folder = dirname(full);
    if (!existsSync(folder))
        throw new UserError(`no folder ${dirname(parts.join("/"))} in the repo`);
    const realFolder = realpathSync(folder);
    if (!isPathInsideFolder(root, realFolder))
        throw new UserError(`${parts.join("/")} leads outside the repo`);
    // A symlink pointing at nothing: refused, since a rename would replace the link itself.
    if (!existsSync(full) && isSymbolicLink(full))
        throw new UserError(`${parts.join("/")} leads outside the repo`);
    const target = existsSync(full) ? realpathSync(full) : join(realFolder, basename(full));
    if (!isPathInsideFolder(root, target))
        throw new UserError(`${parts.join("/")} leads outside the repo`);
    if (isInsideGitFolder(relative(root, target).split(sep)))
        throw new UserError("files inside .git are not written here");
    if (existsSync(target) && !statSync(target).isFile())
        throw new UserError(`${parts.join("/")} is not a file`);
    return target;
}
function isSymbolicLink(path) {
    try {
        return lstatSync(path).isSymbolicLink();
    }
    catch {
        return false;
    }
}
/** The repo-relative form of a checked path, with forward slashes. */
export function describeRepoRelativePath(repoPath, absolute) {
    return relative(realpathSync(repoPath), absolute).split(sep).join("/");
}
/** Write bytes to a temporary file beside the target, then rename it over: all or nothing. */
export function writeFileAtomically(target, bytes) {
    const temporary = join(dirname(target), `.${basename(target)}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`);
    const mode = existsSync(target) ? lstatSync(target).mode & 0o7777 : null;
    try {
        writeFileSync(temporary, bytes, { flag: "wx" });
        if (mode !== null)
            chmodSync(temporary, mode);
        renameSync(temporary, target);
    }
    catch (error) {
        rmSync(temporary, { force: true });
        throw error;
    }
}

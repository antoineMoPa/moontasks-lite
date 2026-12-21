// The path a file tab opens a file by, when the file was asked for by its absolute path: by a
// shell (`edit`), or in the palette by a path typed to a file git does not list.
import { existsSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, sep } from "node:path";
import { grantFileToTabs } from "./granted_files.js";
import { resolveRepoFileForReading } from "./repo_paths.js";
/**
 * The path a file tab opens an asked file by: its repo path when a tab may open it anyway,
 * else (in .git - git's COMMIT_EDITMSG - or outside the repo) its absolute path, granted.
 */
export function describeTabPathToOpen(repoPath, asked) {
    try {
        return describeRepoFileToOpen(repoPath, asked);
    }
    catch (error) {
        if (!isAbsolute(asked) || !existsSync(asked))
            throw error;
        const absolute = realpathSync(asked);
        if (!statSync(absolute).isFile())
            throw new Error(`${asked} is not a file`);
        grantFileToTabs(absolute);
        return absolute;
    }
}
/**
 * The repo path (forward slashes) of a file asked for by its absolute path. It has to be a file
 * of this repo that exists, outside .git: a file tab reads it through the same check.
 */
export function describeRepoFileToOpen(repoPath, asked) {
    if (!isAbsolute(asked))
        throw new Error(`${asked} is not an absolute path`);
    const root = realpathSync(repoPath);
    let absolute = asked;
    try {
        absolute = realpathSync(asked);
    }
    catch {
        throw new Error(`there is no file at ${asked} (moontasks-lite opens files that exist)`);
    }
    const path = relative(root, absolute);
    if (!path || path.startsWith("..") || isAbsolute(path))
        throw new Error(`${asked} is not a file of ${root}`);
    const repoRelative = path.split(sep).join("/");
    resolveRepoFileForReading(root, repoRelative);
    return repoRelative;
}

// moon's submodule hub (src/native/submodules.rs, moon_core git::list_submodule_repos): the
// repo and every submodule of it, nested ones included, each with how many files changed in it.
import { existsSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { readFewAtOnce, runGitInBackground } from "../repo/git_background.js";
import { UserError } from "../store/board_file.js";
/** A line of `git submodule status`: a state mark, the commit, the path, then `(describe)`. */
export function parseSubmoduleStatusPath(line) {
    const match = /^[ +\-U]?[0-9a-f]+ (.+?)(?: \(.*\))?$/.exec(line.trimEnd());
    return match?.[1] ?? null;
}
/** moon's changed_file_count: the lines of `git status --short`, untracked and submodules included. */
export async function countChangedFiles(repoPath) {
    const status = await runGitInBackground(repoPath, ["status", "--short", "--ignore-submodules=none"]);
    return status.split("\n").filter((line) => line.trim()).length;
}
/** moon's unpushed_commit_count: commits of HEAD on no fetched remote branch; none without a remote or a HEAD. */
export async function countUnpushedCommits(repoPath) {
    try {
        if (!(await runGitInBackground(repoPath, ["remote"])).trim())
            return 0;
        await runGitInBackground(repoPath, ["rev-parse", "--verify", "--quiet", "HEAD"]);
        return Number((await runGitInBackground(repoPath, ["rev-list", "--count", "HEAD", "--not", "--remotes"])).trim()) || 0;
    }
    catch {
        return 0;
    }
}
/** The listings being made: the palette asks each time it opens, and joins one not done yet. */
const listingsUnderWay = new Map();
/** The repo itself (path `.`) then its submodules sorted by path. Every path stays inside the repo. */
export function listRepoSubmodules(repoPath) {
    const underWay = listingsUnderWay.get(repoPath);
    if (underWay)
        return underWay;
    const listing = readRepoSubmodules(repoPath).finally(() => listingsUnderWay.delete(repoPath));
    listingsUnderWay.set(repoPath, listing);
    return listing;
}
async function readRepoSubmodules(repoPath) {
    const paths = [...(await listSubmodulePaths(repoPath))]
        .filter((path) => isPathInsideRepo(repoPath, path))
        // Not checked out: `git -C` would read the repo holding it instead.
        .filter((path) => existsSync(join(resolve(repoPath, path), ".git")))
        .sort();
    return readFewAtOnce([".", ...paths], (path) => describeRepoChanges(repoPath, path));
}
async function describeRepoChanges(repoPath, path) {
    const full = resolve(repoPath, path);
    return { name: basename(full), path, changedFiles: await countChangedFiles(full), unpushedCommits: await countUnpushedCommits(full) };
}
export function isPathInsideRepo(repoPath, path) {
    const under = relative(repoPath, resolve(repoPath, path));
    return under !== "" && !under.startsWith("..");
}
/**
 * The submodules each repo was last seen with. `git submodule status` goes through every one of
 * them, too slow to ask each time a review polls: it is asked again for a path not known here.
 */
const knownSubmodulePaths = new Map();
/** The repo a task-less review reads: `.`, or one of the repo's submodules. Anything else is refused. */
export async function requireReviewableRepo(repoPath, repo) {
    if (repo === "." || repo === "")
        return ".";
    if (!isPathInsideRepo(repoPath, repo) || !(await isSubmodulePath(repoPath, repo))) {
        throw new UserError(`${repo} is not a submodule of this repo`);
    }
    return repo;
}
/** A known submodule still has its `.git`: one removed since is asked about again. */
async function isSubmodulePath(repoPath, path) {
    if (knownSubmodulePaths.get(repoPath)?.has(path) && existsSync(join(repoPath, path, ".git")))
        return true;
    const listed = await listSubmodulePaths(repoPath);
    return listed.has(path);
}
async function listSubmodulePaths(repoPath) {
    const status = await runGitInBackground(repoPath, ["submodule", "status", "--recursive"]).catch(() => "");
    const listed = new Set(status.split("\n").map(parseSubmoduleStatusPath).filter((path) => !!path));
    knownSubmodulePaths.set(repoPath, listed);
    return listed;
}

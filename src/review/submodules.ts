// moon's submodule hub (src/native/submodules.rs, moon_core git::list_submodule_repos): the
// repo and every submodule of it, nested ones included, each with how many files changed in it.

import { execFile, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import type { SubmoduleView } from "../board_types.js";
import { UserError } from "../store/board_file.js";

const GIT_OUTPUT_LIMIT_BYTES = 4 * 1024 * 1024;
/** How many repos are read at once: a workspace of dozens does not start them all together. */
const REPOS_READ_AT_ONCE = 4;

const execFileAsync = promisify(execFile);

/** Off the server's thread: the hub's many git commands do not hold up the other requests. */
async function runGitInBackground(repoPath: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", ["-C", repoPath, ...args], { encoding: "utf8", maxBuffer: GIT_OUTPUT_LIMIT_BYTES });
  return stdout;
}

function runGit(repoPath: string, args: string[]): string {
  return execFileSync("git", ["-C", repoPath, ...args], { encoding: "utf8", maxBuffer: GIT_OUTPUT_LIMIT_BYTES, stdio: ["ignore", "pipe", "ignore"] });
}

/** A line of `git submodule status`: a state mark, the commit, the path, then `(describe)`. */
export function parseSubmoduleStatusPath(line: string): string | null {
  const match = /^[ +\-U]?[0-9a-f]+ (.+?)(?: \(.*\))?$/.exec(line.trimEnd());
  return match?.[1] ?? null;
}

/** moon's changed_file_count: the lines of `git status --short`, untracked and submodules included. */
export async function countChangedFiles(repoPath: string): Promise<number> {
  const status = await runGitInBackground(repoPath, ["status", "--short", "--ignore-submodules=none"]);
  return status.split("\n").filter((line) => line.trim()).length;
}

/** moon's unpushed_commit_count: commits of HEAD on no fetched remote branch; none without a remote or a HEAD. */
export async function countUnpushedCommits(repoPath: string): Promise<number> {
  try {
    if (!(await runGitInBackground(repoPath, ["remote"])).trim()) return 0;
    await runGitInBackground(repoPath, ["rev-parse", "--verify", "--quiet", "HEAD"]);
    return Number((await runGitInBackground(repoPath, ["rev-list", "--count", "HEAD", "--not", "--remotes"])).trim()) || 0;
  } catch {
    return 0;
  }
}

/** The listings being made: the palette asks each time it opens, and joins one not done yet. */
const listingsUnderWay = new Map<string, Promise<SubmoduleView[]>>();

/** The repo itself (path `.`) then its submodules sorted by path. Every path stays inside the repo. */
export function listRepoSubmodules(repoPath: string): Promise<SubmoduleView[]> {
  const underWay = listingsUnderWay.get(repoPath);
  if (underWay) return underWay;
  const listing = readRepoSubmodules(repoPath).finally(() => listingsUnderWay.delete(repoPath));
  listingsUnderWay.set(repoPath, listing);
  return listing;
}

async function readRepoSubmodules(repoPath: string): Promise<SubmoduleView[]> {
  const status = await runGitInBackground(repoPath, ["submodule", "status", "--recursive"]).catch(() => "");
  const paths = [...new Set(status.split("\n").map(parseSubmoduleStatusPath).filter((path): path is string => !!path))]
    .filter((path) => isPathInsideRepo(repoPath, path))
    // Not checked out: `git -C` would read the repo holding it instead.
    .filter((path) => existsSync(join(resolve(repoPath, path), ".git")))
    .sort();
  const waiting = [".", ...paths].map((path, index) => ({ path, index }));
  const views: SubmoduleView[] = [];
  const readWaitingRepos = async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) views[next.index] = await describeRepoChanges(repoPath, next.path);
  };
  await Promise.all(Array.from({ length: REPOS_READ_AT_ONCE }, readWaitingRepos));
  return views;
}

async function describeRepoChanges(repoPath: string, path: string): Promise<SubmoduleView> {
  const full = resolve(repoPath, path);
  return { name: basename(full), path, changedFiles: await countChangedFiles(full), unpushedCommits: await countUnpushedCommits(full) };
}

export function isPathInsideRepo(repoPath: string, path: string): boolean {
  const under = relative(repoPath, resolve(repoPath, path));
  return under !== "" && !under.startsWith("..");
}

/** The repo a task-less review reads: `.`, or one of the repo's submodules. Anything else is refused. */
export function requireReviewableRepo(repoPath: string, repo: string): string {
  if (repo === "." || repo === "") return ".";
  if (!isPathInsideRepo(repoPath, repo) || !listSubmodulePaths(repoPath).includes(repo)) {
    throw new UserError(`${repo} is not a submodule of this repo`);
  }
  return repo;
}

function listSubmodulePaths(repoPath: string): string[] {
  try {
    return runGit(repoPath, ["submodule", "status", "--recursive"]).split("\n").map(parseSubmoduleStatusPath).filter((path): path is string => !!path);
  } catch {
    return [];
  }
}

// moon's submodule hub (src/native/submodules.rs, moon_core git::list_submodule_repos): the
// repo and every submodule of it, nested ones included, each with how many files changed in it.

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import type { SubmoduleView } from "../board_types.js";
import { UserError } from "../store/board_file.js";

const GIT_OUTPUT_LIMIT_BYTES = 4 * 1024 * 1024;

function runGit(repoPath: string, args: string[]): string {
  return execFileSync("git", ["-C", repoPath, ...args], { encoding: "utf8", maxBuffer: GIT_OUTPUT_LIMIT_BYTES, stdio: ["ignore", "pipe", "ignore"] });
}

/** A line of `git submodule status`: a state mark, the commit, the path, then `(describe)`. */
export function parseSubmoduleStatusPath(line: string): string | null {
  const match = /^[ +\-U]?[0-9a-f]+ (.+?)(?: \(.*\))?$/.exec(line.trimEnd());
  return match?.[1] ?? null;
}

/** moon's changed_file_count: the lines of `git status --short`, untracked and submodules included. */
export function countChangedFiles(repoPath: string): number {
  return runGit(repoPath, ["status", "--short", "--ignore-submodules=none"]).split("\n").filter((line) => line.trim()).length;
}

/** moon's unpushed_commit_count: commits of HEAD on no fetched remote branch; none without a remote or a HEAD. */
export function countUnpushedCommits(repoPath: string): number {
  try {
    if (!runGit(repoPath, ["remote"]).trim()) return 0;
    runGit(repoPath, ["rev-parse", "--verify", "--quiet", "HEAD"]);
    return Number(runGit(repoPath, ["rev-list", "--count", "HEAD", "--not", "--remotes"]).trim()) || 0;
  } catch {
    return 0;
  }
}

/** The repo itself (path `.`) then its submodules sorted by path. Every path stays inside the repo. */
export function listRepoSubmodules(repoPath: string): SubmoduleView[] {
  const root: SubmoduleView = {
    name: basename(repoPath),
    path: ".",
    changedFiles: countChangedFiles(repoPath),
    unpushedCommits: countUnpushedCommits(repoPath),
  };
  let lines: string[] = [];
  try {
    lines = runGit(repoPath, ["submodule", "status", "--recursive"]).split("\n");
  } catch {
    lines = [];
  }
  const paths = [...new Set(lines.map(parseSubmoduleStatusPath).filter((path): path is string => !!path))]
    .filter((path) => isPathInsideRepo(repoPath, path))
    .sort();
  const submodules = paths.flatMap((path): SubmoduleView[] => {
    const full = resolve(repoPath, path);
    // Not checked out: `git -C` would read the repo holding it instead.
    if (!existsSync(join(full, ".git"))) return [];
    return [{ name: basename(path), path, changedFiles: countChangedFiles(full), unpushedCommits: countUnpushedCommits(full) }];
  });
  return [root, ...submodules];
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

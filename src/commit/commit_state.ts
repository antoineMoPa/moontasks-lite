// What a commit would take in and where a push would send it: moon's committing/repo_side.rs,
// read with plain git.

import { execFileSync, spawnSync } from "node:child_process";
import type { CommitState, FileStage } from "../board_types.js";

const MAP_STATUS_LETTER_TO_KIND: Record<string, "added" | "deleted" | "modified"> = { A: "added", D: "deleted", M: "modified", T: "modified" };
const GH_CHECK_TTL_MS = 60_000;
let ghCheck: { installed: boolean; atMs: number } | null = null;

export function runGit(repoPath: string, args: string[]): string {
  return execFileSync("git", ["-C", repoPath, ...args], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
}

/** git's answer, or null when it exits non-zero (no upstream, detached HEAD...). */
function readGitOrNull(repoPath: string, args: string[]): string | null {
  try {
    return runGit(repoPath, args).trim() || null;
  } catch {
    return null;
  }
}

export function readCommitState(repoPath: string): CommitState {
  const branchName = readGitOrNull(repoPath, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
  const upstreamRef = readGitOrNull(repoPath, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"]);
  const pushRef = upstreamRef ? readGitOrNull(repoPath, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{push}"]) : null;
  const { ahead, behind } = upstreamRef ? countAheadBehind(repoPath, upstreamRef) : { ahead: 0, behind: 0 };
  const { stagedFiles, unstagedCount } = parsePorcelainStatus(runGit(repoPath, ["status", "--porcelain", "-z", "--no-renames"]));
  return {
    branchName,
    onDefaultBranch: branchName !== null && isDefaultBranch(repoPath, branchName),
    upstreamRef,
    pushRef,
    ahead,
    behind,
    stagedFiles,
    unstagedCount,
    ghInstalled: isGhInstalled(),
  };
}

/** origin/HEAD names the default branch; without it, main or master is taken for it. */
function isDefaultBranch(repoPath: string, branch: string): boolean {
  const originHead = readGitOrNull(repoPath, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]);
  if (originHead) return originHead.replace(/^origin\//, "") === branch;
  return branch === "main" || branch === "master";
}

function countAheadBehind(repoPath: string, upstream: string): { ahead: number; behind: number } {
  const counts = readGitOrNull(repoPath, ["rev-list", "--left-right", "--count", `${upstream}...HEAD`]);
  const [behind, ahead] = (counts ?? "").split(/\s+/).map(Number);
  return { ahead: Number.isFinite(ahead) ? ahead! : 0, behind: Number.isFinite(behind) ? behind! : 0 };
}

/** `git status --porcelain -z`: NUL-ended records, index letter, worktree letter, space, path. */
export function parsePorcelainStatus(output: string): Pick<CommitState, "stagedFiles" | "unstagedCount"> {
  const stagedFiles: CommitState["stagedFiles"] = [];
  let unstagedCount = 0;
  for (const record of output.split("\0")) {
    if (record.length < 4) continue;
    const index = record[0]!;
    const worktree = record[1]!;
    const path = record.slice(3);
    if (index === "?") {
      unstagedCount++;
      continue;
    }
    if (worktree !== " ") unstagedCount++;
    if (index !== " ") stagedFiles.push({ path, kind: MAP_STATUS_LETTER_TO_KIND[index] ?? "modified" });
  }
  return { stagedFiles, unstagedCount };
}

/** Asked of a login shell, the one the run goes in: a desktop-started server may lack its PATH. */
function isGhInstalled(): boolean {
  if (ghCheck && Date.now() - ghCheck.atMs < GH_CHECK_TTL_MS) return ghCheck.installed;
  const shell = process.env.SHELL || "/bin/sh";
  const result = spawnSync(shell, ["-l", "-c", "command -v gh"], { stdio: "ignore", timeout: 5000 });
  ghCheck = { installed: result.status === 0, atMs: Date.now() };
  return ghCheck.installed;
}

export function stageEveryChange(repoPath: string): void {
  runGit(repoPath, ["add", "-A"]);
}

/** Each changed path's stage, from `git status --porcelain -z`: index letter, worktree letter. */
export function parseFileStages(output: string): Map<string, FileStage> {
  const stages = new Map<string, FileStage>();
  for (const record of output.split("\0")) {
    if (record.length < 4) continue;
    const index = record[0]!;
    const worktree = record[1]!;
    const inIndex = index !== " " && index !== "?";
    const inWorktree = worktree !== " ";
    stages.set(record.slice(3), inIndex && inWorktree ? "partial" : inIndex ? "staged" : "unstaged");
  }
  return stages;
}

/** The `git status` that parseFileStages reads. */
export const FILE_STAGES_ARGS = ["status", "--porcelain", "-z", "--no-renames", "--untracked-files=all"];

export function readFileStages(repoPath: string): Map<string, FileStage> {
  return parseFileStages(runGit(repoPath, FILE_STAGES_ARGS));
}

/** moon's dot click: the whole file goes in the index, or comes out of it. Paths are taken literally. */
export function setFileStaging(repoPath: string, paths: string[], stage: boolean): void {
  if (!paths.length) return;
  if (stage) runGit(repoPath, ["--literal-pathspecs", "add", "-A", "--", ...paths]);
  else runGit(repoPath, ["--literal-pathspecs", "reset", "-q", "--", ...paths]);
}

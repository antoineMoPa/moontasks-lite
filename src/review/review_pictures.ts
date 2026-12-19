// The bytes of a picture a review shows, before or after its change: out of git for a commit, a
// range or HEAD, and from the working tree for the new side of local changes.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { isEncryptedName, isPictureName } from "../files/file_names.js";
import { resolveRepoFileForReading } from "../files/repo_paths.js";
import { UserError } from "../store/board_file.js";
import { checkCommitRevision, findReviewRepoPath, splitCommitRange, type ReviewSource } from "./review_diff.js";

export type PictureSide = "before" | "after";

const PICTURE_LIMIT_BYTES = 64 * 1024 * 1024;

/** The revision one side of a change is read at; null is the working tree. */
function findRevisionOfSide(repoPath: string, commit: string | null, side: PictureSide): string | null {
  if (!commit) return side === "before" ? "HEAD" : null;
  const revision = checkCommitRevision(commit);
  const range = splitCommitRange(revision);
  if (!range) return side === "before" ? `${revision}^` : revision;
  if (side === "after") return range.tip;
  return range.mergeBase ? runGitForBytes(repoPath, ["merge-base", range.base, range.tip]).toString("utf8").trim() : range.base;
}

export function readReviewPicture(boardRepo: string, review: ReviewSource, path: string, side: PictureSide): Buffer {
  if (!isPictureName(path) || isEncryptedName(path)) throw new UserError(`${path} is not a picture`);
  const repoPath = findReviewRepoPath(boardRepo, review);
  const revision = findRevisionOfSide(repoPath, review.commit ?? null, side);
  if (revision === null) return readFileSync(resolveRepoFileForReading(repoPath, path));
  return runGitForBytes(repoPath, ["cat-file", "blob", `${revision}:${path}`]);
}

function runGitForBytes(repoPath: string, args: string[]): Buffer {
  try {
    return execFileSync("git", ["-C", repoPath, ...args], { maxBuffer: PICTURE_LIMIT_BYTES, stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    throw new UserError("git could not read that picture");
  }
}

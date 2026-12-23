// moon's "discard the whole file": a file of a review's local changes goes back to what HEAD has,
// in the index and on disk; a new file is deleted. It cannot be undone, so it only acts on the
// change the page showed, and never writes over something else on disk.

import { lstatSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import type { DiffFile } from "../board_types.js";
import { readReviewDiff } from "../review/review_diff.js";
import { UserError } from "../store/board_file.js";
import { readFileStages, runGit } from "./commit_state.js";

const SUBMODULE_MODE = "160000";

/** Discard the file the page shows at `path`, when its content is still the `version` shown there. */
export async function discardFileChanges(repoPath: string, path: string, version: string | null): Promise<void> {
  // git status names paths from the root of the repo: in a subfolder they would name other files.
  if (runGit(repoPath, ["rev-parse", "--show-prefix"]).trim()) throw new UserError("this review is on a folder inside a repo: discard from the repo's own review");
  const { files } = await readReviewDiff(repoPath, null);
  const file = files.find((candidate) => candidate.path === path && (candidate.version ?? null) === version);
  if (!file) throw new UserError(`${path} changed since this review was drawn; nothing was discarded`);

  const paths = listPathsOfChange(file);
  const changedPaths = readFileStages(repoPath);
  for (const changed of paths) {
    if (!changedPaths.has(changed)) throw new UserError(`git lists no change on ${changed}; nothing was discarded`);
    if (files.filter((candidate) => candidate.path === changed).length > 1)
      throw new UserError(`${changed} is both deleted and new in this review: stage it whole first; nothing was discarded`);
    refuseSubmodule(repoPath, changed);
  }
  const committed = paths.filter((changed) => isPathInHead(repoPath, changed));
  const added = paths.filter((changed) => !committed.includes(changed));
  for (const restored of committed) refuseOverwritingAnotherFile(repoPath, restored);
  if (file.movedFrom) refuseOverwritingFileAtMoveSource(repoPath, file.movedFrom);

  // Restore first: a move whose old side cannot come back keeps its new one.
  if (committed.length) runGit(repoPath, ["--literal-pathspecs", "checkout", "-q", "HEAD", "--", ...committed]);
  for (const created of added) {
    runGit(repoPath, ["--literal-pathspecs", "rm", "-q", "--cached", "-f", "--ignore-unmatch", "--", created]);
    if (findKindOnDisk(join(repoPath, created))) unlinkSync(join(repoPath, created));
  }
}

/** A move is one change on two paths: discarding either side puts the file back where it was. */
function listPathsOfChange(file: DiffFile): string[] {
  const otherSide = file.movedFrom ?? file.movedTo;
  return otherSide ? [file.path, otherSide] : [file.path];
}

function isPathInHead(repoPath: string, path: string): boolean {
  try {
    runGit(repoPath, ["rev-parse", "--verify", "--quiet", "HEAD"]);
  } catch {
    return false; // No commit yet: every file is new.
  }
  return runGit(repoPath, ["ls-tree", "-z", "HEAD", "--", path]).length > 0;
}

function refuseSubmodule(repoPath: string, path: string): void {
  const entries = runGit(repoPath, ["--literal-pathspecs", "ls-files", "--stage", "-z", "--", path]);
  if (entries.startsWith(SUBMODULE_MODE)) throw new UserError(`${path} is a submodule: discard its changes from its own review`);
}

/** git's checkout deletes a folder, or a file, standing where a restored file or its folder goes. */
function refuseOverwritingAnotherFile(repoPath: string, path: string): void {
  if (findKindOnDisk(join(repoPath, path)) === "folder") throw new UserError(`${path} is a folder now; nothing was discarded`);
  for (let folder = dirname(path); folder !== "."; folder = dirname(folder)) {
    if (findKindOnDisk(join(repoPath, folder)) === "file") throw new UserError(`${folder} is a file now; nothing was discarded`);
  }
}

/** A move's old path is empty on disk: a file there now was written since, and checkout would replace it. */
function refuseOverwritingFileAtMoveSource(repoPath: string, movedFrom: string): void {
  if (findKindOnDisk(join(repoPath, movedFrom))) throw new UserError(`${movedFrom} holds another file now; nothing was discarded`);
}

function findKindOnDisk(fullPath: string): "file" | "folder" | null {
  try {
    return lstatSync(fullPath).isDirectory() ? "folder" : "file";
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === "ENOENT" || code === "ENOTDIR") return null;
    throw error;
  }
}

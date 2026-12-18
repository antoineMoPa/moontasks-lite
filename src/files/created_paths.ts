// A file or folder the file finder creates from a typed path that names nothing yet. A path
// ending in `/` is a folder. Missing folders on the way are made too. Like writes, it stays
// inside the repo: no `..`, no absolute path, no symlink out, nothing in `.git`.

import { existsSync, mkdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { UserError } from "../store/board_file.js";
import { isEncryptedName } from "./file_names.js";
import { isInsideGitFolder, isPathInsideFolder, splitRepoRelativePath } from "./repo_paths.js";

export interface CreatedPath {
  /** From the repo root, forward slashes; a folder ends in `/`. */
  path: string;
  kind: "file" | "folder";
  /** False when it was already there: the finder opens it, or goes into it, all the same. */
  created: boolean;
}

/** Creates the file, or the folder for a path ending in `/`, with the folders it lacks. */
export function createRepoPath(repoPath: string, typed: string): CreatedPath {
  const kind = /[/\\]$/.test(typed.trim()) ? "folder" : "file";
  const parts = splitRepoRelativePath(typed.trim());
  if (isInsideGitFolder(parts)) throw new UserError("nothing is created inside .git here");
  const shown = parts.join("/");
  if (kind === "file" && isEncryptedName(shown)) throw new UserError(`${shown} is named as encrypted: it is only written with its passphrase`);
  const root = realpathSync(repoPath);
  const full = join(root, ...parts);
  const path = kind === "folder" ? `${shown}/` : shown;
  checkDeepestFolderInsideRepo(root, full, shown);
  if (existsSync(full)) {
    const isFolder = statSync(full).isDirectory();
    if (isFolder !== (kind === "folder")) throw new UserError(`${shown} is already a ${isFolder ? "folder" : "file"}`);
    checkInsideRepo(root, realpathSync(full), shown);
    return { path, kind, created: false };
  }
  const folder = kind === "folder" ? full : dirname(full);
  mkdirSync(folder, { recursive: true });
  // A folder made just now is plain: the check above holds for it.
  checkInsideRepo(root, realpathSync(folder), shown);
  if (kind === "file") writeFileSync(full, "", { flag: "wx" });
  return { path, kind, created: true };
}

/** The nearest folder on the way that exists already, through its symlinks, has to be in the repo. */
function checkDeepestFolderInsideRepo(root: string, full: string, shown: string): void {
  let folder = dirname(full);
  while (!existsSync(folder)) folder = dirname(folder);
  checkInsideRepo(root, realpathSync(folder), shown);
}

function checkInsideRepo(root: string, real: string, shown: string): void {
  if (!isPathInsideFolder(root, real)) throw new UserError(`${shown} leads outside the repo`);
  if (isInsideGitFolder(relative(root, real).split(sep))) throw new UserError("nothing is created inside .git here");
}

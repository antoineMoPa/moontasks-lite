// A path typed in the file finder, completed from the disk as classic moon's file picker does:
// what is in the folder before the last `/`, narrowed by what follows it. It reaches what git
// does not list: ignored files, node_modules, submodules, and from `/`, `~` or `..` the rest
// of the disk.

import { readdirSync, realpathSync, statSync, type Dirent } from "node:fs";
import { homedir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { isInsideGitFolder, isPathInsideFolder } from "../files/repo_paths.js";
import { UserError } from "../store/board_file.js";
import type { CompletedPath, PathCompletion } from "../board_types.js";
import { buildFilePattern, listRepoFiles } from "./repo_search.js";

/** Past this the finder says how many more there are. */
const COMPLETION_LIMIT = 500;

const NOTHING: PathCompletion = { entries: [], more: 0, outsideRepo: false };

interface RankedEntry {
  completed: CompletedPath;
  name: string;
  rank: number;
}

export function completeTypedPath(repoPath: string, query: string, includeIgnored = false): PathCompletion {
  const typed = query.trim();
  if (!typed) return NOTHING;
  // A shell's Tab on these adds the `/`; the folder they name has no name to narrow by.
  if (typed === "~" || typed === ".." || typed.endsWith("/..")) {
    return { entries: [{ kind: "folder", line: `${typed}/`, listed: false }], more: 0, outsideRepo: true };
  }
  const nameStart = typed.lastIndexOf("/") + 1;
  const [typedFolder, typedName] = [typed.slice(0, nameStart), typed.slice(nameStart)];
  const root = realpathSync(repoPath);
  const listing = readTypedFolder(root, typedFolder);
  if (!listing) return NOTHING;

  const isListed = buildListedCheck(listRepoFiles(repoPath, includeIgnored));
  const inRepo = isPathInsideFolder(root, listing.folder) && !isInsideGitFolder(relative(root, listing.folder).split(sep));
  const ranked: RankedEntry[] = [];
  for (const entry of listing.entries) {
    const rank = rankEntryName(entry.name, typedName);
    if (rank === null || (inRepo && entry.name === ".git")) continue;
    const absolute = join(listing.folder, entry.name);
    const kind = readEntryKind(entry, absolute);
    if (!kind) continue;
    const repoRelative = inRepo ? relative(root, absolute).split(sep).join("/") : null;
    const line = `${typedFolder}${entry.name}${kind === "folder" ? "/" : ""}`;
    const listed = repoRelative !== null && isListed(repoRelative);
    if (kind === "folder") ranked.push({ completed: { kind, line, listed }, name: entry.name, rank });
    else {
      const leavesRepo = repoRelative === null || (entry.isSymbolicLink() && !isPathInsideFolder(root, realpathSync(absolute)));
      ranked.push({ completed: { kind, line, listed, path: leavesRepo ? absolute : repoRelative }, name: entry.name, rank });
    }
  }
  ranked.sort(compareRankedEntries);
  return {
    entries: ranked.slice(0, COMPLETION_LIMIT).map((entry) => entry.completed),
    more: Math.max(0, ranked.length - COMPLETION_LIMIT),
    outsideRepo: !inRepo,
  };
}

/** What is in the folder typed; null when there is none, and the query is only a search. */
function readTypedFolder(root: string, typedFolder: string): { folder: string; entries: Dirent[] } | null {
  const expanded = typedFolder.startsWith("~/") ? join(process.env.HOME || homedir(), typedFolder.slice(2)) : typedFolder;
  try {
    const folder = realpathSync(resolve(root, expanded));
    return { folder, entries: readdirSync(folder, { withFileTypes: true }) };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EACCES" || code === "EPERM") throw new UserError(`${typedFolder} cannot be read: permission denied`);
    return null;
  }
}

/** A symlink is what it leads to; one leading nowhere, a socket or a device is left out. */
function readEntryKind(entry: Dirent, absolute: string): "file" | "folder" | null {
  if (entry.isDirectory()) return "folder";
  if (entry.isFile()) return "file";
  if (!entry.isSymbolicLink()) return null;
  try {
    const target = statSync(absolute);
    return target.isDirectory() ? "folder" : target.isFile() ? "file" : null;
  } catch {
    return null;
  }
}

/** moon's rank: the name itself, then its start, then anywhere in it. Null when it is not in the name. */
function rankEntryName(name: string, typed: string): number | null {
  if (!typed) return 0;
  const pattern = buildFilePattern(typed);
  if (pattern) return pattern.test(name) ? 0 : null;
  const [lowerName, lowerTyped] = [name.toLowerCase(), typed.toLowerCase()];
  if (lowerName === lowerTyped) return 0;
  if (lowerName.startsWith(lowerTyped)) return 1;
  return lowerName.includes(lowerTyped) ? 2 : null;
}

/** As in moon: the best match first, dotfiles after the rest, folders before files. */
function compareRankedEntries(a: RankedEntry, b: RankedEntry): number {
  return a.rank - b.rank
    || Number(a.name.startsWith(".")) - Number(b.name.startsWith("."))
    || Number(a.completed.kind === "file") - Number(b.completed.kind === "file")
    || a.name.toLowerCase().localeCompare(b.name.toLowerCase());
}

/** Whether the finder's search lists a repo path: a file by its name, a folder by a file in it. */
function buildListedCheck(files: string[]): (path: string) => boolean {
  const listed = new Set<string>();
  for (const file of files) {
    listed.add(file);
    for (let end = file.lastIndexOf("/"); end > 0; end = file.lastIndexOf("/", end - 1)) {
      const folder = file.slice(0, end);
      if (listed.has(folder)) break;
      listed.add(folder);
    }
  }
  return (path) => listed.has(path);
}

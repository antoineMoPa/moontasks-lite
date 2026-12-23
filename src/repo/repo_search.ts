// The repo's files for the palette: names (tracked and untracked) and content matches, both
// through git so .gitignore is honored - unless "include gitignored" is ticked, as in moon,
// which still never reads node_modules.

import { execFile, execFileSync } from "node:child_process";
import { statSync } from "node:fs";
import { relative, resolve } from "node:path";
import { promisify } from "node:util";
import { UserError } from "../store/board_file.js";

const FILE_LIST_TTL_MS = 3000;
const CONTENT_MATCH_LIMIT = 60;
const OUTPUT_LIMIT_BYTES = 32 * 1024 * 1024;

const execFileAsync = promisify(execFile);

export interface ContentMatch {
  path: string;
  line: number;
  text: string;
}

/** What moon never searches, even with the ignored files in: dependencies dwarf the repo. */
const NEVER_SEARCHED = /(^|\/)node_modules\//;

const cachedFiles = new Map<string, { at: number; files: string[] }>();

/** Drop the repo's cached file lists: a file was just made, and the next list has it. */
export function forgetRepoFileLists(): void {
  cachedFiles.clear();
}

export function listRepoFiles(repoPath: string, includeIgnored = false): string[] {
  const key = `${includeIgnored ? "all" : "tracked"}:${repoPath}`;
  const cached = cachedFiles.get(key);
  if (cached && Date.now() - cached.at < FILE_LIST_TTL_MS) return cached.files;
  const args = ["-C", repoPath, "ls-files", "--cached", "--others", ...(includeIgnored ? [] : ["--exclude-standard"]), "-z"];
  const output = execFileSync("git", args, { maxBuffer: OUTPUT_LIMIT_BYTES, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const files = [...new Set(output.split("\0").filter((path) => path && !NEVER_SEARCHED.test(path)))].sort();
  cachedFiles.set(key, { at: Date.now(), files });
  return files;
}

/**
 * moon's three kinds of file query: `/…/` is a regex, a query with `*` or `?` a wildcard
 * from the start of a name to the end of the path (`git*.rs` finds `src/git/hunks.rs`), and
 * anything else terms. A pattern is null for terms.
 */
export function buildFilePattern(query: string): RegExp | null {
  const typed = query.trim();
  if (typed.length > 2 && typed.startsWith("/") && typed.endsWith("/")) {
    try {
      return new RegExp(typed.slice(1, -1));
    } catch (error) {
      throw new UserError(`not a regex: ${error instanceof Error ? error.message : typed}`);
    }
  }
  if (!/[*?]/.test(typed)) return null;
  const wildcard = [...typed]
    .map((character) => (character === "*" ? ".*" : character === "?" ? "." : character.replace(/[.+^${}()|[\]\\/]/g, "\\$&")))
    .join("");
  return new RegExp(`(^|/)${wildcard}$`);
}

/** Ranked file names: every term must appear in the path; earlier, tighter matches first. */
export function findRepoFiles(repoPath: string, query: string, limit: number, includeIgnored = false): string[] {
  const files = listRepoFiles(repoPath, includeIgnored);
  const pattern = buildFilePattern(query);
  // A pattern's paths as moon ranks them: nearest the root first, alphabetical within a depth.
  if (pattern) {
    return files
      .filter((path) => pattern.test(path))
      .sort((a, b) => a.split("/").length - b.split("/").length || (a < b ? -1 : 1))
      .slice(0, limit);
  }
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return files.slice(0, limit);
  return files
    .map((path) => ({ path, score: scoreFilePath(path.toLowerCase(), terms) }))
    .filter((entry) => entry.score >= 0)
    .sort((a, b) => a.score - b.score || a.path.length - b.path.length)
    .slice(0, limit)
    .map((entry) => entry.path);
}

function scoreFilePath(path: string, terms: string[]): number {
  const name = path.slice(path.lastIndexOf("/") + 1);
  let score = 0;
  for (const term of terms) {
    const inName = name.indexOf(term);
    const inPath = path.indexOf(term);
    if (inPath < 0) return -1;
    score += inName >= 0 ? inName : 100 + inPath;
  }
  return score;
}

/**
 * The lines holding `query`. Off the server's thread: over a large repo git takes seconds, and
 * the other requests are answered meanwhile. `signal` ends a search nobody waits for any more.
 */
export async function searchRepoContents(
  repoPath: string,
  query: string,
  includeIgnored = false,
  signal?: AbortSignal,
): Promise<ContentMatch[]> {
  if (query.trim().length < 2) return [];
  let output = "";
  try {
    ({ stdout: output } = await execFileAsync(
      "git",
      ["-C", repoPath, "grep", "-n", "-I", "-i", "-F", "--untracked", ...(includeIgnored ? ["--no-exclude-standard"] : []),
        "--max-count=3", "-e", query.trim(), "--", ".", ":(exclude,glob)**/node_modules/**"],
      { maxBuffer: OUTPUT_LIMIT_BYTES, encoding: "utf8", signal },
    ));
  } catch {
    return []; // git grep exits 1 when nothing matches
  }
  const matches: ContentMatch[] = [];
  for (const row of output.split("\n")) {
    const match = /^(.*?):(\d+):(.*)$/.exec(row);
    if (match?.[1] && match[2]) matches.push({ path: match[1], line: Number(match[2]), text: match[3]!.trim().slice(0, 200) });
    if (matches.length >= CONTENT_MATCH_LIMIT) break;
  }
  return matches;
}

/** A repo file's absolute path, only for a file git lists: nothing ignored, nothing outside. */
export function resolveRepoFilePath(repoPath: string, path: string, includeIgnored = false): string {
  const full = resolve(repoPath, path);
  if (relative(repoPath, full).startsWith("..") || !listRepoFiles(repoPath, includeIgnored).includes(relative(repoPath, full))) {
    throw new UserError("not a file of this repo");
  }
  if (!statSync(full).isFile()) throw new UserError("not a file");
  return full;
}

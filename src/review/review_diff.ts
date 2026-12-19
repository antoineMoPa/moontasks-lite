// A review's change as files and hunks: the commit it names, or a range of them (`base..tip`,
// a whole pull request), or else the repo's working tree against HEAD with new files counted as added whole.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import type { DiffFile, DiffHunk, DiffLine, FileStage, ReviewDiff } from "../board_types.js";
import { readFileStages } from "../commit/commit_state.js";
import { UserError } from "../store/board_file.js";

/** What a review shows: a repo under the board (`.` when none is named) and a commit or a range, or its local changes. */
export interface ReviewSource {
  repo?: string | null;
  commit?: string | null;
}

const GIT_OUTPUT_LIMIT_BYTES = 16 * 1024 * 1024;
const NEW_FILE_LIMIT_BYTES = 512 * 1024;

export function findReviewRepoPath(boardRepo: string, review: ReviewSource | null): string {
  const reviewRepo = resolve(boardRepo, review?.repo ?? ".");
  if (relative(boardRepo, reviewRepo).startsWith("..")) throw new UserError("the review's repo is outside the board");
  return reviewRepo;
}

/** A commit range (`base..tip`, or `base...tip` from their merge base) split in its two ends, else null. */
export function splitCommitRange(commit: string): { base: string; tip: string; mergeBase: boolean } | null {
  const match = /^(.+?)(\.\.\.?)(.+)$/.exec(commit.trim());
  if (!match) return null;
  return { base: match[1]!, tip: match[3]!, mergeBase: match[2] === "..." };
}

/** The commit a review's change ends on: the tip of its range, or the commit itself. */
export function findTipOfCommit(commit: string): string {
  return splitCommitRange(commit)?.tip ?? commit.trim();
}

/** A `commit:` value git reads as a revision, never as an option. */
export function checkCommitRevision(commit: string): string {
  const trimmed = commit.trim();
  if (!/^[\w./~^@{}-]+$/.test(trimmed) || trimmed.startsWith("-") || /\.\.\.?-/.test(trimmed))
    throw new UserError(`the review's commit is not a commit or a range: ${commit}`);
  return trimmed;
}

export function readReviewDiff(boardRepo: string, review: ReviewSource | null): ReviewDiff {
  const repoPath = findReviewRepoPath(boardRepo, review);
  // quotepath off: a name with an accent, or macOS's narrow space in a screenshot's, comes as it is.
  const git = (args: string[]) =>
    execFileSync("git", ["-C", repoPath, "-c", "core.quotepath=false", ...args], { encoding: "utf8", maxBuffer: GIT_OUTPUT_LIMIT_BYTES, stdio: ["ignore", "pipe", "ignore"] });
  const commit = review?.commit ?? null;
  let files: DiffFile[];
  if (commit) {
    const revision = checkCommitRevision(commit);
    files = splitCommitRange(revision)
      ? parseUnifiedDiff(git(["diff", "--patch", "-M", "-U3", "--no-color", revision]))
      : parseUnifiedDiff(git(["show", "--format=", "--patch", "-M", "-U3", "--no-color", revision]));
  } else {
    const hasHead = (() => {
      try {
        git(["rev-parse", "--verify", "HEAD"]);
        return true;
      } catch {
        return false;
      }
    })();
    const tracked = hasHead ? parseUnifiedDiff(git(["diff", "--patch", "-M", "-U3", "--no-color", "HEAD"])) : [];
    const untracked = git(["ls-files", "--others", "--exclude-standard"])
      .split("\n")
      .filter(Boolean)
      .map((path) => describeNewFile(repoPath, path))
      .filter((file): file is DiffFile => file !== null);
    files = [...tracked, ...untracked].sort((a, b) => a.path.localeCompare(b.path));
    markFileStages(files, readFileStages(repoPath));
  }
  pairMovedFiles(files);
  return { repoLabel: review?.repo ?? ".", repoPath, commit, files };
}

/** A file git saw renamed stands on both paths: one stage when they agree, partial when not. */
function markFileStages(files: DiffFile[], stages: Map<string, FileStage>): void {
  for (const file of files) {
    const paths = file.status === "renamed" && file.movedFrom ? [file.path, file.movedFrom] : [file.path];
    const found = new Set(paths.map((path) => stages.get(path) ?? "unstaged"));
    file.stage = found.size === 1 ? [...found][0]! : "partial";
  }
}

/** Parse `git diff` / `git show` output into files and hunks. */
export function parseUnifiedDiff(text: string): DiffFile[] {
  const files: DiffFile[] = [];
  let file: DiffFile | null = null;
  let hunk: DiffHunk | null = null;
  let oldNumber = 0;
  let newNumber = 0;
  for (const line of text.split("\n")) {
    if (line.startsWith("diff --git ")) {
      const match = / b\/(.*)$/.exec(line);
      file = { path: match?.[1] ?? line, status: "modified", additions: 0, deletions: 0, binary: false, hunks: [] };
      files.push(file);
      hunk = null;
      continue;
    }
    if (!file) continue;
    if (!hunk) {
      if (line.startsWith("new file mode")) file.status = "added";
      else if (line.startsWith("deleted file mode")) file.status = "deleted";
      else if (line.startsWith("rename from ")) file.movedFrom = line.slice("rename from ".length);
      else if (line.startsWith("rename to ")) {
        file.status = "renamed";
        file.path = line.slice("rename to ".length);
      } else if (line.startsWith("index ")) file.version = line.slice("index ".length).split(" ")[0]!;
      else if (line.startsWith("Binary files")) file.binary = true;
    }
    const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line);
    if (header) {
      oldNumber = Number(header[1]);
      newNumber = Number(header[2]);
      hunk = { id: describeHunkId(file.path, line), header: line, lines: [] };
      file.hunks.push(hunk);
      continue;
    }
    if (!hunk) continue;
    const kind = line[0];
    const body = line.slice(1);
    if (kind === "+") {
      hunk.lines.push({ kind: "add", oldNumber: null, newNumber: newNumber++, text: body });
      file.additions += 1;
    } else if (kind === "-") {
      hunk.lines.push({ kind: "del", oldNumber: oldNumber++, newNumber: null, text: body });
      file.deletions += 1;
    } else if (kind === " ") {
      hunk.lines.push({ kind: "context", oldNumber: oldNumber++, newNumber: newNumber++, text: body });
    }
  }
  return files;
}

/**
 * moon's move pairing (review/files.rs): a deleted file whose every line reappears as an
 * added file is one file moved - an unstaged `mv` reads as a delete and an untracked add.
 */
function pairMovedFiles(files: DiffFile[]): void {
  const textOf = (file: DiffFile, kind: "add" | "del") =>
    file.hunks.flatMap((hunk) => hunk.lines.filter((line) => line.kind === kind).map((line) => line.text)).join("\n");
  const added = files.filter((file) => file.status === "added" && !file.binary && file.hunks.length);
  for (const deleted of files.filter((file) => file.status === "deleted" && !file.binary && file.hunks.length)) {
    const text = textOf(deleted, "del");
    const target = added.find((file) => !file.movedFrom && textOf(file, "add") === text);
    if (!target) continue;
    deleted.movedTo = target.path;
    target.movedFrom = deleted.path;
  }
}

function describeNewFile(repoPath: string, path: string): DiffFile | null {
  const full = join(repoPath, path);
  if (!existsSync(full) || !statSync(full).isFile()) return null;
  const stats = statSync(full);
  const version = `${Math.floor(stats.mtimeMs)}:${stats.size}`;
  const file: DiffFile = { path, status: "added", additions: 0, deletions: 0, binary: false, hunks: [], version };
  if (stats.size > NEW_FILE_LIMIT_BYTES) {
    file.binary = true;
    return file;
  }
  const text = readFileSync(full, "utf8");
  if (text.includes("\u0000")) {
    file.binary = true;
    return file;
  }
  const rows = text.endsWith("\n") ? text.slice(0, -1).split("\n") : text.split("\n");
  const header = `@@ -0,0 +1,${rows.length} @@`;
  const lines: DiffLine[] = rows.map((row, index) => ({ kind: "add", oldNumber: null, newNumber: index + 1, text: row }));
  file.additions = rows.length;
  file.hunks.push({ id: describeHunkId(path, header), header, lines });
  return file;
}

function describeHunkId(path: string, header: string): string {
  return createHash("sha1").update(`${path}\n${header}`).digest("hex").slice(0, 12);
}

/** moon's excerpt keeps this many lines of context on each side (review/hunks/excerpt.rs). */
const EXCERPT_CONTEXT_LINES = 3;

/** The lines a comment is on, with context, as a small patch: what the agent reads above it. */
export function describePatchExcerpt(file: DiffFile, hunk: DiffHunk, firstIndex: number, lastIndex: number): string {
  const from = Math.max(0, firstIndex - EXCERPT_CONTEXT_LINES);
  const to = Math.min(hunk.lines.length - 1, lastIndex + EXCERPT_CONTEXT_LINES);
  const lines = hunk.lines.slice(from, to + 1).map((line) => {
    const mark = line.kind === "add" ? "+" : line.kind === "del" ? "-" : " ";
    return `${mark}${line.text}`;
  });
  return [`--- a/${file.path}`, `+++ b/${file.path}`, hunk.header, ...lines].join("\n");
}

/** The selected lines' text, as moon's fresh-agent prompt quotes it. */
export function describeSelection(hunk: DiffHunk, firstIndex: number, lastIndex: number): string {
  return hunk.lines.slice(firstIndex, lastIndex + 1).map((line) => line.text).join("\n");
}

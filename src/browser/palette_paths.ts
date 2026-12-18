// What the file finder lists for a query: the files the repo search found, and the files and
// folders that complete a typed path - see src/repo/path_completion.ts.

import type { CompletedPath, PathCompletion } from "../board_types.js";

/** One row of the finder. A file's `path` is from the repo root, or absolute outside the repo. */
export type FoundPath = { kind: "file"; path: string; line?: string } | { kind: "folder"; line: string };

/** Whether what is typed is a path on its way, which Tab completes, rather than a name to search for. */
export function isTypedPath(query: string): boolean {
  const typed = query.trim();
  return typed.includes("/") || typed === "~" || typed === "..";
}

/**
 * The finder's rows. A path outside the repo lists only what is there. In the repo the search
 * keeps its place on top, except that a typed path puts first what the search cannot find.
 */
export function mergeFoundPaths(query: string, files: string[], completion: PathCompletion | undefined): FoundPath[] {
  const entries = completion?.entries ?? [];
  if (completion?.outsideRepo && entries.length) return entries.map(describeCompletedPath);
  const searched: FoundPath[] = files.map((path) => ({ kind: "file", path }));
  const found = new Set(files);
  const rest = entries.filter((entry) => entry.kind === "folder" || !found.has(entry.path));
  if (!isTypedPath(query)) return [...searched, ...rest.map(describeCompletedPath)];
  return [
    ...rest.filter((entry) => !entry.listed).map(describeCompletedPath),
    ...searched,
    ...rest.filter((entry) => entry.listed).map(describeCompletedPath),
  ];
}

function describeCompletedPath(entry: CompletedPath): FoundPath {
  return entry.kind === "folder" ? { kind: "folder", line: entry.line } : { kind: "file", path: entry.path, line: entry.line };
}

/**
 * The line as a shell's Tab leaves it: as far as every entry starting with it agrees. With
 * nothing to add, the highlighted row's own path, so Tab always goes on. Null at its end.
 */
export function completeTypedLine(typed: string, completion: PathCompletion | undefined, highlighted: FoundPath | undefined): string | null {
  const starting = (completion?.entries ?? []).map((entry) => entry.line).filter((line) => line.toLowerCase().startsWith(typed.toLowerCase()));
  let shared = starting[0] ?? "";
  for (const line of starting) {
    while (!line.toLowerCase().startsWith(shared.toLowerCase())) shared = shared.slice(0, -1);
  }
  if (shared.length > typed.length) return shared;
  const line = highlighted?.line ?? (highlighted?.kind === "file" ? highlighted.path : undefined);
  return line && line !== typed ? line : null;
}

/**
 * The repo path the finder offers to create for what is typed: a folder when it ends in `/`.
 * Null when it names something found, or leaves the repo (`/`, `~`, `..`), where nothing is created.
 */
export function findPathToCreate(query: string, found: FoundPath[]): { path: string; kind: "file" | "folder" } | null {
  const typed = query.trim().replace(/^(\.\/)+/, "");
  if (!typed || typed === "/" || /[*?]/.test(typed) || typed.startsWith("/") || typed.startsWith("~")) return null;
  const parts = typed.split("/").filter(Boolean);
  if (!parts.length || parts.some((part) => part === ".." || part === ".")) return null;
  const kind = typed.endsWith("/") ? "folder" : "file";
  const path = `${parts.join("/")}${kind === "folder" ? "/" : ""}`;
  const isFound = found.some((entry) => entry.kind === "folder" ? entry.line.replace(/^(\.\/)+/, "") === path || entry.line === `${path}/` : entry.path === path);
  return isFound ? null : { path, kind };
}

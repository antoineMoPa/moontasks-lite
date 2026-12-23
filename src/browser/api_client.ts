// Typed calls to the server's /api/. The token travels as a same-site cookie.

import type { BoardColumn, BoardLane, CommitPanelData, CommitRunKind, CommitRunView, BoardView, ColumnEnd, ColumnSort, CommentTarget, HistoryEntry, HistoryRecord, HookRunStarted, PathCompletion, RemoveHookRequest, ReviewComment, ReviewPageData, RunHookNowRequest, SaveHookRequest, ShellRunView, SubmoduleView, StartableAgent, StartedRun, BuildTarget, ProjectCommand, ProjectSettingsView, WorkspaceColor } from "../board_types.js";

async function requestJson<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? null : JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });
  const value = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(value.error ?? `${method} ${path} failed (${response.status})`);
  return value;
}

const taskPath = (taskId: string) => `/api/tasks/${encodeURIComponent(taskId)}`;

export const api = {
  fetchBoard: () => requestJson<BoardView>("GET", "/api/board"),
  /** `lane`: the swimlane the card starts in; undefined, the default lane. */
  createTask: (title: string, column: string, end: ColumnEnd, lane?: string) =>
    requestJson<{ id: string }>("POST", "/api/tasks", { title, column, end, ...(lane ? { lane } : {}) }),
  renameTask: (taskId: string, title: string) => requestJson("PATCH", taskPath(taskId), { title }),
  setTaskTags: (taskId: string, tags: string[]) => requestJson("PATCH", taskPath(taskId), { tags }),
  moveTask: (taskId: string, column: string, index: number) =>
    requestJson("POST", `${taskPath(taskId)}/move`, { column, index }),
  /** `lane`: the swimlane the cards move to; undefined keeps each in its own. */
  moveTasks: (taskIds: string[], column: string, index: number, lane?: string) =>
    requestJson("POST", "/api/tasks/move", { ids: taskIds, column, index, ...(lane ? { lane } : {}) }),
  addLane: (label: string) => requestJson<BoardLane>("POST", "/api/lanes", { label }),
  renameLane: (laneId: string, label: string) => requestJson("PATCH", `/api/lanes/${encodeURIComponent(laneId)}`, { label }),
  reorderLanes: (ids: string[]) => requestJson("PUT", "/api/lanes/order", { ids }),
  removeLane: (laneId: string) => requestJson("DELETE", `/api/lanes/${encodeURIComponent(laneId)}`),
  readNotes: (taskId: string) => requestJson<{ notes: string }>("GET", `${taskPath(taskId)}/notes`),
  writeNotes: (taskId: string, notes: string) => requestJson("PUT", `${taskPath(taskId)}/notes`, { notes }),
  startRun: (taskId: string, agent: StartableAgent, prompt?: string) =>
    requestJson<StartedRun>("POST", `${taskPath(taskId)}/runs`, { agent, prompt }),
  startShellInTaskFolder: (taskId: string) =>
    requestJson<StartedRun>("POST", `${taskPath(taskId)}/runs`, { agent: "shell", opensIn: "task_folder" }),
  openWorkLog: () => requestJson<{ path: string; stamp: string }>("POST", "/api/work-log"),
  fetchProject: () => requestJson<ProjectSettingsView>("GET", "/api/project"),
  saveProjectTargets: (targets: BuildTarget[]) => requestJson<ProjectSettingsView>("PUT", "/api/project/targets", { targets }),
  setWorkspaceColor: (color: WorkspaceColor) => requestJson<ProjectSettingsView>("PUT", "/api/project/color", { color }),
  runProjectCommand: (target: string, which: ProjectCommand) =>
    requestJson<{ terminalId: string }>("POST", "/api/project/run", { target, which }),
  startRepoShell: (repo = ".") => requestJson<{ terminalId: string }>("POST", "/api/shells", { repo }),
  resumeRun: (taskId: string, runId: string) =>
    requestJson<StartedRun>("POST", `${taskPath(taskId)}/runs/${encodeURIComponent(runId)}/resume`),
  removeRunOfTask: (taskId: string, runId: string) =>
    requestJson("DELETE", `${taskPath(taskId)}/runs/${encodeURIComponent(runId)}`),
  stopTerminal: (terminalId: string) => requestJson("POST", `/api/terminals/${encodeURIComponent(terminalId)}/stop`),
  addColumn: (label: string, at?: number) => requestJson<BoardColumn>("POST", "/api/columns", { label, at }),
  setColumnSort: (columnId: string, sort: ColumnSort | null) =>
    requestJson("PATCH", `/api/columns/${encodeURIComponent(columnId)}`, { sort }),
  deleteTask: (taskId: string) => requestJson("DELETE", taskPath(taskId)),
  renameColumn: (columnId: string, label: string) =>
    requestJson("PATCH", `/api/columns/${encodeURIComponent(columnId)}`, { label }),
  reorderColumns: (ids: string[]) => requestJson("PUT", "/api/columns/order", { ids }),
  findFiles: (query: string, includeIgnored = false) =>
    requestJson<{ files: string[]; completion?: PathCompletion }>(
      "GET", `/api/repo/files?complete&q=${encodeURIComponent(query)}${includeIgnored ? "&ignored" : ""}`),
  /** Aborting `signal` also ends the search on the server. */
  searchContents: (query: string, includeIgnored: boolean, signal: AbortSignal) =>
    requestJson<{ matches: Array<{ path: string; line: number; text: string }> }>(
      "GET", `/api/repo/contents?q=${encodeURIComponent(query)}${includeIgnored ? "&ignored" : ""}`, undefined, signal),
  readReview: (ref: ReviewRef) => requestJson<ReviewPageData>("GET", `/api/review?${describeReviewQuery(ref)}`),
  addComment: (ref: ReviewRef, draft: { path: string; hunkId: string; firstLine: number; lastLine: number; text: string }) =>
    requestJson<ReviewComment>("POST", "/api/review/comments", { ...ref, ...draft }),
  resolveComment: (ref: ReviewRef, commentId: string, resolved: boolean) =>
    requestJson<ReviewComment>("PATCH", `/api/review/comments/${encodeURIComponent(commentId)}`, { ...ref, resolved }),
  deleteComment: (ref: ReviewRef, commentId: string) =>
    requestJson("DELETE", `/api/review/comments/${encodeURIComponent(commentId)}?${describeReviewQuery(ref)}`),
  sendComments: (ref: ReviewRef, commentIds: string[], target: CommentTarget) =>
    requestJson<{ terminalId: string }>("POST", "/api/review/send", { ...ref, commentIds, target }),
  listSubmodules: () => requestJson<SubmoduleView[]>("GET", "/api/submodules"),
  removeColumn: (columnId: string) => requestJson("DELETE", `/api/columns/${encodeURIComponent(columnId)}`),
  renameRun: (taskId: string, runId: string, name: string) =>
    requestJson("PATCH", `/api/tasks/${encodeURIComponent(taskId)}/runs/${encodeURIComponent(runId)}`, { name }),
  linkRepoFile: (taskId: string, path: string) =>
    requestJson("POST", `/api/tasks/${encodeURIComponent(taskId)}/files`, { path }),
  unlinkTaskFile: (taskId: string, key: string) =>
    requestJson("DELETE", `/api/tasks/${encodeURIComponent(taskId)}/files?key=${encodeURIComponent(key)}`),
  readPaletteHistory: () => requestJson<{ entries: HistoryEntry[]; shell: boolean }>("GET", "/api/palette/history"),
  recordInPaletteHistory: (record: HistoryRecord) => requestJson("POST", "/api/palette/history", record),
  startShellLine: (line: string) => requestJson<ShellRunView>("POST", "/api/palette/shell", { line }),
  readShellRun: (id: string) => requestJson<ShellRunView>("GET", `/api/palette/shell/${encodeURIComponent(id)}`),
  stopShellRun: (id: string) => requestJson("DELETE", `/api/palette/shell/${encodeURIComponent(id)}`),
  saveHook: (request: SaveHookRequest) => requestJson("PUT", "/api/hooks", request),
  removeHook: (request: RemoveHookRequest) => requestJson("DELETE", "/api/hooks", request),
  runHookNow: (request: RunHookNowRequest) => requestJson<HookRunStarted>("POST", "/api/hooks/run-now", request),
  readHookRunTrace: (taskId: string, runId: string) =>
    requestJson<{ filePath: string }>("GET", `/api/hooks/runs/${encodeURIComponent(taskId)}/${encodeURIComponent(runId)}/trace`),
  noteWindowFocus: (focused: boolean) => requestJson("POST", "/api/hooks/focus", { focused }),
  readCommitPanel: (ref: ReviewRef) => requestJson<CommitPanelData>("GET", `/api/commit?${describeReviewQuery(ref)}`),
  stageEveryChange: (ref: ReviewRef) => requestJson("POST", "/api/commit/stage-all", ref),
  setFileStaging: (ref: ReviewRef, paths: string[], stage: boolean) => requestJson("POST", "/api/commit/stage-file", { ...ref, paths, stage }),
  /** `version` is the one the page shows: the server leaves a file written since alone. */
  discardFile: (ref: ReviewRef, path: string, version: string | null) => requestJson("POST", "/api/commit/discard-file", { ...ref, path, version }),
  startCommitRun: (ref: ReviewRef, kind: CommitRunKind, message: string | null, pushesFirst: boolean) =>
    requestJson<CommitRunView>("POST", "/api/commit/runs", { ...ref, kind, message, pushesFirst }),
  readCommitRun: (runId: string) => requestJson<CommitRunView>("GET", `/api/commit/runs/${encodeURIComponent(runId)}`),
  dismissReview: (status: string, fileName: string) =>
    requestJson("DELETE", `/api/reviews/${encodeURIComponent(status)}/${encodeURIComponent(fileName)}`),
};

export function describeTaskFileUrl(taskId: string, key: string): string {
  return `${taskPath(taskId)}/file?key=${encodeURIComponent(key)}`;
}

/**
 * Which review a page shows: a task's (`task`, on its review file `review` or its first), or,
 * with no task, the local changes of the repo or of a submodule (`repo`, `.` by default).
 */
export interface ReviewRef {
  task: string | null;
  review: string | null;
  repo: string | null;
}

export function describeReviewQuery(ref: ReviewRef): string {
  const query = new URLSearchParams();
  if (ref.task) query.set("task", ref.task);
  if (ref.review) query.set("review", ref.review);
  if (ref.repo && ref.repo !== ".") query.set("repo", ref.repo);
  return query.toString();
}

/** The review page of a repo's local changes, with no task: the repo's own (`.`) or a submodule's. */
export function describeRepoReviewUrl(repo: string): string {
  const query = describeReviewQuery({ task: null, review: null, repo });
  return query ? `/review?${query}` : "/review";
}

/** The review page of a task, on one of its review files (`status/file.md`) or its first. */
/** Asks the board page for a shell tab at a repo (`.` or a submodule path), from a pane or
 * from the review page inside its iframe. */
export const OPEN_SHELL_EVENT = "moontasks:open-shell";
export function requestShellAtRepo(repo: string): void {
  const target = window.parent !== window ? window.parent.document : document;
  target.dispatchEvent(new CustomEvent<{ repo: string }>(OPEN_SHELL_EVENT, { detail: { repo } }));
}

export function describeReviewUrl(taskId: string, status?: string, fileName?: string): string {
  const review = status && fileName ? `&review=${encodeURIComponent(`${status}/${fileName}`)}` : "";
  return `/review?task=${encodeURIComponent(taskId)}${review}`;
}

export function describeRepoFileUrl(path: string, includeIgnored = false): string {
  return `/api/repo/file?path=${encodeURIComponent(path)}${includeIgnored ? "&ignored" : ""}`;
}

export function openSocket(path: string): WebSocket {
  const scheme = location.protocol === "https:" ? "wss" : "ws";
  return new WebSocket(`${scheme}://${location.host}${path}`);
}

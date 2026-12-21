// The demo's /api/: the real server's routes, answered from memory. A route the demo cannot
// serve answers 501 with a sentence the page shows.

import { addRecordToHistory, type BoardEventMessage, type ColumnEnd, type HistoryEntry, type HistoryRecord, type ShellRunView, type StartableAgent } from "../../../src/board_types.js";
import {
  addDecoyColumn, createDecoyTask, deleteDecoyTask, DemoError, describeDecoyBoard, findDecoyTask, linkDecoyFile, listDecoyColumns,
  moveDecoyTask, moveDecoyTasks, removeDecoyColumn, renameDecoyRun, reorderDecoyColumns, startRunOnDecoyTask, unlinkDecoyFile,
} from "./decoy_board.js";
import { DECOY_FILES, DECOY_REPO_PATH, listDecoyFiles } from "./decoy_repo.js";
import { addDecoyComment, deleteDecoyComment, findDecoyComment, readDecoyReview, sendDecoyComments, type CommentDraft } from "./decoy_review.js";
import { runPaletteShellLine, startFakeShell } from "./fake_shell.js";
import { createFakeTerminal, stopFakeTerminal } from "./fake_terminals.js";

export interface FakeAnswer {
  status: number;
  body: unknown;
}

type BoardListener = (message: BoardEventMessage) => void;
const boardListeners = new Set<BoardListener>();

export function subscribeToBoardEvents(listener: BoardListener): () => void {
  boardListeners.add(listener);
  return () => boardListeners.delete(listener);
}

export function announceBoardChange(): void {
  for (const listener of boardListeners) listener({ type: "board_changed" });
}

const ok = (body: unknown = {}): FakeAnswer => ({ status: 200, body });
const NOT_IN_DEMO = "not available in the demo: install with npx github:antoineMoPa/moontasks-lite#release";

let paletteHistory: HistoryEntry[] = [];
const shellRuns = new Map<string, ShellRunView>();

/** Answers a request to /api/; changes to the board are announced on /events. */
export function answerFakeRequest(method: string, url: URL, body: Record<string, unknown>): FakeAnswer {
  try {
    const answer = routeFakeRequest(method, url, body);
    if (method !== "GET") announceBoardChange();
    return answer;
  } catch (error) {
    if (error instanceof DemoError) return { status: 400, body: { error: error.message } };
    throw error;
  }
}

function routeFakeRequest(method: string, url: URL, body: Record<string, unknown>): FakeAnswer {
  const path = url.pathname.replace(/^.*?\/api\//, "/api/");
  const query = url.searchParams;
  const text = (name: string) => String(body[name] ?? "");
  if (method === "POST" && path === "/api/tasks/move") {
    return ok(moveDecoyTasks((body.ids as string[]) ?? [], text("column"), Number(body.index)));
  }
  const task = /^\/api\/tasks\/([^/]+)(\/.*)?$/.exec(path);
  if (task) return routeTaskRequest(method, decodeURIComponent(task[1]!), task[2] ?? "", body, query);
  const column = /^\/api\/columns\/([^/]+)$/.exec(path);
  if (column && column[1] !== "order") {
    const id = decodeURIComponent(column[1]!);
    const found = listDecoyColumns().find((candidate) => candidate.id === id);
    if (method === "DELETE") return ok(removeDecoyColumn(id));
    if (found && typeof body.label === "string") found.label = body.label;
    if (found && "sort" in body) {
      if (body.sort) found.sort = body.sort as never;
      else delete found.sort;
    }
    return ok();
  }
  const comment = /^\/api\/review\/comments\/([^/]+)$/.exec(path);
  if (comment) {
    const id = decodeURIComponent(comment[1]!);
    if (method === "DELETE") return ok(deleteDecoyComment(id));
    const found = findDecoyComment(id);
    found.resolved = !!body.resolved;
    return ok(found);
  }
  const shellRun = /^\/api\/palette\/shell\/([^/]+)$/.exec(path);
  if (shellRun) return ok(shellRuns.get(decodeURIComponent(shellRun[1]!)) ?? { error: "gone" });
  const terminal = /^\/api\/terminals\/([^/]+)\/stop$/.exec(path);
  if (terminal) return ok(stopFakeTerminal(decodeURIComponent(terminal[1]!)));

  switch (`${method} ${path}`) {
    case "GET /api/board": return ok(describeDecoyBoard());
    case "POST /api/tasks": return ok({ id: createDecoyTask(text("title"), text("column"), text("end") as ColumnEnd) });
    case "POST /api/shells": {
      const created = createFakeTerminal();
      startFakeShell(created, text("repo") === "." ? "" : text("repo"));
      return ok({ terminalId: created.id });
    }
    case "POST /api/columns": return ok(addDecoyColumn(text("label"), typeof body.at === "number" ? body.at : undefined));
    case "PUT /api/columns/order": return ok(reorderDecoyColumns(body.ids as string[]));
    case "GET /api/files/root": return ok({ repoPath: DECOY_REPO_PATH });
    case "GET /api/files/list": return ok({ files: listDecoyFiles(), ignored: [] });
    case "GET /api/files/read": return ok(readDecoyFile(query.get("path") ?? ""));
    case "PUT /api/files/write": return { status: 400, body: { error: "the demo's files are read-only" } };
    case "GET /api/repo/files": return ok({ files: findDecoyFiles(query.get("q") ?? "") });
    case "GET /api/repo/contents": return ok({ matches: searchDecoyContents(query.get("q") ?? "") });
    case "GET /api/review": return ok(readDecoyReview(query.get("task")));
    case "POST /api/review/comments": return ok(addDecoyComment(body as unknown as CommentDraft));
    case "POST /api/review/send": return sendReviewComments(body);
    case "GET /api/submodules": return ok([{ name: "lunar-weather", path: ".", changedFiles: 2, unpushedCommits: 0 }]);
    case "GET /api/palette/history": return ok({ entries: paletteHistory, shell: true });
    case "POST /api/palette/history":
      paletteHistory = addRecordToHistory(paletteHistory, body as unknown as HistoryRecord);
      return ok();
    case "POST /api/palette/shell": return ok(runShellLine(text("line")));
    case "DELETE /api/palette/shell": return ok();
    case "POST /api/hooks/focus": return ok();
    default: return { status: 501, body: { error: `${path}: ${NOT_IN_DEMO}` } };
  }
}

function routeTaskRequest(method: string, taskId: string, rest: string, body: Record<string, unknown>, query: URLSearchParams): FakeAnswer {
  const task = findDecoyTask(taskId);
  const run = /^\/runs\/([^/]+)$/.exec(rest);
  if (run && method === "PATCH") return ok(renameDecoyRun(taskId, decodeURIComponent(run[1]!), String(body.name ?? "")));
  switch (`${method} ${rest}`) {
    case "PATCH ":
      if (typeof body.title === "string") task.title = body.title;
      if (Array.isArray(body.tags)) task.tags = body.tags.map(String);
      return ok();
    case "DELETE ": return ok(deleteDecoyTask(taskId));
    case "POST /move": return ok(moveDecoyTask(taskId, String(body.column), Number(body.index)));
    case "GET /notes": return ok({ notes: task.notes });
    case "PUT /notes":
      task.notes = String(body.notes ?? "");
      return ok();
    case "POST /runs":
      // The decoy repo has no .moontasks folder to stand in.
      if (body.opensIn === "task_folder") return { status: 501, body: { error: `a shell in the task folder: ${NOT_IN_DEMO}` } };
      return ok(startRunOnDecoyTask(taskId, body.agent as StartableAgent, typeof body.prompt === "string" ? body.prompt : undefined));
    case "POST /files": return ok(linkDecoyFile(taskId, String(body.path)));
    case "DELETE /files": return ok(unlinkDecoyFile(taskId, query.get("key") ?? ""));
    default: return { status: 501, body: { error: `this: ${NOT_IN_DEMO}` } };
  }
}

function readDecoyFile(path: string): unknown {
  const content = DECOY_FILES.get(path);
  if (content === undefined) throw new DemoError(`${path}: no such file in the demo repo`);
  return { path, absolutePath: `${DECOY_REPO_PATH}/${path}`, kind: "text", content, version: "demo" };
}

function findDecoyFiles(query: string): string[] {
  const letters = query.toLowerCase();
  return listDecoyFiles().filter((path) => {
    let at = 0;
    for (const char of path.toLowerCase()) if (char === letters[at]) at += 1;
    return at === letters.length;
  });
}

function searchDecoyContents(query: string): Array<{ path: string; line: number; text: string }> {
  if (!query) return [];
  return [...DECOY_FILES].flatMap(([path, content]) => content.split("\n")
    .map((text, index) => ({ path, line: index + 1, text }))
    .filter(({ text }) => text.toLowerCase().includes(query.toLowerCase())));
}

function sendReviewComments(body: Record<string, unknown>): FakeAnswer {
  const target = body.target as { terminalId?: string; agent?: string };
  sendDecoyComments((body.commentIds as string[]) ?? [], target.terminalId ? "the running agent" : String(target.agent));
  return ok({ terminalId: target.terminalId ?? "" });
}

let shellRunCount = 0;

function runShellLine(line: string): ShellRunView {
  shellRunCount += 1;
  const run: ShellRunView = { id: `shell-line-${shellRunCount}`, line, busy: false, lines: runPaletteShellLine(line) };
  shellRuns.set(run.id, run);
  return run;
}

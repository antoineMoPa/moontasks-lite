// The board an MCP server is on, and which of its tasks a tool was asked about. A port of
// moon's crates/moon_core/src/cli/mcp/board.rs.

import { realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { AgentDirectory } from "./mcp_agent_tools.js";
import { findTasksRoot, UserError } from "../store/board_file.js";
import { describeHandleOf, describeUnresolvedTag, listTaskFolderIds, resolveTag } from "../wire/wire_handles.js";

/** What a handle may be written with in front of it, as on the wire: `@fix-the-races`. */
export const HANDLE_MARK = "@";

export interface NamedTask {
  /** Its folder's name, which is what the store knows it by. */
  id: string;
  /** Its handle on this board, which is what is said back. */
  handle: string;
}

export class McpBoard {
  /**
   * `ownTaskId` is the task whose shell the server was started in, when that task is on this
   * board: the task a tool is about when it names none, and who a wire post is from.
   */
  constructor(
    readonly repoPath: string,
    readonly ownTaskId: string | null,
    readonly agents: AgentDirectory,
  ) {}

  listTaskFolders(): string[] {
    return listTaskFolderIds(this.repoPath);
  }

  /** The task a tool is about: the one it named by handle, or this shell's own. */
  resolveTaskNamed(named: string | undefined): NamedTask {
    const folders = this.listTaskFolders();
    const trimmed = named?.trim();
    let id: string;
    if (trimmed) {
      const typed = trimmed.startsWith(HANDLE_MARK) ? trimmed.slice(1) : trimmed;
      const resolved = resolveTag(typed, folders);
      if (resolved.kind === "unknown") {
        throw new UserError(`${describeUnresolvedTag(resolved)}, ${findTasksRoot(this.repoPath)}: tasks_list prints the handles there are`);
      }
      if (resolved.kind === "ambiguous") throw new UserError(describeUnresolvedTag(resolved));
      id = resolved.taskId;
    } else {
      if (!this.ownTaskId || !folders.includes(this.ownTaskId)) {
        throw new UserError(
          "which task? This server was not started from a task's shell, so `task` has to name one by its handle: tasks_list prints them",
        );
      }
      id = this.ownTaskId;
    }
    return { id, handle: describeHandleOf(id, folders) };
  }
}

/**
 * The task a shell was started for, read from moon's MOONTASKS_TASK_DIR (lite also sets
 * MOONTASKS_TASK), kept only when its folder is in this repo's `.moontasks/`: a server pointed
 * at another repo with `--repo` speaks for no task of it.
 */
export function findOwnTaskId(repoPath: string, env: NodeJS.ProcessEnv): string | null {
  const tasksRoot = resolveRealPath(findTasksRoot(repoPath));
  const taskDir = env.MOONTASKS_TASK_DIR;
  if (taskDir) {
    const resolved = resolveRealPath(taskDir);
    if (dirname(resolved) === tasksRoot) return resolved.slice(tasksRoot.length + 1);
    return null;
  }
  const taskId = env.MOONTASKS_TASK;
  const shellRepo = env.MOONTASKS_REPO;
  if (taskId && shellRepo && resolveRealPath(shellRepo) === resolveRealPath(repoPath)) return taskId;
  return null;
}

function resolveRealPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

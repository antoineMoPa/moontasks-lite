// Which agents a wire line reaches, as moon_core wire/direct.rs and wire/to_working_agents.rs
// decide it: an agent is running while the process written as its shell's owner is alive, and
// working while it runs on a card outside the done column.

import type { TaskMetadata } from "../board_types.js";
import { readTaskMetadata } from "../store/task_metadata.js";
import { postBroadcastLine } from "./wire_broadcasts.js";
import { describeHandleOf, listTaskFolderIds } from "./wire_handles.js";
import { isProcessAlive } from "./instance_socket.js";
import { checkOneLine, PERSON_HANDLE, WireError } from "./wire_lines.js";

/** The column whose cards' agents are left untold, by its id on a board from the defaults. */
export const LEAVES_AGENTS_UNTOLD_IN = "done";

/** What a broadcast starts with in an agent's shell, so the agent knows it is not a message for it alone. */
export const USER_BROADCAST_PREFIX = "[user broadcast to all agents]: ";

export interface RunningAgent {
  terminalId: string;
  /** The process holding the shell: a moon window, a `moon serve` or a lite server. */
  heldBy: number;
}

export interface WorkingAgent extends RunningAgent {
  handle: string;
}

export interface ToldResult {
  told: string[];
  untold: string[];
}

/** Whether a shell is still held: its owner is alive. A lite server also knows its own shells. */
export type IsShellHeld = (owner: number, terminalId: string) => boolean;

const isOwnerAlive: IsShellHeld = (owner) => isProcessAlive(owner);

/** moon's `running_agents`: agent runs with a shell written down whose owner is still there. */
export function listRunningAgents(metadata: TaskMetadata, isHeld: IsShellHeld = isOwnerAlive): RunningAgent[] {
  const running: RunningAgent[] = [];
  for (const resource of metadata.resources ?? []) {
    if (resource.kind !== "agent") continue;
    const owner = resource.terminal_owner;
    if (typeof owner !== "number" || typeof resource.terminal_id !== "string" || !resource.terminal_id) continue;
    if (!isHeld(owner, resource.terminal_id)) continue;
    running.push({ terminalId: resource.terminal_id, heldBy: owner });
  }
  return running;
}

/** Every agent of the board that is working, in the order the board reads its tasks. */
export function listWorkingAgents(repoPath: string, isHeld?: IsShellHeld): WorkingAgent[] {
  const folders = listTaskFolderIds(repoPath);
  const working: WorkingAgent[] = [];
  for (const folder of folders) {
    const metadata = readTaskMetadata(repoPath, folder);
    if (!metadata || metadata.status === LEAVES_AGENTS_UNTOLD_IN) continue;
    for (const agent of listRunningAgents(metadata, isHeld)) {
      working.push({ ...agent, handle: describeHandleOf(folder, folders) });
    }
  }
  return working;
}

/**
 * The person's line from the Wire tab: kept signed @you, then typed into every working
 * agent after USER_BROADCAST_PREFIX. One that fails is named and the rest are still told. Nobody working: refused, not kept.
 */
export async function tellWorkingAgents(
  repoPath: string,
  message: string,
  tell: (agent: WorkingAgent, line: string) => Promise<void>,
  isHeld?: IsShellHeld,
): Promise<ToldResult> {
  const line = checkOneLine(message).trim();
  const working = listWorkingAgents(repoPath, isHeld);
  if (!working.length) throw new WireError("no agent is working on a card outside the done column, so nobody was told");
  postBroadcastLine(repoPath, PERSON_HANDLE, line);
  const result: ToldResult = { told: [], untold: [] };
  for (const agent of working) {
    try {
      await tell(agent, `${USER_BROADCAST_PREFIX}${line}`);
      result.told.push(agent.handle);
    } catch (error) {
      result.untold.push(`@${agent.handle}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return result;
}

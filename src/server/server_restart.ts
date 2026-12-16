// classic moon's Restart (menu.rs restart_window): a server keeps the code it started with, so an
// update is picked up only by starting again. The new server starts first, on its own session so
// it outlives this one, and only once it answers does the old one quit, with its windows and shells.
// `moontasks-lite restart` and `stop` do the same from a shell, for a server too old to have Restart.

import { realpathSync } from "node:fs";
import { startDetachedServer, waitForStartedServerUrl } from "../project/project_switch.js";
import { UserError } from "../store/board_file.js";
import { findLiteServersOfRepo } from "../wire/instance_socket.js";

/** Start a fresh server on `repoPath`: in its own window, or serving only (the page goes to its URL). */
export async function startReplacementServer(repoPath: string, inWindow: boolean): Promise<string> {
  return waitForStartedServerUrl(repoPath, startDetachedServer(repoPath, inWindow ? [] : ["--no-open"]));
}

/** The live lite servers of `repoPath`, by the name given or its real path; never `exceptPid`. */
export function findServersOfRepo(repoPath: string, exceptPid: number | null = null): number[] {
  const names = new Set([repoPath]);
  try {
    names.add(realpathSync(repoPath));
  } catch {
    // Only the name given.
  }
  const pids = new Set<number>();
  for (const name of names) for (const pid of findLiteServersOfRepo(name)) if (pid !== exceptPid) pids.add(pid);
  return [...pids];
}

/**
 * The one server `restart` replaces: the one whose shell this is (MOON_INSTANCE), else the only
 * one on the repo. Other servers of the repo keep running; several and no shell of one: refused.
 */
export function pickServerToRestart(repoPath: string, servers: number[], shellServer: number): number[] {
  if (servers.includes(shellServer)) return [shellServer];
  if (servers.length <= 1) return servers;
  throw new UserError(`${servers.length} board servers run on ${repoPath} (pid ${servers.join(", ")}): run \`moontasks-lite restart\` in a shell of the one to restart, or use Window › Restart in its window`);
}

/** SIGTERM each: a server quits as on ctrl+c, closing its windows and shells. */
export function stopServers(pids: number[]): number[] {
  return pids.filter((pid) => {
    try {
      process.kill(pid, "SIGTERM");
      return true;
    } catch {
      return false;
    }
  });
}

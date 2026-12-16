// The agent tools - agents_list, agent_start, agent_view, agent_tell - as moon's MCP does them:
// the command line's own functions, called here (src/wire/wire_cli.ts runAgentCommand, moon's
// cli/agent.rs). An agent is reached through the process holding its shell, over its instance
// socket, so agents of a lite server and of a moon window are both reached.

import type { ShownWanted } from "../wire/instance_socket.js";
import { runAgentCommand } from "../wire/wire_cli.js";

/** What agent_start offers: moon's agents, as `moontasks-lite agent start` takes them. A lite
 * server starts claude and codex; a moon window open on the repo starts every one. */
export const STARTABLE_AGENT_NAMES = ["claude", "codex", "opencode", "pi", "minerve"] as const;

export interface AgentDirectory {
  listRunningAgents(): Promise<string>;
  /** Start it working: `prompt`, or the card's title and notes, is its first message, sent. */
  startAgentOnTask(taskId: string, agent: string, prompt?: string): Promise<string>;
  viewAgentOfTask(taskId: string, lines: number | null): Promise<string>;
  tellAgentOfTask(taskId: string, line: string): Promise<string>;
}

/** The board's agents, through `moontasks-lite agent`'s functions. A task goes by its folder. */
export class CliAgentDirectory implements AgentDirectory {
  constructor(private readonly repoPath: string) {}

  listRunningAgents(): Promise<string> {
    return runAgentCommand({ kind: "list" }, this.repoPath);
  }

  startAgentOnTask(taskId: string, agent: string, prompt?: string): Promise<string> {
    return runAgentCommand({ kind: "start", task: taskId, agent, ...(prompt ? { prompt } : {}) }, this.repoPath);
  }

  viewAgentOfTask(taskId: string, lines: number | null): Promise<string> {
    const wanted: ShownWanted = lines === null ? "screen" : { last_rows: lines };
    return runAgentCommand({ kind: "view", task: taskId, wanted }, this.repoPath);
  }

  tellAgentOfTask(taskId: string, line: string): Promise<string> {
    return runAgentCommand({ kind: "tell", task: taskId, line }, this.repoPath);
  }
}

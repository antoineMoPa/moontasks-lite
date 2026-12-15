// The board's MCP server as an agent's command line names it, the way moon's task_processes.rs
// does: a `--mcp-config` JSON for claude, a `-c mcp_servers.moon=...` override for codex. The
// command is this lite's own: node and its cli.js, by absolute path.

import { fileURLToPath } from "node:url";

/** The name the server goes by in the agent's config: moon's, so tools read `mcp__moon__...`. */
export const MCP_SERVER_NAME = "moon";

export interface LiteMcpServer {
  command: string;
  args: string[];
}

/** `node <dist>/server/cli.js mcp`, from this very build. */
export function describeLiteMcpServer(): LiteMcpServer {
  return { command: process.execPath, args: [fileURLToPath(new URL("../server/cli.js", import.meta.url)), "mcp"] };
}

/** What claude takes after `--mcp-config`: a `.mcp.json`. */
export function describeClaudeMcpConfig(server: LiteMcpServer): string {
  return JSON.stringify({ mcpServers: { [MCP_SERVER_NAME]: { command: server.command, args: server.args } } });
}

/** What codex takes after `-c`: one TOML table, whose quoted strings are written as JSON's. */
export function describeCodexMcpOverride(server: LiteMcpServer): string {
  const args = server.args.map((arg) => JSON.stringify(arg)).join(",");
  return `mcp_servers.${MCP_SERVER_NAME}={command=${JSON.stringify(server.command)},args=[${args}]}`;
}

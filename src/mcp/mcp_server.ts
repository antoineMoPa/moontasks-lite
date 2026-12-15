// `moontasks-lite mcp`: the board of a repo, served to an agent over the Model Context Protocol
// on stdin and stdout, a JSON-RPC message per line - moon's `moon mcp` (crates/moon_core/src/
// cli/mcp.rs). Nothing here may print to stdout but the answers.

import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import { CliAgentDirectory } from "./mcp_agent_tools.js";
import { findOwnTaskId, McpBoard } from "./mcp_board.js";
import { answerMcpMessage } from "./mcp_protocol.js";

const PROGRAM = "moontasks-lite";

export const MCP_HELP = `${PROGRAM} mcp

Serves this repo's task board to an agent: an MCP server on stdin and stdout.

Usage:
  ${PROGRAM} mcp                   the board of the repo it is run in
  ${PROGRAM} mcp --repo <path>     the board of that repo

Connect:
  claude mcp add moon -- ${PROGRAM} mcp
  codex mcp add moon -- ${PROGRAM} mcp

Any other client, in its MCP config:
  { "mcpServers": { "moon": { "command": "${PROGRAM}", "args": ["mcp", "--repo", "/path/to/repo"] } } }
`;

/** The board of `repoPath`, with the task this process was started for read from its env. */
export function openMcpBoard(repoPath: string, env: NodeJS.ProcessEnv = process.env): McpBoard {
  return new McpBoard(repoPath, findOwnTaskId(repoPath, env), new CliAgentDirectory(repoPath));
}

/** Answer every message a client writes, a line each, in order, until it closes its end. */
export async function serveMcpMessages(board: McpBoard, input: Readable, output: Writable): Promise<void> {
  const lines = createInterface({ input, crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.trim()) continue;
    const answer = await answerMcpMessage(board, line);
    if (answer !== null) output.write(`${answer}\n`);
  }
}

/** `moontasks-lite mcp [--repo <path>]`, its repo already found by the cli. */
export async function runMcpCommand(repoPath: string, asksForHelp: boolean): Promise<void> {
  if (asksForHelp) {
    process.stdout.write(MCP_HELP);
    return;
  }
  await serveMcpMessages(openMcpBoard(repoPath), process.stdin, process.stdout);
}

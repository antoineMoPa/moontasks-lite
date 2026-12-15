// wire_post, as moon's MCP posts: the command line's own post (src/wire/wire_cli.ts, moon's
// cli/wire.rs post_line), from the task whose shell the server was started in.

import { findTaskDir } from "../store/task_metadata.js";
import { parseWirePost, postWireCommand } from "../wire/wire_cli.js";
import type { McpBoard } from "./mcp_board.js";

/** Post one line, broadcast or tagged `@handle` at its start; it is from this server's task. */
export async function postWireLineFromTask(board: McpBoard, line: string): Promise<string> {
  const command = parseWirePost([line]);
  if (command.kind !== "post") throw new Error("a post is parsed as a post");
  const taskDir = board.ownTaskId ? findTaskDir(board.repoPath, board.ownTaskId) : undefined;
  return postWireCommand(command.tags, command.message, taskDir);
}

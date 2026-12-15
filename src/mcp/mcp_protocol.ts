// The Model Context Protocol, as much of it as a server of tools speaks: JSON-RPC 2.0, a message
// per line. A port of moon's crates/moon_core/src/cli/mcp/protocol.rs. A message with an `id`
// is a request and gets one answer; one without is a notification and gets none.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { McpBoard } from "./mcp_board.js";
import { describeSkillAt, listSkillResources, listSkills, listSkillUris, readSkillResourceAt, SKILLS_EXTENSION } from "./mcp_skills.js";
import { callTool, findToolNamed, TOOL_DEFINITIONS } from "./mcp_tools.js";

/** The versions of the protocol this server speaks, newest first. */
export const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;

const INSTRUCTIONS =
  "The task board of this repo: its columns and cards, each card's notes and tags, the wire its agents tell each other things on, and the agents running on its tasks. A task is named by its handle, as tasks_list prints it. A server started from a task's own shell takes that task when none is named.";

type JsonValue = unknown;

class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

/** The line to write back for a line the client wrote, or null for a notification. */
export async function answerMcpMessage(board: McpBoard, line: string): Promise<string | null> {
  let message: { id?: JsonValue; method?: unknown; params?: JsonValue };
  try {
    const parsed = JSON.parse(line) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("not an object");
    message = parsed as typeof message;
  } catch (error) {
    return describeErrorAnswer(null, PARSE_ERROR, `not a JSON-RPC message: ${error instanceof Error ? error.message : String(error)}`);
  }
  // A client's answer to something of ours has no method, and nothing is ever asked of a client.
  if (typeof message.method !== "string") return null;
  // A notification: `notifications/initialized`, a cancellation. Nothing to say back.
  if (message.id === undefined || message.id === null) return null;
  const id = message.id;
  try {
    const result = await answerMethod(board, message.method, message.params);
    return JSON.stringify({ jsonrpc: "2.0", id, result });
  } catch (error) {
    if (error instanceof RpcError) return describeErrorAnswer(id, error.code, error.message);
    return describeErrorAnswer(id, INVALID_PARAMS, error instanceof Error ? error.message : String(error));
  }
}

async function answerMethod(board: McpBoard, method: string, params: JsonValue): Promise<JsonValue> {
  switch (method) {
    case "initialize":
      return describeServer(params);
    case "ping":
      return {};
    case "tools/list":
      return { tools: TOOL_DEFINITIONS };
    case "tools/call":
      return callToolAsked(board, params);
    case "skills/list":
      return listSkills();
    case "skills/get":
      return describeSkillAt(params);
    case "resources/list":
      return listSkillResources();
    case "resources/templates/list":
      return { resourceTemplates: [] };
    case "resources/read":
      return readSkillResourceAt(params);
    default:
      throw new RpcError(METHOD_NOT_FOUND, `${method} is not a method of this server`);
  }
}

function describeErrorAnswer(id: JsonValue, code: number, said: string): string {
  return JSON.stringify({ jsonrpc: "2.0", id, error: { code, message: said } });
}

/** The answer to `initialize`: the version spoken from here on, and that there are tools. */
function describeServer(params: JsonValue): JsonValue {
  const askedFor = typeof params === "object" && params !== null ? (params as { protocolVersion?: unknown }).protocolVersion : undefined;
  const version = PROTOCOL_VERSIONS.find((candidate) => candidate === askedFor) ?? PROTOCOL_VERSIONS[0];
  return {
    protocolVersion: version,
    capabilities: { tools: {}, resources: {}, extensions: { [SKILLS_EXTENSION]: {} } },
    serverInfo: { name: "moontasks-lite", version: readPackageVersion() },
    instructions: `${INSTRUCTIONS} How to use the tools well is a skill of this server: ${listSkillUris().join(", ")}.`,
  };
}

/**
 * Run a tool and wrap what it said. A tool that refuses is an answer the agent reads and acts
 * on (`isError`), not a failure of the protocol; only a call naming no tool is that.
 */
async function callToolAsked(board: McpBoard, params: JsonValue): Promise<JsonValue> {
  const call = typeof params === "object" && params !== null ? (params as { name?: unknown; arguments?: unknown }) : null;
  if (!call || typeof call.name !== "string") throw new RpcError(INVALID_REQUEST, "not a tool call: missing field `name`");
  const tool = findToolNamed(call.name);
  if (!tool) throw new RpcError(INVALID_PARAMS, `${call.name} is not a tool of this server`);
  let text: string;
  let refused = false;
  try {
    text = await callTool(board, tool, call.arguments ?? {});
  } catch (error) {
    text = error instanceof Error ? error.message : String(error);
    refused = true;
  }
  return { content: [{ type: "text", text }], isError: refused };
}

let packageVersion: string | null = null;

function readPackageVersion(): string {
  if (packageVersion !== null) return packageVersion;
  try {
    const path = fileURLToPath(new URL("../../package.json", import.meta.url));
    packageVersion = String((JSON.parse(readFileSync(path, "utf8")) as { version?: unknown }).version ?? "0.0.0");
  } catch {
    packageVersion = "0.0.0";
  }
  return packageVersion;
}

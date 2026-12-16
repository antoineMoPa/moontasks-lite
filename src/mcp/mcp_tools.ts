// The tools: what each is called, what it takes, and what it does. A port of moon's
// crates/moon_core/src/cli/mcp/tools.rs, same names, schemas and descriptions. The cards' tools
// are in mcp_card_tools.ts; the wire's and the agents' call the wire module and the server.

import { existsSync } from "node:fs";
import { UserError } from "../store/board_file.js";
import { describeWireFilePath, readWireText } from "../wire/wire_broadcasts.js";
import { STARTABLE_AGENT_NAMES } from "./mcp_agent_tools.js";
import type { McpBoard } from "./mcp_board.js";
import { createTask, listTasks, readTask, updateTask, type CreatedTask, type ListedTasks, type UpdatedTask } from "./mcp_card_tools.js";
import { postWireLineFromTask } from "./mcp_wire_post.js";

export type ToolName =
  | "tasks_list"
  | "task_read"
  | "task_create"
  | "task_update"
  | "wire_read"
  | "wire_post"
  | "agents_list"
  | "agent_start"
  | "agent_view"
  | "agent_tell";

type JsonSchema = Record<string, unknown>;

export interface ToolDefinition {
  name: ToolName;
  description: string;
  inputSchema: JsonSchema;
}

/** How many of the wire's lines are read when nobody says. */
const WIRE_LINES_READ = 20;

const TASK_ARGUMENT =
  "The task's handle, as tasks_list prints it (`fix-the-races`, with or without its @). Left out, it is the task whose shell this server was started in.";

const TASK = { type: "string", description: TASK_ARGUMENT };
const STRING = { type: "string" };
const describeTagsProperty = (says: string) => ({ type: "array", items: { type: "string" }, description: says });

function describeObject(properties: Record<string, unknown>, required: string[]): JsonSchema {
  return { type: "object", properties, required, additionalProperties: false };
}

/** Every tool, in moon's order, as `tools/list` answers. */
export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: "tasks_list",
    description:
      "List the board: every column with its cards, each by handle, title and tags. The finished column is only counted unless it is asked for or the list is filtered.",
    inputSchema: describeObject({
      column: { type: "string", description: "Only this column, by the name the board shows it under: `IN PROGRESS`." },
      tag: { type: "string", description: "Only cards marked with this tag." },
      matching: { type: "string", description: "Only cards whose title has this text in it, whatever its case." },
      limit: { type: "integer", minimum: 1, description: "How many cards of each column to list, from its top. 50 when left out." },
    }, []),
  },
  {
    name: "task_read",
    description: "Read one task: title, column, tags, tracker link, folder, running agents, files, review request and notes.",
    inputSchema: describeObject({ task: TASK }, []),
  },
  {
    name: "task_create",
    description:
      "Make a card, at the top of the first column unless a column is named. Returns its handle and folder. With `start`, an agent starts working on it at once, its title and notes sent as its first message.",
    inputSchema: describeObject({
      title: STRING,
      column: { type: "string", description: "The column it is made in, by the name the board shows. The first column when left out." },
      tags: describeTagsProperty("What the card is marked with."),
      notes: { type: "string", description: "Its notes, as markdown." },
      appears_on: { type: "string", description: "A day, `2026-11-02`: the board leaves the card out until then." },
      start: { type: "string", enum: [...STARTABLE_AGENT_NAMES], description: "An agent to start working on it now. Left out, the card waits for somebody to start it." },
    }, ["title"]),
  },
  {
    name: "task_update",
    description:
      "Change a task: rename it, move it to a column, set, add or remove tags, write or append notes, link its tracker issue. Any of them in one call.",
    inputSchema: describeObject({
      task: TASK,
      title: { type: "string", description: "A new title. The handle and the folder stay as they are." },
      column: { type: "string", description: "The column to move it to, by the name tasks_list shows it under." },
      tags: describeTagsProperty("Every tag of the card, replacing the ones it has. An empty list takes them all off."),
      add_tags: describeTagsProperty("Tags to add to the ones it has."),
      remove_tags: describeTagsProperty("Tags to take off."),
      notes: { type: "string", description: "The whole of its notes, replacing what is written." },
      append_notes: { type: "string", description: "Text to write under the notes it has." },
      tracker_url: { type: "string", description: "The web address of its issue in Linear, Jira, GitHub or GitLab. Empty takes the link off." },
    }, []),
  },
  {
    name: "wire_read",
    description: "Read the last lines the board's agents posted to each other.",
    inputSchema: describeObject({ lines: { type: "integer", minimum: 1, description: "How many lines from the end. 20 when left out." } }, []),
  },
  {
    name: "wire_post",
    description:
      "Post one line to every agent of the board, or type it into the shells of the tasks tagged at its start (`@fix-the-races are you in src/cli?`). Only from a server started in a task's shell, which is who the line is from.",
    inputSchema: describeObject({
      line: { type: "string", description: "One line. Start it with @handle to reach one task's agents instead of the whole board." },
    }, ["line"]),
  },
  {
    name: "agents_list",
    description: "List the agents running on the board, by their task's handle.",
    inputSchema: describeObject({}, []),
  },
  {
    name: "agent_start",
    description:
      "Start an agent on a task, in the moon window or moontasks-lite server open on this repo. It is sent its first message, so it starts working: `prompt`, or the card's title and notes. Nothing is left to type or send.",
    inputSchema: describeObject({
      task: TASK,
      agent: { type: "string", enum: [...STARTABLE_AGENT_NAMES] },
      prompt: { type: "string", description: "Its first message, instead of the card's title and notes." },
    }, ["agent"]),
  },
  {
    name: "agent_view",
    description: "Read what a task's running agent is showing: its screen, or its last lines.",
    inputSchema: describeObject({
      task: TASK,
      lines: { type: "integer", minimum: 1, description: "This many lines from the end of everything it printed, rather than its screen." },
    }, []),
  },
  {
    name: "agent_tell",
    description: "Type one line into a task's running agent and send it.",
    inputSchema: describeObject({ task: TASK, line: { type: "string", description: "One line, typed and sent as it is." } }, ["line"]),
  },
];

export function findToolNamed(name: string): ToolDefinition | undefined {
  return TOOL_DEFINITIONS.find((tool) => tool.name === name);
}

/** Run a tool, and what it says back. A refusal throws a UserError the agent reads. */
export async function callTool(board: McpBoard, tool: ToolDefinition, args: unknown): Promise<string> {
  const given = readArguments(tool, args);
  const task = given.task as string | undefined;
  switch (tool.name) {
    case "tasks_list":
      return listTasks(board, given as ListedTasks);
    case "task_read":
      return readTask(board, task);
    case "task_create": {
      const created = given as unknown as CreatedTask & { start?: string };
      const agent = created.start === undefined ? null : requireAgentNamed(created.start);
      const made = createTask(board, created);
      if (!agent) return made.said;
      return made.said + (await board.agents.startAgentOnTask(made.taskId, agent));
    }
    case "task_update":
      return updateTask(board, given as UpdatedTask);
    case "wire_read":
      return readLastWireLines(board, (given.lines as number | undefined) ?? WIRE_LINES_READ);
    case "wire_post":
      return postWireLineFromTask(board, given.line as string);
    case "agents_list":
      return board.agents.listRunningAgents();
    case "agent_start": {
      const agent = requireAgentNamed(given.agent as string);
      return board.agents.startAgentOnTask(board.resolveTaskNamed(task).id, agent, (given.prompt as string | undefined)?.trim() || undefined);
    }
    case "agent_view":
      return board.agents.viewAgentOfTask(board.resolveTaskNamed(task).id, (given.lines as number | undefined) ?? null);
    case "agent_tell":
      return board.agents.tellAgentOfTask(board.resolveTaskNamed(task).id, given.line as string);
  }
}

/**
 * What a tool was called with, checked against its schema as moon's serde does (unknown
 * fields refused), or what is wrong with it, said so the agent can call again.
 */
function readArguments(tool: ToolDefinition, args: unknown): Record<string, unknown> {
  const refuse = (why: string): never => {
    throw new UserError(`${tool.name} was not called with what it takes: ${why}`);
  };
  const given = args ?? {};
  if (typeof given !== "object" || Array.isArray(given)) return refuse("its arguments are not an object");
  const schema = tool.inputSchema as { properties: Record<string, { type: string; minimum?: number; enum?: string[] }>; required: string[] };
  const record = given as Record<string, unknown>;
  for (const [key, value] of Object.entries(record)) {
    const property = schema.properties[key];
    if (!property) refuse(`unknown field \`${key}\`, expected one of ${Object.keys(schema.properties).map((name) => `\`${name}\``).join(", ") || "none"}`);
    else if (value === null) delete record[key];
    else if (!isOfSchemaType(value, property.type)) refuse(`\`${key}\` is not ${describeSchemaType(property.type)}`);
    else if (property.minimum !== undefined && (value as number) < property.minimum) refuse(`\`${key}\` is less than ${property.minimum}`);
  }
  for (const key of schema.required) if (record[key] === undefined) refuse(`missing field \`${key}\``);
  return record;
}

/** moon's agent_named. */
function requireAgentNamed(name: string): string {
  if ((STARTABLE_AGENT_NAMES as readonly string[]).includes(name)) return name;
  throw new UserError(`${name} is no agent moontasks-lite starts: it starts ${STARTABLE_AGENT_NAMES.join(", ")}`);
}

function isOfSchemaType(value: unknown, type: string): boolean {
  if (type === "string") return typeof value === "string";
  if (type === "integer") return typeof value === "number" && Number.isInteger(value);
  if (type === "array") return Array.isArray(value) && value.every((item) => typeof item === "string");
  return true;
}

function describeSchemaType(type: string): string {
  return type === "array" ? "a list of strings" : type === "integer" ? "a whole number" : `a ${type}`;
}

/** The end of the wire's file. A board nobody has posted on has no file yet, which is said. */
function readLastWireLines(board: McpBoard, wanted: number): string {
  const path = describeWireFilePath(board.repoPath);
  if (!existsSync(path)) return `nothing has been posted to ${path}\n`;
  const lines = readWireText(board.repoPath).split("\n").filter((line) => line.trim());
  return lines.slice(-Math.max(1, wanted)).map((line) => `${line}\n`).join("");
}

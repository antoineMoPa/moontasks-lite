import assert from "node:assert/strict";
import { test } from "node:test";
import type { TaskResource } from "../board_types.js";
import { readTaskMetadata, writeTaskMetadata } from "../store/task_metadata.js";
import { createTaskFolder } from "../store/task_folders.js";
import { createEmptyBoard } from "../wire/wire_fixtures_tests.js";
import { AgentRuns } from "./agent_runs.js";
import type { PtyRegistry } from "./pty_sessions.js";

/** Terminals that all go on running. */
const goingPtys = { isSessionRunning: () => true, findSession: () => undefined } as unknown as PtyRegistry;

function makeAgentResource(name: string, startedAtUnix: number): TaskResource {
  return { id: name, kind: "agent", agent: "claude", terminal_id: `shell of ${name}`, name, started_at_unix: startedAtUnix };
}

test("a card lists its runs in the order they were started, and a review offers the newest agent first", () => {
  const repo = createEmptyBoard();
  const taskId = createTaskFolder(repo, "three agents", "todo", "bottom");
  const metadata = readTaskMetadata(repo, taskId)!;
  // Two started in the same second keep the order they were added in.
  metadata.resources = [makeAgentResource("claude - 2", 200), makeAgentResource("claude - 3", 200), makeAgentResource("claude - 1", 100)];
  writeTaskMetadata(repo, taskId, metadata);
  const runs = new AgentRuns(repo, goingPtys);

  assert.deepEqual(runs.describeTaskRuns(metadata.resources).map((run) => run.name), ["claude - 1", "claude - 2", "claude - 3"]);
  assert.deepEqual(runs.listRunningAgents(taskId).map((agent) => agent.name), ["claude - 3", "claude - 2", "claude - 1"]);
});

// Who a wire line reaches (broadcast targeting, direct messages), the commands' parsing, the
// socket's protocol as moon speaks it, and when a told line is held back.

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { PtySession } from "../agents/pty_sessions.js";
import { askToTell, listenOnOwnSocket, type InstanceAsk } from "./instance_socket.js";
import { doesHoldBackWhatItIsTold, isWaitingToBeTypedAt } from "./told_lines.js";
import { listWorkingAgents, tellWorkingAgents } from "./wire_agents.js";
import { describeWireFilePath } from "./wire_broadcasts.js";
import { parseAgentCommand, parseWirePost, postWireCommand } from "./wire_cli.js";
import { addCardWithAnAgent, createEmptyBoard } from "./wire_fixtures_tests.js";

/** A pid nothing runs under: higher than any pid a system hands out. */
const PID_OF_NOTHING = 4_194_303;
const readKept = (repo: string) => (existsSync(describeWireFilePath(repo)) ? readFileSync(describeWireFilePath(repo), "utf8") : "");

test("only running agents of cards that are not done are working", () => {
  const repo = createEmptyBoard();
  addCardWithAnAgent(repo, "Fix the races", "in_progress", process.pid);
  addCardWithAnAgent(repo, "Bing bong", "done", process.pid);
  addCardWithAnAgent(repo, "Its moon is gone", "in_progress", PID_OF_NOTHING);
  addCardWithAnAgent(repo, "Waiting its turn", "todo", process.pid);
  addCardWithAnAgent(repo, "Only a shell", "in_progress", process.pid, "shell");
  assert.deepEqual(listWorkingAgents(repo).map((agent) => agent.handle).sort(), ["fix-the-races", "waiting-its-turn"]);
});

test("a line is typed to each working agent as a user broadcast and kept signed by the person", async () => {
  const repo = createEmptyBoard();
  addCardWithAnAgent(repo, "Fix the races", "in_progress", process.pid);
  addCardWithAnAgent(repo, "Bing bong", "done", process.pid);
  const typed: Array<[string, string]> = [];
  const told = await tellWorkingAgents(repo, "  pull main before you continue ", async (agent, line) => {
    typed.push([agent.terminalId, line]);
  });
  assert.deepEqual(told, { told: ["fix-the-races"], untold: [] });
  assert.deepEqual(typed, [["shell of Fix the races", "[user broadcast to all agents]: pull main before you continue"]]);
  assert.match(readKept(repo), / @you: pull main before you continue\n$/);
});

test("an agent that could not be told is named and the others are still told", async () => {
  const repo = createEmptyBoard();
  addCardWithAnAgent(repo, "Fix the races", "in_progress", process.pid);
  addCardWithAnAgent(repo, "Speed up diffs", "in_progress", process.pid);
  const told = await tellWorkingAgents(repo, "stop", async (agent) => {
    if (agent.handle === "fix-the-races") throw new Error("its shell has gone");
  });
  assert.deepEqual(told, { told: ["speed-up-diffs"], untold: ["@fix-the-races: its shell has gone"] });
});

test("a line nobody is working to hear, and a line that is not one, are refused and not kept", async () => {
  const repo = createEmptyBoard();
  addCardWithAnAgent(repo, "Bing bong", "done", process.pid);
  const never = async () => assert.fail("nobody is to be told");
  await assert.rejects(tellWorkingAgents(repo, "anyone?", never), /no agent is working on a card outside the done column/);
  addCardWithAnAgent(repo, "Fix the races", "in_progress", process.pid);
  await assert.rejects(tellWorkingAgents(repo, "one\ntwo", never));
  await assert.rejects(tellWorkingAgents(repo, "   ", never));
  assert.equal(readKept(repo), "");
});

test("`wire post` reads its tags off the front of the line, quoted or not", () => {
  assert.deepEqual(parseWirePost(["rewriting", "src/cli"]), { kind: "post", tags: [], message: "rewriting src/cli" });
  assert.deepEqual(parseWirePost(["@fix-the-races @bing-bong are you in src/cli?"]), {
    kind: "post", tags: ["fix-the-races", "bing-bong"], message: "are you in src/cli?",
  });
  assert.deepEqual(parseWirePost(["ask", "@nobody"]), { kind: "post", tags: [], message: "ask @nobody" });
  assert.throws(() => parseWirePost([]), /needs the line to post/);
  assert.throws(() => parseWirePost(["@fix-the-races"]), /needs a message after the tags, e.g. `moontasks-lite wire post "@fix-the-races are you in src\/cli\?"`/);
  assert.throws(() => parseWirePost(["@ hello"]), /`@` alone tags nobody/);
});

test("`agent` parses moon's commands", () => {
  assert.deepEqual(parseAgentCommand(["list"], false), { kind: "list" });
  assert.deepEqual(parseAgentCommand(["start", "@fix-the-races", "claude"], false), { kind: "start", task: "fix-the-races", agent: "claude" });
  assert.deepEqual(parseAgentCommand(["start", "fix-the-races", "claude", "only", "the tests"], false), { kind: "start", task: "fix-the-races", agent: "claude", prompt: "only the tests" });
  assert.deepEqual(parseAgentCommand(["view", "fix-the-races", "--lines", "40"], false), { kind: "view", task: "fix-the-races", wanted: { last_rows: 40 } });
  assert.deepEqual(parseAgentCommand(["view", "fix-the-races", "--lines=8"], false), { kind: "view", task: "fix-the-races", wanted: { last_rows: 8 } });
  assert.deepEqual(parseAgentCommand(["view", "fix-the-races"], false), { kind: "view", task: "fix-the-races", wanted: "screen" });
  assert.deepEqual(parseAgentCommand(["tell", "fix-the-races", "start", "with", "tests"], false), { kind: "tell", task: "fix-the-races", line: "start with tests" });
  assert.throws(() => parseAgentCommand(["view", "x", "--lines", "0"], false), /is not a count/);
  assert.throws(() => parseAgentCommand(["start", "x", "gpt"], false), /gpt is no agent moontasks-lite starts/);
  assert.deepEqual(parseAgentCommand([], false), { kind: "help" });
});

test("a direct message is asked of the process holding the shell, in moon's words and JSON", async () => {
  process.env.MOONTASKS_LITE_INSTANCES_DIR = mkdtempSync(join(tmpdir(), "lite-i-"));
  const repo = createEmptyBoard();
  const sender = addCardWithAnAgent(repo, "Bing bong", "in_progress", PID_OF_NOTHING);
  addCardWithAnAgent(repo, "Fix the races", "in_progress", process.pid);
  const asks: InstanceAsk[] = [];
  const listener = listenOnOwnSocket(repo, async (ask) => {
    asks.push(ask);
    return { answer: "wired" };
  });
  try {
    const taskDir = join(repo, ".moontasks", sender);
    assert.equal(await postWireCommand(["fix-the-races"], "are you in src/cli?", taskDir), "sent to @fix-the-races\n");
    assert.deepEqual(asks, [{ ask: "wire", terminal_id: "shell of Fix the races", sender: "bing-bong", recipient: "fix-the-races", message: "are you in src/cli?" }]);
    await assert.rejects(postWireCommand(["nobody"], "hi", taskDir), /@nobody is no task of this board. Its tasks with an agent running: @fix-the-races/);
    await assert.rejects(postWireCommand(["fix-the-races"], "hi", undefined), /is run from a task's shell, and this is not one: MOONTASKS_TASK_DIR is not set/);
    assert.match(await postWireCommand([], "rewriting src/cli", taskDir), /^posted as @bing-bong to .*messageboard\.txt\n$/);
  } finally {
    listener.close();
  }
});

test("a refusal on the socket is what the asker is told", async () => {
  process.env.MOONTASKS_LITE_INSTANCES_DIR = mkdtempSync(join(tmpdir(), "lite-i-"));
  const listener = listenOnOwnSocket("/nowhere", async () => ({ answer: "refused", reason: "unknown terminal t-1" }));
  try {
    await assert.rejects(askToTell(process.pid, "t-1", "hi"), new RegExp(`the moon \\(process ${process.pid}\\) refused: unknown terminal t-1`));
    await assert.rejects(askToTell(PID_OF_NOTHING, "t-1", "hi"), /did not answer/);
  } finally {
    listener.close();
  }
});

/** The parts of a shell the hold-back reads. */
function describeFakeSession(fields: Partial<Record<"agentKind" | "lastNotification", string | null> & Record<"startedAtMs" | "lastOutputAtMs" | "lastTypedIntoAtMs", number | null>>): PtySession {
  return { agentKind: "claude", lastNotification: null, startedAtMs: 0, lastOutputAtMs: 0, lastTypedIntoAtMs: null, ...fields } as unknown as PtySession;
}

test("a told line waits while the agent comes up, asks a person, or was typed into a moment ago", () => {
  const now = 100_000;
  assert.ok(!doesHoldBackWhatItIsTold(describeFakeSession({}), now));
  assert.ok(doesHoldBackWhatItIsTold(describeFakeSession({ startedAtMs: null }), now), "not started");
  assert.ok(doesHoldBackWhatItIsTold(describeFakeSession({ startedAtMs: now - 1000, lastOutputAtMs: null }), now), "nothing drawn yet");
  assert.ok(doesHoldBackWhatItIsTold(describeFakeSession({ startedAtMs: now - 1000, lastOutputAtMs: now - 100 }), now), "still drawing");
  assert.ok(!doesHoldBackWhatItIsTold(describeFakeSession({ startedAtMs: now - 1000, lastOutputAtMs: now - 300 }), now), "drawn and quiet");
  assert.ok(doesHoldBackWhatItIsTold(describeFakeSession({ lastNotification: "Claude needs your permission to use Bash" }), now));
  assert.ok(!doesHoldBackWhatItIsTold(describeFakeSession({ lastNotification: "Claude Code: Claude is waiting for your input" }), now));
  assert.ok(doesHoldBackWhatItIsTold(describeFakeSession({ lastTypedIntoAtMs: now - 4000 }), now));
  assert.ok(!doesHoldBackWhatItIsTold(describeFakeSession({ lastTypedIntoAtMs: now - 6000 }), now));
  assert.ok(!doesHoldBackWhatItIsTold(describeFakeSession({ agentKind: null, startedAtMs: null }), now), "a plain shell is never coming up");
});

test("one agent's words in another agent's notification are a question", () => {
  assert.ok(isWaitingToBeTypedAt("opencode", "opencode: Session done"));
  assert.ok(!isWaitingToBeTypedAt("codex", "Approval requested: echo Session done"));
  assert.ok(!isWaitingToBeTypedAt("codex", "Claude is waiting for your input"));
});

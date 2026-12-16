import { strict as assert } from "node:assert";
import { test } from "node:test";
import { findAgentPidsOfSession } from "./run_takeover.js";

test("findAgentPidsOfSession finds the claude started or resumed with that session", () => {
  const list = [
    "  101 claude --session-id aaa --mcp-config {}",
    "  102 claude --resume aaa --append-system-prompt x",
    "  103 claude --session-id bbb",
    "  104 /bin/zsh -l",
    "",
  ].join("\n");
  assert.deepEqual(findAgentPidsOfSession("aaa", list), [101, 102]);
  assert.deepEqual(findAgentPidsOfSession("ccc", list), []);
});

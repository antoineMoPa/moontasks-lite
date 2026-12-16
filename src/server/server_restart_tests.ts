import assert from "node:assert/strict";
import { test } from "node:test";
import { pickServerToRestart } from "./server_restart.js";

test("restart picks the server whose shell runs it, not the repo's other servers", () => {
  assert.deepEqual(pickServerToRestart("/repo", [11, 22, 33], 22), [22]);
});

test("restart outside any server's shell picks the repo's only server", () => {
  assert.deepEqual(pickServerToRestart("/repo", [11], Number.NaN), [11]);
  assert.deepEqual(pickServerToRestart("/repo", [], Number.NaN), []);
});

test("restart outside any server's shell refuses to guess among several", () => {
  assert.throws(() => pickServerToRestart("/repo", [11, 22], 99), /2 board servers run on \/repo \(pid 11, 22\)/);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { describeNeutralinoCall, describeNeutralinoSocketUrl, readNeutralinoAuth } from "./desktop_close.js";

test("the bootstrap's port and token are checked before the server connects", () => {
  assert.deepEqual(readNeutralinoAuth({ port: 59477, token: "abc.def" }), { port: 59477, token: "abc.def" });
  for (const body of [{}, { port: "1", token: "a.b" }, { port: 0, token: "a.b" }, { port: 70000, token: "a.b" }, { port: 5, token: "nodot" }, { port: 5, token: "a b.c" }]) {
    assert.equal(readNeutralinoAuth(body), null);
  }
});

test("the socket URL carries the token's second part, each call the whole token", () => {
  assert.equal(describeNeutralinoSocketUrl({ port: 59477, token: "abc.d+f" }), "ws://127.0.0.1:59477?connectToken=d%2Bf");
  const call = JSON.parse(describeNeutralinoCall({ port: 1, token: "abc.def" }, "app.exit", { code: 0 }));
  assert.equal(call.method, "app.exit");
  assert.equal(call.accessToken, "abc.def");
  assert.deepEqual(call.data, { code: 0 });
});

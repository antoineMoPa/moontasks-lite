import { test } from "node:test";
import assert from "node:assert/strict";
import { addUtf8LocaleToEnv } from "./utf8_locale.js";

test("an env with no locale gets a UTF-8 one", () => {
  const env = addUtf8LocaleToEnv({ PATH: "/bin" });
  assert.equal(env.LANG, "en_US.UTF-8");
  assert.equal(env.LC_CTYPE, "en_US.UTF-8");
});

test("a UTF-8 LANG stays as the person set it", () => {
  assert.deepEqual(addUtf8LocaleToEnv({ LANG: "fr_CA.UTF-8" }), { LANG: "fr_CA.UTF-8" });
});

test("a C LANG keeps its messages but gets UTF-8 characters", () => {
  assert.deepEqual(addUtf8LocaleToEnv({ LANG: "C" }), { LANG: "C", LC_CTYPE: "en_US.UTF-8" });
});

test("an LC_ALL wins over everything", () => {
  assert.deepEqual(addUtf8LocaleToEnv({ LC_ALL: "C" }), { LC_ALL: "C" });
});

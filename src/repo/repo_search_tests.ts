import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFilePattern } from "./repo_search.js";

test("a wildcard runs from the start of a name to the end of the path, as in moon", () => {
  const pattern = buildFilePattern("git*.rs")!;
  assert.ok(pattern.test("src/git/hunks.rs"));
  assert.ok(!pattern.test("src/digit.rs"));
  assert.ok(buildFilePattern("*.rs")!.test("a/b.rs"));
  assert.ok(!buildFilePattern("*.rs")!.test("a/b.rs.bak"));
  assert.ok(buildFilePattern("mod.?s")!.test("x/mod.rs"));
});

test("a query between slashes is a regex; plain terms are no pattern", () => {
  assert.ok(buildFilePattern("/^src/.*[.]rs$/")!.test("src/a/b.rs"));
  assert.equal(buildFilePattern("palette rows"), null);
  assert.equal(buildFilePattern("/"), null);
  assert.throws(() => buildFilePattern("/[/"));
});

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { buildFilePattern, searchRepoContents } from "./repo_search.js";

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

test("a content search finds the lines, and one nobody waits for ends with nothing", async () => {
  const repo = mkdtempSync(join(tmpdir(), "lite-search-"));
  execFileSync("git", ["-C", repo, "init", "-q"]);
  writeFileSync(join(repo, "a.txt"), "one\nTwo words\n");
  assert.deepEqual(await searchRepoContents(repo, "two"), [{ path: "a.txt", line: 2, text: "Two words" }]);
  assert.deepEqual(await searchRepoContents(repo, "absent"), []);
  const gone = new AbortController();
  const search = searchRepoContents(repo, "two", false, gone.signal);
  gone.abort();
  assert.deepEqual(await search, []);
});

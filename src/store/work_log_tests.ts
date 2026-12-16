import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { describeWorkLogHeader, findWorkLogInsertion } from "../files/work_log_entry.js";
import { ensureWorkLogFile, formatWorkLogStamp, openWorkLog } from "./work_log.js";

const STAMP = "Tue  1 Sep 2026 18:05:04 EDT";

test("an entry's header is shaped like every entry already in the file", () => {
  assert.equal(describeWorkLogHeader(STAMP), `\n\n* ${STAMP}\n${"=".repeat(50)}\n\n\n`);
});

test("an entry goes in above the marker line, the caret on its first blank line", () => {
  const text = "* old\n=====\n\nthings\n\n#now#\n";
  const found = findWorkLogInsertion(text, STAMP)!;
  assert.equal(found.at, text.indexOf("#now#"));
  const after = text.slice(0, found.at) + found.header + text.slice(found.at);
  assert.equal(after, `* old\n=====\n\nthings\n\n\n\n* ${STAMP}\n${"=".repeat(50)}\n\n\n#now#\n`);
  assert.ok(after.slice(0, found.caret).endsWith("=\n"));
  assert.equal(after.slice(found.caret), "\n\n#now#\n");
});

test("a marker on the first line puts the entry at the top; no marker, nowhere", () => {
  assert.equal(findWorkLogInsertion("#now#\n", STAMP)!.at, 0);
  assert.equal(findWorkLogInsertion("* old\n\nthings\n", STAMP), null);
});

test("the work log is made holding the marker once, then left as it is", () => {
  const repo = mkdtempSync(join(tmpdir(), "moontasks-lite-"));
  const path = ensureWorkLogFile(repo);
  assert.equal(readFileSync(path, "utf8"), "#now#\n");
  writeFileSync(path, "mine\n#now#\n");
  assert.equal(openWorkLog(repo).path, ".moontasks/work-log.org");
  assert.equal(readFileSync(path, "utf8"), "mine\n#now#\n");
});

test("the stamp reads like `date` in the C locale: `Tue  1 Sep 2026 18:05:04 EDT`", () => {
  const stamp = formatWorkLogStamp();
  assert.match(stamp, /^[A-Z][a-z]{2} [ \d]\d [A-Z][a-z]{2} \d{4} \d\d:\d\d:\d\d \S+$/);
});

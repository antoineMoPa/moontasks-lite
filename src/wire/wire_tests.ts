// The wire's formats and rules, against moon's own tests (moon_core moontasks/wire*.rs).

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { describeWireFilePath, ensureWireFile, postBroadcastLine } from "./wire_broadcasts.js";
import { describeHandleOf, describeUnresolvedTag, resolveTag } from "./wire_handles.js";
import {
  checkOneLine,
  describeLoggedLine,
  describeTypedLine,
  formatWireStamp,
  isWireLine,
  isWireStamp,
  KEPT_LINES,
} from "./wire_lines.js";
import { createEmptyBoard } from "./wire_fixtures_tests.js";

/** 2025-09-16, at some hour of this machine's day. */
const A_MOMENT = new Date(1_758_000_000 * 1000);


const readKept = (repo: string) => readFileSync(describeWireFilePath(repo), "utf8");

test("a line of text is carried as it is; empty lines, line breaks and control characters are refused", () => {
  assert.equal(checkOneLine("rewriting src/cli - tests too"), "rewriting src/cli - tests too");
  for (const refused of ["", "   ", "one\ntwo", "one\r", "bell\u0007", "escape\u001b[2J"]) {
    assert.throws(() => checkOneLine(refused), /the wire carries/, JSON.stringify(refused));
  }
  assert.throws(() => checkOneLine("bell\u0007"), /control character '\\u\{7\}'/);
});

test("a direct message is typed and logged with who sent it", () => {
  assert.equal(describeTypedLine("bing-bong-313", "are you in src/cli?"), "agent @bing-bong-313 sent this message: are you in src/cli?");
  assert.equal(describeLoggedLine("bing-bong-313", "fix-the-races", "are you in src/cli?"), "@bing-bong-313 → @fix-the-races: are you in src/cli?");
});

test("a line is dated to the minute in this machine's time, as `date` says", () => {
  const args = process.platform === "darwin" ? ["-r", "1758000000"] : ["-d", "@1758000000"];
  const expected = execFileSync("date", [...args, "+%Y-%m-%d %H:%M"], { encoding: "utf8" }).trim();
  assert.equal(formatWireStamp(A_MOMENT), expected);
  assert.ok(isWireStamp(formatWireStamp(A_MOMENT)));
});

test("only a line in the wire's shape is one", () => {
  assert.ok(isWireLine("2026-10-06 09:14 @fix-the-races: in src/cli"));
  assert.ok(isWireLine("2026-10-06 09:14 @board-task: a: b"));
  for (const notOne of [
    "",
    "in src/cli",
    "2026-10-06 09:14",
    "2026-10-06 09:14 @fix-the-races:",
    "2026-10-06 09:14 @fix-the-races: ",
    "2026-10-06 09:14 fix-the-races: in src/cli",
    "2026-10-06 09:14 @: in src/cli",
    "2026-10-06 09:14 @fix the races: in src/cli",
    "2026/10/06 09:14 @fix-the-races: in src/cli",
    "2026-10-06  9:14 @fix-the-races: in src/cli",
    "2026-10-06 09:14 @fix-the-races: in src/cli\r",
    "ünïcode stamp!!! @fix-the-races: in src/cli",
  ]) {
    assert.ok(!isWireLine(notOne), JSON.stringify(notOne));
  }
});

// ---- handles ----

const BING_BONG = "bing-bong-313a1e2a-0b1c-4d2e-8f3a-9b8c7d6e5f4a";
const OTHER_BING_BONG = "bing-bong-9f0c1e2a-0b1c-4d2e-8f3a-9b8c7d6e5f4a";
const FIX_THE_RACES = "fix-the-races-6f9c1e2a-0b1c-4d2e-8f3a-9b8c7d6e5f4a";
const BOARD_TASK = "board-task";
const named = (taskId: string) => ({ kind: "named", taskId });

test("a slug no other card has is the handle", () => {
  const folders = [BING_BONG, FIX_THE_RACES, BOARD_TASK];
  assert.equal(describeHandleOf(BING_BONG, folders), "bing-bong");
  assert.equal(describeHandleOf(FIX_THE_RACES, folders), "fix-the-races");
  assert.deepEqual(resolveTag("bing-bong", folders), named(BING_BONG));
  assert.deepEqual(resolveTag("bing-bong-3", folders), named(BING_BONG));
  assert.deepEqual(resolveTag(BING_BONG, folders), named(BING_BONG));
  assert.deepEqual(resolveTag("bing", folders), { kind: "unknown", tag: "bing" });
  assert.equal(resolveTag("", folders).kind, "unknown");
});

test("two cards of one title are told apart by the start of their uuids, as far as needed", () => {
  const folders = [BING_BONG, OTHER_BING_BONG, FIX_THE_RACES];
  assert.equal(describeHandleOf(BING_BONG, folders), "bing-bong-313");
  assert.equal(describeHandleOf(OTHER_BING_BONG, folders), "bing-bong-9f0");
  const ambiguous = resolveTag("bing-bong", folders);
  assert.deepEqual(ambiguous, { kind: "ambiguous", tag: "bing-bong", handles: ["bing-bong-313", "bing-bong-9f0"] });
  assert.equal(describeUnresolvedTag(ambiguous as Exclude<typeof ambiguous, { kind: "named" }>), "@bing-bong is several tasks: @bing-bong-313, @bing-bong-9f0");
  const twin = "bing-bong-313a7777-0b1c-4d2e-8f3a-9b8c7d6e5f4a";
  assert.equal(describeHandleOf(BING_BONG, [BING_BONG, twin]), "bing-bong-313a1");
  assert.equal(describeHandleOf(twin, [BING_BONG, twin]), "bing-bong-313a7");
});

test("a slug that reads as another slug and the start of its uuid", () => {
  const bingBong3 = "bing-bong-3-77771e2a-0b1c-4d2e-8f3a-9b8c7d6e5f4a";
  const folders = [BING_BONG, bingBong3];
  assert.equal(describeHandleOf(BING_BONG, folders), "bing-bong");
  assert.equal(resolveTag("bing-bong-3", folders).kind, "ambiguous");
  assert.equal(describeHandleOf(bingBong3, folders), "bing-bong-3-777");
  assert.deepEqual(resolveTag("bing-bong-313", folders), named(BING_BONG));
});

test("a folder with no uuid is tagged by its whole name only, and keeps it from a card of that slug", () => {
  const byHand = "write-the-parser-1111";
  assert.equal(describeHandleOf(byHand, [BOARD_TASK, byHand, BING_BONG]), byHand);
  assert.equal(resolveTag("write-the-parser", [BOARD_TASK, byHand]).kind, "unknown");
  const card = "board-task-6f9c1e2a-0b1c-4d2e-8f3a-9b8c7d6e5f4a";
  assert.deepEqual(resolveTag("board-task", [BOARD_TASK, card]), named(BOARD_TASK));
  assert.equal(describeHandleOf(card, [BOARD_TASK, card]), "board-task-6f9");
});

test("every handle names the task it is the handle of", () => {
  const folders = [
    BING_BONG, OTHER_BING_BONG, "bing-bong-3-77771e2a-0b1c-4d2e-8f3a-9b8c7d6e5f4a",
    "board-task-6f9c1e2a-0b1c-4d2e-8f3a-9b8c7d6e5f4a", BOARD_TASK, FIX_THE_RACES,
    "ünïcode-symbols-6f9c1e2a-0b1c-4d2e-8f3a-9b8c7d6e5f4a", "write-the-parser-1111",
  ];
  for (const folder of folders) assert.deepEqual(resolveTag(describeHandleOf(folder, folders), folders), named(folder));
  assert.equal(describeUnresolvedTag({ kind: "unknown", tag: "nobody" }), "@nobody is no task of this board");
});

// ---- the broadcasts' file ----

test("a post is a dated line signed with the handle, into the empty file an agent starts with", () => {
  const repo = createEmptyBoard();
  ensureWireFile(repo);
  assert.equal(readKept(repo), "");
  postBroadcastLine(repo, "fix-the-races", "rewriting src/terminal.rs", A_MOMENT);
  postBroadcastLine(repo, "bing-bong-313", "in src/cli: all of it", new Date(A_MOMENT.getTime() + 60_000));
  assert.equal(
    readKept(repo),
    `${formatWireStamp(A_MOMENT)} @fix-the-races: rewriting src/terminal.rs\n${formatWireStamp(new Date(A_MOMENT.getTime() + 60_000))} @bing-bong-313: in src/cli: all of it\n`,
  );
});

test("the file is cut back to its latest 30 lines", () => {
  const repo = createEmptyBoard();
  for (let number = 0; number < KEPT_LINES + 5; number += 1) postBroadcastLine(repo, "fix-the-races", `post ${number}`, A_MOMENT);
  const lines = readKept(repo).trimEnd().split("\n");
  assert.equal(lines.length, KEPT_LINES);
  assert.ok(lines[0]!.endsWith(": post 5"));
  assert.ok(lines[KEPT_LINES - 1]!.endsWith(`: post ${KEPT_LINES + 4}`));
});

test("refused lines, hand-written lines and two-word handles write nothing", () => {
  const repo = createEmptyBoard();
  postBroadcastLine(repo, "fix-the-races", "starting", A_MOMENT);
  const before = readKept(repo);
  for (const refused of ["", "  ", "one\ntwo", "one\r\n"]) {
    assert.throws(() => postBroadcastLine(repo, "fix-the-races", refused, A_MOMENT), /the wire carries/);
  }
  assert.throws(() => postBroadcastLine(repo, "my task", "starting", A_MOMENT), /@my task/);
  assert.equal(readKept(repo), before);
  const byHand = `${before}note to self: do not touch main\n`;
  writeFileSync(describeWireFilePath(repo), byHand);
  assert.throws(() => postBroadcastLine(repo, "bing-bong", "in src/cli", A_MOMENT), /line 2 is not a line of the wire/);
  assert.equal(readKept(repo), byHand);
  const unended = `${formatWireStamp(A_MOMENT)} @fix-the-races: starting`;
  writeFileSync(describeWireFilePath(repo), unended);
  assert.throws(() => postBroadcastLine(repo, "bing-bong", "in src/cli", A_MOMENT), /line 1 does not end in a line break/);
  assert.equal(readKept(repo), unended);
});

test("posts made at the same moment from several processes all land", async () => {
  const repo = createEmptyBoard();
  const script = join(repo, "post.mjs");
  writeFileSync(script, `import { postBroadcastLine } from ${JSON.stringify(new URL("./wire_broadcasts.js", import.meta.url).href)};\npostBroadcastLine(process.argv[2], process.argv[3], "starting");\n`);
  const { spawn } = await import("node:child_process");
  const posters = Array.from({ length: 12 }, (_, number) => new Promise<number>((resolveExit) => {
    spawn(process.execPath, [script, repo, `agent-${number}`]).on("exit", (code) => resolveExit(code ?? -1));
  }));
  assert.deepEqual(await Promise.all(posters), Array(12).fill(0));
  const kept = readKept(repo);
  for (let number = 0; number < 12; number += 1) assert.ok(kept.includes(` @agent-${number}: starting\n`), kept);
});

test("a post waits for the flock another process (moon) holds on the file", { skip: process.platform !== "darwin" }, async () => {
  const repo = createEmptyBoard();
  const path = ensureWireFile(repo);
  const { spawn } = await import("node:child_process");
  // lockf takes the same flock(2) moon's post takes.
  const holder = spawn("/usr/bin/lockf", ["-k", path, "sleep", "1"]);
  await new Promise((resolveWait) => setTimeout(resolveWait, 200));
  const started = Date.now();
  postBroadcastLine(repo, "fix-the-races", "after the lock");
  assert.ok(Date.now() - started >= 600, `posted after ${Date.now() - started} ms`);
  await new Promise((resolveExit) => holder.on("exit", resolveExit));
  assert.match(readKept(repo), /@fix-the-races: after the lock\n$/);
});

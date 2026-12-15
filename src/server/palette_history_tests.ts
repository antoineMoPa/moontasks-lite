import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { addRecordToHistory, HISTORY_KEPT, type HistoryEntry } from "../board_types.js";
import { parseHistoryRecord, readProjectHistory, recordInProjectHistory } from "./palette_history.js";
import { isPaletteShellOn } from "./palette_shell.js";
import { writeFileSync } from "node:fs";

const shell = (line: string, at: number): HistoryEntry => ({ thing: { kind: "shell", line }, ran_at_unix: at });
const linesOf = (history: HistoryEntry[]) => history.map((entry) => (entry.thing.kind === "shell" ? entry.thing.line : "?"));

test("running a thing again moves its one entry to the newest", () => {
  let history: HistoryEntry[] = [];
  for (const [line, at] of [["git status", 1], ["ls", 2], ["git status", 3]] as const) history = addRecordToHistory(history, { entry: shell(line, at), gone: [] });
  assert.deepEqual(linesOf(history), ["ls", "git status"]);
  assert.equal(history[1]!.ran_at_unix, 3);
});

test("the oldest go past the hundred kept, and gone things go with the next record", () => {
  let history: HistoryEntry[] = [];
  for (let at = 0; at < HISTORY_KEPT + 5; at += 1) history = addRecordToHistory(history, { entry: shell(`echo ${at}`, at), gone: [] });
  assert.equal(history.length, HISTORY_KEPT);
  assert.equal(linesOf(history)[0], "echo 5");
  history = addRecordToHistory(history, { entry: shell("c", 999), gone: [{ kind: "shell", line: "echo 5" }] });
  assert.equal(linesOf(history)[0], "echo 6");
});

test("each project keeps its own list in the file, keyed by its path", () => {
  const file = join(mkdtempSync(join(tmpdir(), "mtl-history-")), "palette-history.json");
  const record = parseHistoryRecord({ entry: { thing: { kind: "command", action: "AddColumn", title: "add column", description: "" }, ran_at_unix: 5 }, gone: [] });
  assert.ok(record);
  recordInProjectHistory("/repo/a", record, file);
  assert.equal(readProjectHistory("/repo/a", file).length, 1);
  assert.equal(readProjectHistory("/repo/b", file).length, 0);
  assert.equal(parseHistoryRecord({ entry: { thing: { kind: "nope" }, ran_at_unix: 1 } }), null);
});

test("a project turns `!` lines off with palette_shell: false", () => {
  const repo = mkdtempSync(join(tmpdir(), "mtl-shell-"));
  assert.equal(isPaletteShellOn(repo), true);
  writeFileSync(join(repo, ".moonreview.json"), JSON.stringify({ palette_shell: false }));
  assert.equal(isPaletteShellOn(repo), false);
});

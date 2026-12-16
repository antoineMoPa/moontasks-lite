// `moontasks-lite edit`: its parsing, which window it asks first, and what a lite server answers.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { AgentRuns } from "../agents/agent_runs.js";
import type { PtyRegistry } from "../agents/pty_sessions.js";
import { resolveRepoFileForReading, resolveRepoFileForWriting } from "../files/repo_paths.js";
import { EditWaits, TAB_SHOW_UP_MS } from "./edit_waits.js";
import { answerInstanceAsk, type InstanceAskContext } from "./instance_asks.js";
import { listenOnOwnSocket, listRunningWindows, type WindowRecord } from "./instance_socket.js";
import { parseOpenArguments, runOpenCommand, sortWindowsForFile } from "./open_cli.js";

function createRepoWithFile(): { repo: string; file: string } {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), "lite-edit-")));
  mkdirSync(join(repo, ".moontasks"));
  const file = join(repo, ".moontasks", "work-log.org");
  writeFileSync(file, "* log\n");
  return { repo, file };
}

function createAskContext(repo: string, pages: number, opened: Array<[string, number | null]>, openTabs = new Set<string>(), editWaits = new EditWaits()): InstanceAskContext {
  return {
    isFileTabOpen: (path) => openTabs.has(path),
    editWaits,
    openBoardWindowAgain: () => undefined,
    describeBoardUrl: () => "http://127.0.0.1:4790/?t=x",
    repoPath: repo,
    runs: null as unknown as AgentRuns,
    ptys: null as unknown as PtyRegistry,
    onWiredLine: () => undefined,
    openFileInPages: (path, line) => {
      opened.push([path, line]);
      return pages;
    },
  };
}

test("edit reads moon's [--wait] <path>[:<line>]", () => {
  assert.deepEqual(parseOpenArguments(["src/cli.ts:42"]), { path: "src/cli.ts", line: 42, wait: false });
  assert.deepEqual(parseOpenArguments(["--wait", "notes:draft"]), { path: "notes:draft", line: null, wait: true });
  assert.throws(() => parseOpenArguments([]), /needs a file to open/);
  assert.throws(() => parseOpenArguments(["--foo"]), /takes `--wait` and a file, not --foo/);
  assert.throws(() => parseOpenArguments(["a", "b"]), /nothing to do with b/);
});

test("edit asks the shell's window first, then the innermost project holding the file", () => {
  const window = (pid: number, project_path: string, focused_at_unix = 0): WindowRecord => ({ pid, program: "moon", project_path, focused_at_unix });
  const windows = [window(1, "/other", 99), window(2, "/repo"), window(3, "/repo/sub"), window(4, "/elsewhere", 5)];
  assert.deepEqual(sortWindowsForFile("/repo/sub/a.ts", null, windows).map((w) => w.pid), [3, 2, 1, 4]);
  assert.deepEqual(sortWindowsForFile("/repo/sub/a.ts", 4, windows).map((w) => w.pid), [4, 3, 2, 1]);
});

test("a lite server opens a file of its repo in its pages, and refuses what it cannot open", async () => {
  const { repo, file } = createRepoWithFile();
  const opened: Array<[string, number | null]> = [];
  const context = createAskContext(repo, 1, opened);
  assert.deepEqual(await answerInstanceAsk(context, { ask: "open_file", path: file, line: 3 }), { answer: "opened" });
  assert.deepEqual(opened, [[".moontasks/work-log.org", 3]]);
  await assert.rejects(answerInstanceAsk(context, { ask: "open_file", path: join(repo, "nope.md"), line: null }), /opens files that exist/);
  const noPage = await answerInstanceAsk(createAskContext(repo, 0, []), { ask: "open_file", path: file, line: null });
  assert.equal(noPage.answer, "refused");
});

test("git's message in .git opens by its absolute path, granted to file tabs for that file only", async () => {
  const { repo } = createRepoWithFile();
  mkdirSync(join(repo, ".git"));
  const message = join(repo, ".git", "COMMIT_EDITMSG");
  writeFileSync(message, "\n# Please enter the commit message\n");
  writeFileSync(join(repo, ".git", "HEAD"), "ref: refs/heads/main\n");
  assert.throws(() => resolveRepoFileForReading(repo, message), /absolute/);
  const opened: Array<[string, number | null]> = [];
  assert.deepEqual(await answerInstanceAsk(createAskContext(repo, 1, opened), { ask: "open_file", path: message, line: null, wait: true }), { answer: "opened" });
  assert.deepEqual(opened, [[message, null]]);
  assert.equal(resolveRepoFileForReading(repo, message), message);
  assert.equal(resolveRepoFileForWriting(repo, message), message);
  assert.throws(() => resolveRepoFileForReading(repo, ".git/HEAD"), /inside .git/);
});

test("--wait: still open until the page reports its tab closed, or it never shows up", async () => {
  const { repo, file } = createRepoWithFile();
  let now = 0;
  const openTabs = new Set<string>();
  const context = createAskContext(repo, 1, [], openTabs, new EditWaits(() => now));
  const stillOpen = () => answerInstanceAsk(context, { ask: "still_open", path: file }).then((answer) => answer.answer);
  await answerInstanceAsk(context, { ask: "open_file", path: file, line: null, wait: true });
  assert.equal(await stillOpen(), "still_open", "the page has not reported the tab yet");
  openTabs.add(".moontasks/work-log.org");
  now = TAB_SHOW_UP_MS * 2;
  assert.equal(await stillOpen(), "still_open");
  openTabs.clear();
  assert.equal(await stillOpen(), "closed");
  assert.equal(await stillOpen(), "closed", "a wait that ended stays ended");
  await answerInstanceAsk(context, { ask: "open_file", path: file, line: null, wait: true });
  now += TAB_SHOW_UP_MS;
  assert.equal(await stillOpen(), "closed", "a tab that never showed up ends the wait");
});

test("a lite server writes the record moon's `moon edit` reads, and `edit` reaches it", async () => {
  process.env.MOONTASKS_LITE_INSTANCES_DIR = mkdtempSync(join(tmpdir(), "lite-i-"));
  const { repo, file } = createRepoWithFile();
  const opened: Array<[string, number | null]> = [];
  const listener = listenOnOwnSocket(repo, (ask) => answerInstanceAsk(createAskContext(repo, 1, opened), ask));
  const recordPath = join(process.env.MOONTASKS_LITE_INSTANCES_DIR, `${process.pid}.json`);
  const written: string[] = [];
  try {
    assert.deepEqual(JSON.parse(readFileSync(recordPath, "utf8")), { pid: process.pid, program: "moontasks-lite", project_path: repo, focused_at_unix: 0 });
    assert.deepEqual(listRunningWindows().map((window) => window.pid), [process.pid]);
    await runOpenCommand([`${file}:7`], false, (text) => void written.push(text));
  } finally {
    listener.close();
  }
  assert.deepEqual(opened, [[".moontasks/work-log.org", 7]]);
  assert.deepEqual(written, [`${file}:7 → moontasks-lite on ${repo}\n`]);
  assert.ok(!existsSync(recordPath), "the record goes with the server");
});

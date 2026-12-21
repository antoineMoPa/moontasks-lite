import { strict as assert } from "node:assert";
import { test } from "node:test";
import { findProcessesOfShell, findSurvivingProcesses, parseProcessTable, readProcessTable } from "./process_tree.js";
import { PtyRegistry } from "./pty_sessions.js";

const AT = "Sat Dec 19 23:15:10 2026";
const TABLE = parseProcessTable([
  `  100     1   100 ttys001  ${AT}     /bin/bash -l`,
  `  110   100   110 ttys001  ${AT}     npm run dev`,
  `  111   110   110 ttys001  ${AT}     node vite`,
  `  120   100   120 ??       ${AT}     /bin/bash -c claude tool`,
  `  121   120   120 ??       ${AT}     node server.js`,
  `  130     1   130 ttys001  ${AT}     node left-by-its-parent.js`,
  `  140   100   140 ??       ${AT}     /bin/node /x/dist/server/cli.js --repo /y`,
  `  141   140   141 ttys002  ${AT}     /bin/bash -l`,
  `  200     1   200 ttys003  ${AT}     /bin/bash -l`,
].join("\n"));

const listPids = (rows: Array<{ pid: number }>) => rows.map((row) => row.pid).sort((a, b) => a - b);

test("a shell's processes are its descendants and its terminal's, not a detached board server's", () => {
  assert.deepEqual(listPids(findProcessesOfShell(100, TABLE)), [100, 110, 111, 120, 121, 130]);
  assert.deepEqual(findProcessesOfShell(999, TABLE), []);
});

test("a pid given to a later process is no survivor", () => {
  const before = findProcessesOfShell(100, TABLE);
  const now = TABLE.filter((row) => row.pid === 111 || row.pid === 121)
    .map((row) => (row.pid === 111 ? { ...row, startedAt: "Sat Dec 19 23:16:00 2026" } : row));
  assert.deepEqual(listPids(findSurvivingProcesses(before, now)), [121]);
});

test("stopping a shell ends a job of its own group, and a detached child that ignores SIGHUP", { skip: process.platform === "win32" }, async () => {
  const marker = `moon-stop-test-${process.pid}`;
  const registry = new PtyRegistry(() => {});
  const script = `
    const { spawn } = require("node:child_process");
    spawn(process.execPath, ["-e", "process.on('SIGHUP', () => {}); setInterval(() => {}, 1000)", "${marker}"], { detached: true, stdio: "ignore" });
    setInterval(() => {}, 1000);`;
  const session = registry.startSession({ file: "/bin/bash", args: ["--norc", "-i"], cwd: process.cwd(), env: { ...process.env, MOON_TEST_SCRIPT: script } as Record<string, string> });
  session.resizeTerminal(80, 24);
  session.writeInput(`sleep 987 & '${process.execPath}' -e "$MOON_TEST_SCRIPT" ${marker}\r`);
  const listMarked = () => readProcessTable().filter((row) => row.command.startsWith(process.execPath) && row.command.includes(marker));
  try {
    const deadline = Date.now() + 10_000;
    while (listMarked().length < 2 && Date.now() < deadline) await new Promise((wake) => setTimeout(wake, 50));
    assert.equal(listMarked().length, 2);
    await registry.stopAllSessions();
    const goneBy = Date.now() + 2000;
    while (listMarked().length && Date.now() < goneBy) await new Promise((wake) => setTimeout(wake, 50));
    assert.deepEqual(listMarked(), []);
    assert.equal(session.isRunning, false);
  } finally {
    for (const row of listMarked()) process.kill(row.pid, "SIGKILL");
  }
});

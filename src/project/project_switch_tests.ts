import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { isRequestAuthorized } from "../server/access_token.js";
import type { IncomingMessage } from "node:http";
import { describePickerCommand } from "./folder_picker.js";
import { createProjectFolder, listRecentProjects, readRecentProjectPaths, recordRecentProject, resolveTypedFolder, suggestFolders } from "./project_switch.js";

function createEmptyFolder(): string {
  return mkdtempSync(join(tmpdir(), "moontasks-lite-switch-"));
}

test("recording a project puts it first, once, keeps 8 and every other setting", () => {
  const settings = join(createEmptyFolder(), "settings.json");
  writeFileSync(settings, JSON.stringify({ selected_agent: "claude", recent_projects: ["/a", "/b"] }));
  recordRecentProject("/b", settings);
  assert.deepEqual(readRecentProjectPaths(settings), ["/b", "/a"]);
  for (let index = 0; index < 10; index += 1) recordRecentProject(`/p${index}`, settings);
  assert.equal(readRecentProjectPaths(settings).length, 8);
  assert.equal(readRecentProjectPaths(settings)[0], "/p9");
  assert.equal(JSON.parse(readFileSync(settings, "utf8")).selected_agent, "claude");
});

test("a settings file that does not read is left alone", () => {
  const settings = join(createEmptyFolder(), "settings.json");
  writeFileSync(settings, "{ not json");
  recordRecentProject("/a", settings);
  assert.equal(readFileSync(settings, "utf8"), "{ not json");
});

test("recent projects name their folder and parent, and mark the open one and gone ones", () => {
  const root = createEmptyFolder();
  const settings = join(root, "settings.json");
  writeFileSync(settings, JSON.stringify({ recent_projects: [root, join(root, "gone")] }));
  const [open, gone] = listRecentProjects(root, settings);
  assert.equal(open!.current, true);
  assert.equal(open!.missing, false);
  assert.equal(gone!.name, "gone");
  assert.equal(gone!.parent, root);
  assert.equal(gone!.missing, true);
});

test("typed folders read from home, and suggestions complete folders only", () => {
  const home = createEmptyFolder();
  const previous = process.env.HOME;
  process.env.HOME = home;
  try {
    mkdirSync(join(home, "prog", "moon"), { recursive: true });
    mkdirSync(join(home, "prog", "mars"));
    mkdirSync(join(home, "prog", ".hidden"));
    writeFileSync(join(home, "prog", "moon.txt"), "");
    assert.equal(resolveTypedFolder("~/prog"), join(home, "prog"));
    assert.equal(resolveTypedFolder("prog"), join(home, "prog"));
    assert.deepEqual(suggestFolders("~/prog/mo"), ["~/prog/moon/"]);
    assert.deepEqual(suggestFolders("~/prog/"), ["~/prog/mars/", "~/prog/moon/"]);
    assert.deepEqual(suggestFolders(`${home}/prog/ma`), [`${home}/prog/mars/`]);
  } finally {
    process.env.HOME = previous;
  }
});

test("a new project is a folder with a git repo, never one already there", () => {
  const folder = join(createEmptyFolder(), "fresh");
  createProjectFolder(folder);
  assert.equal(existsSync(join(folder, ".git")), true);
  assert.throws(() => createProjectFolder(folder), /already there/);
});

test("each port's token cookie is its own", () => {
  const request = (port: number, cookie: string) =>
    ({ url: "/api/board", headers: { host: `127.0.0.1:${port}`, cookie } }) as unknown as IncomingMessage;
  const cookie = "moontasks_token_4790=aaa; moontasks_token_4791=bbb";
  assert.equal(isRequestAuthorized(request(4790, cookie), "aaa", 4790), true);
  assert.equal(isRequestAuthorized(request(4791, cookie), "bbb", 4791), true);
  assert.equal(isRequestAuthorized(request(4791, cookie), "aaa", 4791), false);
});

test("the folder picker is AppleScript on macOS, zenity on Linux, none elsewhere", () => {
  const mac = describePickerCommand("open", "/Users/me/prog", "darwin");
  assert.equal(mac?.file, "osascript");
  assert.match(mac!.args[1]!, /choose folder .*POSIX file "\/Users\/me\/prog"/);
  assert.match(describePickerCommand("new", "/x", "darwin")!.args[1]!, /choose file name/);
  assert.deepEqual(describePickerCommand("open", "/home/me", "linux", (path) => path === "/usr/bin/zenity"),
    { file: "zenity", args: ["--file-selection", "--directory", "--filename=/home/me/"] });
  assert.equal(describePickerCommand("open", "/x", "linux", () => false), null);
  assert.equal(describePickerCommand("open", "C:\\", "win32"), null);
});

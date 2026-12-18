// A path typed in the file finder: what the server completes it with, and what the finder lists.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { completeTypedLine, findPathToCreate, mergeFoundPaths } from "../browser/palette_paths.js";
import { completeTypedPath } from "./path_completion.js";
import { findRepoFiles } from "./repo_search.js";

function createRepoWithIgnoredFiles(): { parent: string; repo: string } {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), "lite-paths-")));
  const repo = join(parent, "repo");
  const files = ["repo/src/main.ts", "repo/dist/main.js", "repo/dist/server/cli.js", "repo/node_modules/ws/index.js", "repo/.env", "other/notes.md", "other/[id]/page.ts"];
  for (const file of files) {
    mkdirSync(dirname(join(parent, file)), { recursive: true });
    writeFileSync(join(parent, file), "x\n");
  }
  writeFileSync(join(repo, ".gitignore"), "dist\nnode_modules\n.env\n");
  execFileSync("git", ["init", "-q", repo]);
  return { parent, repo };
}

const readLines = (repo: string, query: string) => completeTypedPath(repo, query).entries.map((entry) => entry.line);
const readFinderRows = (repo: string, query: string) =>
  mergeFoundPaths(query, findRepoFiles(repo, query, 50), completeTypedPath(repo, query)).map((found) => (found.kind === "file" ? found.path : found.line));

test("a typed path lists the ignored files and folders of the repo, node_modules too", () => {
  const { repo } = createRepoWithIgnoredFiles();
  assert.deepEqual(readFinderRows(repo, "dist/"), ["dist/server/", "dist/main.js"]);
  assert.deepEqual(readFinderRows(repo, "dist/server/c"), ["dist/server/cli.js"]);
  assert.deepEqual(readFinderRows(repo, "node_mod"), ["node_modules/"]);
  assert.deepEqual(readFinderRows(repo, "node_modules/ws/"), ["node_modules/ws/index.js"]);
  assert.deepEqual(readFinderRows(repo, "dist/*.js"), ["dist/main.js"]);
  assert.deepEqual(readFinderRows(repo, ".env"), [".env"]);
  assert.ok(!readLines(repo, "./").includes("./.git/"));
});

test("a typed path lists what is outside the repo, files by their absolute path", () => {
  const { parent, repo } = createRepoWithIgnoredFiles();
  assert.deepEqual(readFinderRows(repo, "../"), ["../other/", "../repo/"]);
  assert.deepEqual(readFinderRows(repo, "../other/no"), [join(parent, "other/notes.md")]);
  assert.deepEqual(readFinderRows(repo, `${parent}/other/`), [`${parent}/other/[id]/`, join(parent, "other/notes.md")]);
  assert.deepEqual(readFinderRows(repo, ".."), ["../"]);
  // The repo typed from outside: its files keep their repo path.
  assert.deepEqual(readFinderRows(repo, `${repo}/src/ma`), ["src/main.ts"]);
  const home = process.env.HOME;
  process.env.HOME = parent;
  try {
    assert.deepEqual(readLines(repo, "~"), ["~/"]);
    assert.deepEqual(readLines(repo, "~/OTH"), ["~/other/"]);
  } finally {
    process.env.HOME = home;
  }
});

test("a symlink is what it leads to, and one out of the repo opens by its absolute path", () => {
  const { parent, repo } = createRepoWithIgnoredFiles();
  symlinkSync(join(parent, "other/notes.md"), join(repo, "dist/notes.md"));
  symlinkSync(join(parent, "other"), join(repo, "dist/other"));
  symlinkSync(join(parent, "gone"), join(repo, "dist/broken"));
  assert.deepEqual(readFinderRows(repo, "dist/"), ["dist/other/", "dist/server/", "dist/main.js", join(repo, "dist/notes.md")]);
});

test("the search keeps its place: a name, a regex, and a path that is no folder", () => {
  const { repo } = createRepoWithIgnoredFiles();
  assert.deepEqual(readFinderRows(repo, "main"), ["src/main.ts"]);
  assert.deepEqual(readFinderRows(repo, "/^src/"), ["src/main.ts"]);
  assert.deepEqual(readFinderRows(repo, "rc/mai"), ["src/main.ts"]);
  assert.equal(readFinderRows(repo, "src")[0], "src/main.ts");
});

test("a folder past the limit says how many more it holds", () => {
  const { parent, repo } = createRepoWithIgnoredFiles();
  mkdirSync(join(parent, "many"));
  for (let index = 0; index < 503; index++) writeFileSync(join(parent, "many", `f${index}`), "");
  const completion = completeTypedPath(repo, "../many/");
  assert.deepEqual([completion.entries.length, completion.more], [500, 3]);
});

test("Tab completes as far as the entries agree, then with the highlighted row", () => {
  const { repo } = createRepoWithIgnoredFiles();
  writeFileSync(join(repo, "dist/server/client.js"), "");
  const complete = (typed: string) => {
    const completion = completeTypedPath(repo, typed);
    return completeTypedLine(typed, completion, mergeFoundPaths(typed, [], completion)[0]);
  };
  assert.equal(complete("dist/se"), "dist/server/");
  assert.equal(complete("dist/server/"), "dist/server/cli");
  assert.equal(complete("dist/server/cli"), "dist/server/cli.js");
  assert.equal(complete("dist/server/cli.js"), null);
  assert.equal(complete("dist/nothing"), null);
});

test("the finder offers to create a typed repo path that names nothing, a folder when it ends in /", () => {
  assert.deepEqual(findPathToCreate("src/new.ts", []), { path: "src/new.ts", kind: "file" });
  assert.deepEqual(findPathToCreate("./docs/notes/", []), { path: "docs/notes/", kind: "folder" });
  assert.equal(findPathToCreate("src/main.ts", [{ kind: "file", path: "src/main.ts" }]), null);
  assert.equal(findPathToCreate("src/", [{ kind: "folder", line: "src/" }]), null);
  for (const outside of ["", "  ", "/etc/x", "~/x", "../x", "src/../x", "*.ts"]) assert.equal(findPathToCreate(outside, []), null, outside);
});

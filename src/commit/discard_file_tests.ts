import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readReviewDiff } from "../review/review_diff.js";
import { readFileStages, setFileStaging } from "./commit_state.js";
import { discardFileChanges } from "./discard_file.js";

function createRepo(files: Record<string, string>) {
  const repo = mkdtempSync(join(tmpdir(), "moontasks-discard-"));
  const git = (...args: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { stdio: "ignore" });
  const write = (path: string, text: string) => writeFileSync(join(repo, path), text);
  const read = (path: string) => readFileSync(join(repo, path), "utf8");
  git("init", "-q");
  for (const [path, text] of Object.entries(files)) write(path, text);
  git("add", "-A");
  git("commit", "-q", "-m", "first");
  const discardShown = async (path: string) => {
    const file = (await readReviewDiff(repo, null)).files.find((candidate) => candidate.path === path);
    await discardFileChanges(repo, path, file?.version ?? null);
  };
  return { repo, git, write, read, discardShown, listChanged: () => [...readFileStages(repo).keys()].sort() };
}

test("a changed file goes back to HEAD, staged part included, its neighbours untouched", async () => {
  const { repo, write, read, discardShown, listChanged } = createRepo({ "a[1].ts": "a\n", "a1.ts": "b\n" });
  write("a[1].ts", "staged\n");
  setFileStaging(repo, ["a[1].ts"], true);
  write("a[1].ts", "staged\nand more\n");
  write("a1.ts", "kept\n");
  await discardShown("a[1].ts");
  assert.equal(read("a[1].ts"), "a\n");
  assert.equal(read("a1.ts"), "kept\n");
  assert.deepEqual(listChanged(), ["a1.ts"]);
});

test("a new file is deleted, staged or not, and a deleted one comes back", async () => {
  const { repo, write, read, discardShown, listChanged } = createRepo({ "gone.ts": "g\n" });
  write("new.ts", "n\n");
  write("staged.ts", "s\n");
  setFileStaging(repo, ["staged.ts"], true);
  rmSync(join(repo, "gone.ts"));
  for (const path of ["new.ts", "staged.ts", "gone.ts"]) await discardShown(path);
  assert.equal(read("gone.ts"), "g\n");
  assert.equal(existsSync(join(repo, "new.ts")) || existsSync(join(repo, "staged.ts")), false);
  assert.deepEqual(listChanged(), []);
});

test("a move is undone whole, staged or not", async () => {
  for (const staged of [false, true]) {
    const { repo, git, read, discardShown, listChanged } = createRepo({ "old.ts": "one\ntwo\n" });
    renameSync(join(repo, "old.ts"), join(repo, "new.ts"));
    if (staged) git("add", "-A");
    await discardShown("new.ts");
    assert.equal(read("old.ts"), "one\ntwo\n");
    assert.deepEqual(listChanged(), []);
  }
});

test("a file written since the review was drawn is left alone", async () => {
  const { repo, write, read } = createRepo({ "a.ts": "a\n" });
  write("a.ts", "seen\n");
  const { version } = (await readReviewDiff(repo, null)).files[0]!;
  write("a.ts", "not seen\n");
  await assert.rejects(() => discardFileChanges(repo, "a.ts", version ?? null), /changed since/);
  await assert.rejects(() => discardFileChanges(repo, "../a.ts", null), /changed since/);
  assert.equal(read("a.ts"), "not seen\n");
});

test("nothing else on disk is written over", async () => {
  const { repo, git, write, read, discardShown } = createRepo({ "a.ts": "a\n", "b.ts": "b\n", "c.ts": "c\n" });
  rmSync(join(repo, "a.ts"));
  mkdirSync(join(repo, "a.ts"));
  write("a.ts/inside.ts", "kept\n");
  await assert.rejects(() => discardShown("a.ts"), /is a folder now/);
  assert.equal(read("a.ts/inside.ts"), "kept\n");

  // Out of the index but still on disk: git shows it deleted, and new.
  git("rm", "-q", "--cached", "b.ts");
  write("b.ts", "kept\n");
  await assert.rejects(() => discardShown("b.ts"), /both deleted and new/);
  assert.equal(read("b.ts"), "kept\n");

  // Moved, then something else written at its old path.
  git("mv", "c.ts", "moved.ts");
  write("c.ts", "kept\n");
  await assert.rejects(() => discardShown("moved.ts"), /nothing was discarded/);
  assert.equal(read("c.ts"), "kept\n");
  assert.equal(read("moved.ts"), "c\n");
});

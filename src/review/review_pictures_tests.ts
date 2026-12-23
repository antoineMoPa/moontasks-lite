import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readReviewDiff } from "./review_diff.js";
import { readReviewPicture } from "./review_pictures.js";

function runGitIn(directory: string, args: string[]): string {
  return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "-C", directory, ...args], { encoding: "utf8" });
}

/** Bytes git takes for binary, as a picture's are. */
const createPictureBytes = (text: string) => Buffer.from(`\0${text}`);

function createRepoOfPictureCommits(): { repo: string; first: string; second: string } {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), "lite-pictures-")));
  runGitIn(repo, ["init", "-q"]);
  writeFileSync(join(repo, "a.png"), createPictureBytes("one"));
  runGitIn(repo, ["add", "."]);
  runGitIn(repo, ["commit", "-qm", "first"]);
  const first = runGitIn(repo, ["rev-parse", "HEAD"]).trim();
  writeFileSync(join(repo, "a.png"), createPictureBytes("two"));
  runGitIn(repo, ["commit", "-qam", "second"]);
  const second = runGitIn(repo, ["rev-parse", "HEAD"]).trim();
  return { repo, first, second };
}

test("a picture reads before and after its change: local, a commit, a range", () => {
  const { repo, first, second } = createRepoOfPictureCommits();
  writeFileSync(join(repo, "a.png"), createPictureBytes("three"));
  const readSides = (commit: string | null) =>
    (["before", "after"] as const).map((side) => readReviewPicture(repo, { commit }, "a.png", side).toString("utf8").slice(1));
  assert.deepEqual(readSides(null), ["two", "three"]);
  assert.deepEqual(readSides(second), ["one", "two"]);
  assert.deepEqual(readSides(`${first}..${second}`), ["one", "two"]);
  assert.deepEqual(readSides(`${first}...${second}`), ["one", "two"]);
  assert.throws(() => readReviewPicture(repo, { commit: first }, "a.png", "before"), /could not read/);
});

test("only pictures inside the board are read", () => {
  const { repo, second } = createRepoOfPictureCommits();
  writeFileSync(join(repo, "notes.txt"), "text");
  assert.throws(() => readReviewPicture(repo, {}, "notes.txt", "after"), /not a picture/);
  assert.throws(() => readReviewPicture(repo, {}, "secret.gpg.png", "after"), /not a picture/);
  assert.throws(() => readReviewPicture(repo, {}, "../a.png", "after"), /climbs out/);
  assert.throws(() => readReviewPicture(repo, { repo: ".." }, "a.png", "after"), /outside the board/);
  assert.throws(() => readReviewPicture(repo, { commit: "--output=x" }, "a.png", "after"), /not a commit/);
  assert.throws(() => readReviewPicture(repo, { commit: second }, "gone.png", "after"), /could not read/);
});

test("a macOS screenshot's name is listed as it is, and a changed picture changes version", async () => {
  const { repo, second } = createRepoOfPictureCommits();
  const name = "Screenshot 2026-12-19 at 2.23.11\u202fPM é.png";
  writeFileSync(join(repo, name), createPictureBytes("shot"));
  const [untracked] = (await readReviewDiff(repo, null)).files;
  assert.deepEqual([untracked!.path, untracked!.binary, typeof untracked!.version], [name, true, "string"]);
  runGitIn(repo, ["add", "."]);
  runGitIn(repo, ["commit", "-qm", "shot"]);
  assert.equal((await readReviewDiff(repo, { commit: "HEAD" })).files[0]!.path, name);
  assert.notEqual((await readReviewDiff(repo, { commit: second })).files[0]!.version, undefined);
  renameSync(join(repo, name), join(repo, "b.png"));
  runGitIn(repo, ["add", "-A"]);
  const [moved] = (await readReviewDiff(repo, null)).files;
  assert.deepEqual([moved!.status, moved!.movedFrom, moved!.binary], ["renamed", name, false]);
});

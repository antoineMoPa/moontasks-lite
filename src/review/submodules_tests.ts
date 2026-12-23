import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { addReviewComment, findCommentsFile, readReviewComments } from "./review_comments.js";
import { readReviewDiff } from "./review_diff.js";
import { listRepoSubmodules, parseSubmoduleStatusPath, requireReviewableRepo } from "./submodules.js";

function runGitIn(directory: string, args: string[]): void {
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", "-c", "protocol.file.allow=always", "-C", directory, ...args], { stdio: "ignore" });
}

/** A repo with a submodule at libs/sub that has one changed and one new file. */
function createRepoWithSubmodule(): string {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "lite-sub-")));
  const sub = join(base, "sub");
  const repo = join(base, "repo");
  for (const directory of [sub, repo]) {
    execFileSync("mkdir", ["-p", directory]);
    runGitIn(directory, ["init", "-q"]);
    writeFileSync(join(directory, "a.txt"), "one\n");
    runGitIn(directory, ["add", "."]);
    runGitIn(directory, ["commit", "-qm", "init"]);
  }
  runGitIn(repo, ["submodule", "add", "-q", sub, "libs/sub"]);
  runGitIn(repo, ["commit", "-qm", "add sub"]);
  appendFileSync(join(repo, "libs/sub/a.txt"), "two\n");
  writeFileSync(join(repo, "libs/sub/new.txt"), "new\n");
  return repo;
}

test("submodule status lines give their paths", () => {
  assert.equal(parseSubmoduleStatusPath(" 15c000c281a8bf4635e34b4afad92d8d73e0bf49 vendor/sublib (heads/main)"), "vendor/sublib");
  assert.equal(parseSubmoduleStatusPath("+15c000c2 libs/a b"), "libs/a b");
  assert.equal(parseSubmoduleStatusPath("-15c000c2 not/checked/out"), "not/checked/out");
  assert.equal(parseSubmoduleStatusPath(""), null);
});

test("the hub lists the repo, then each submodule with its changed files", async () => {
  const repo = createRepoWithSubmodule();
  const [root, sub, ...rest] = await listRepoSubmodules(repo);
  assert.equal(rest.length, 0);
  assert.deepEqual(root, { name: "repo", path: ".", changedFiles: 1, unpushedCommits: 0 });
  assert.deepEqual(sub, { name: "sub", path: "libs/sub", changedFiles: 2, unpushedCommits: 0 });
  assert.equal((await readReviewDiff(repo, { repo: "libs/sub" })).files.length, 2);
});

test("listing the submodules leaves the server free, and asking again meanwhile joins the listing", async () => {
  const repo = createRepoWithSubmodule();
  let answered = false;
  const listing = listRepoSubmodules(repo).finally(() => (answered = true));
  assert.equal(listRepoSubmodules(repo) === listRepoSubmodules(repo), true);
  await new Promise((done) => setImmediate(done));
  assert.equal(answered, false);
  assert.equal((await listing).length, 2);
});

test("a task-less review reads only the repo or one of its submodules", async () => {
  const repo = createRepoWithSubmodule();
  assert.equal(await requireReviewableRepo(repo, "."), ".");
  assert.equal(await requireReviewableRepo(repo, "libs/sub"), "libs/sub");
  await assert.rejects(() => requireReviewableRepo(repo, "../elsewhere"));
  await assert.rejects(() => requireReviewableRepo(repo, "libs"));
});

test("a submodule added after the others were read is found, and one removed is refused again", async () => {
  const repo = createRepoWithSubmodule();
  assert.equal(await requireReviewableRepo(repo, "libs/sub"), "libs/sub");
  runGitIn(repo, ["submodule", "add", "-q", join(repo, "../sub"), "libs/later"]);
  assert.equal(await requireReviewableRepo(repo, "libs/later"), "libs/later");
  runGitIn(repo, ["rm", "-qf", "libs/later"]);
  rmSync(join(repo, "libs/later"), { recursive: true, force: true });
  await assert.rejects(() => requireReviewableRepo(repo, "libs/later"));
});

test("a task-less review keeps its comments under .moontasks/repo_reviews, one file per repo", () => {
  const repo = createRepoWithSubmodule();
  assert.equal(findCommentsFile(repo, { repo: "." }), join(repo, ".moontasks/repo_reviews/root.json"));
  assert.equal(findCommentsFile(repo, { repo: "libs/sub" }), join(repo, ".moontasks/repo_reviews/libs%2Fsub.json"));
  const draft = { path: "a.txt", hunkId: "h", firstLine: 0, lastLine: 0, patchExcerpt: "", header: "@@", selection: "two", text: "why?" };
  addReviewComment(repo, { repo: "libs/sub" }, draft);
  assert.equal(readReviewComments(repo, { repo: "libs/sub" }).length, 1);
  assert.equal(readReviewComments(repo, { repo: "." }).length, 0);
});

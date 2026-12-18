import { strict as assert } from "node:assert";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { isEncryptedName, resolvePathBesideFile } from "./file_names.js";
import { decryptWithPassphrase, encryptWithPassphrase } from "./gpg_files.js";
import { createRepoPath } from "./created_paths.js";
import { resolveRepoFileForReading, resolveRepoFileForWriting, splitRepoRelativePath } from "./repo_paths.js";
import { decryptRepoFile, readFileForTab, writeEncryptedFile, writePlainFile } from "../server/file_routes.js";

function createDemoRepo(): string {
  const root = mkdtempSync(join(tmpdir(), "mtl-files-"));
  execFileSync("git", ["init", "-q", root]);
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "src", "main.ts"), "export const one = 1;\n");
  writeFileSync(join(root, "secrets.md.gpg"), "not really encrypted");
  return root;
}

test("a gpg part anywhere after the name marks a file encrypted (moon's is_encrypted_name)", () => {
  assert.ok(isEncryptedName("secrets.gpg"));
  assert.ok(isEncryptedName("notes/passwords.md.gpg"));
  assert.ok(isEncryptedName("notes.GPG.md"));
  assert.ok(!isEncryptedName("gpg.conf"));
  assert.ok(!isEncryptedName("src/gpg.rs"));
  assert.ok(!isEncryptedName("gpg/notes.md"));
  assert.ok(!isEncryptedName("notes.gpgx"));
});

test("paths with .., absolute paths and NULs are refused before touching the disk", () => {
  assert.deepEqual(splitRepoRelativePath("./src//main.ts"), ["src", "main.ts"]);
  for (const bad of ["../etc/passwd", "src/../../x", "/etc/passwd", "C:\\x", "", "a\0b", "src/.."]) {
    assert.throws(() => splitRepoRelativePath(bad), Error, bad);
  }
});

test("reads stay inside the repo, through symlinks too, and never in .git", () => {
  const root = createDemoRepo();
  const outside = mkdtempSync(join(tmpdir(), "mtl-outside-"));
  writeFileSync(join(outside, "secret.txt"), "outside");
  try {
    assert.ok(resolveRepoFileForReading(root, "src/main.ts").endsWith("main.ts"));
    symlinkSync(join(outside, "secret.txt"), join(root, "link.txt"));
    symlinkSync(outside, join(root, "linked-folder"));
    symlinkSync(join(root, "src", "main.ts"), join(root, "inner-link.ts"));
    assert.throws(() => resolveRepoFileForReading(root, "link.txt"), /outside the repo/);
    assert.throws(() => resolveRepoFileForReading(root, "linked-folder/secret.txt"), /outside the repo/);
    assert.ok(resolveRepoFileForReading(root, "inner-link.ts").endsWith("main.ts"));
    assert.throws(() => resolveRepoFileForReading(root, ".git/config"), /\.git/);
    assert.throws(() => resolveRepoFileForReading(root, "src"), /not a file/);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test("writes refuse .git, symlinks out and missing folders, and land atomically", () => {
  const root = createDemoRepo();
  const outside = mkdtempSync(join(tmpdir(), "mtl-outside-"));
  try {
    assert.throws(() => resolveRepoFileForWriting(root, ".git/config"), /\.git/);
    assert.throws(() => resolveRepoFileForWriting(root, ".GIT/hooks/pre-commit"), /\.git/);
    assert.throws(() => resolveRepoFileForWriting(root, "nowhere/new.ts"), /no folder/);
    symlinkSync(outside, join(root, "out"));
    assert.throws(() => resolveRepoFileForWriting(root, "out/x.txt"), /outside the repo/);
    symlinkSync(join(outside, "target.txt"), join(root, "dangling.txt"));
    assert.throws(() => resolveRepoFileForWriting(root, "dangling.txt"), /outside the repo/);
    writePlainFile(root, "src/main.ts", "export const two = 2;\n");
    assert.equal(readFileSync(join(root, "src", "main.ts"), "utf8"), "export const two = 2;\n");
    assert.deepEqual(readdirSync(join(root, "src")), ["main.ts"]);
    assert.ok(!existsSync(join(outside, "x.txt")));
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test("an encrypted name is never read or written in the clear", () => {
  const root = createDemoRepo();
  try {
    const read = readFileForTab(root, "secrets.md.gpg", null);
    assert.equal(read.kind, "encrypted");
    assert.equal(read.content, undefined);
    assert.throws(() => writePlainFile(root, "secrets.md.gpg", "plain"), /only read or written with its passphrase/);
    assert.throws(() => writePlainFile(root, "new.gpg.md", "plain"), /passphrase/);
    assert.equal(readFileSync(join(root, "secrets.md.gpg"), "utf8"), "not really encrypted");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a markdown link or picture resolves beside its file, never above the root", () => {
  assert.equal(resolvePathBesideFile("README.md", "./assets/logo.png"), "assets/logo.png");
  assert.equal(resolvePathBesideFile("docs/guide/intro.md", "../img/board.png"), "docs/img/board.png");
  assert.equal(resolvePathBesideFile("docs/guide/intro.md", "/assets/logo.png"), "assets/logo.png");
  assert.equal(resolvePathBesideFile("docs/intro.md", "../../elsewhere/secret.png"), null);
});

const hasGpg = spawnSync("gpg", ["--version"]).status === 0;

test("text encrypted with a passphrase opens with it and only with it (throwaway GNUPGHOME)", { skip: !hasGpg && "gpg is not installed" }, async () => {
  const home = mkdtempSync(join(tmpdir(), "mtl-gnupg-"));
  const previous = process.env.GNUPGHOME;
  process.env.GNUPGHOME = home;
  const root = createDemoRepo();
  try {
    const text = "line one\nline two\n";
    const encrypted = await encryptWithPassphrase(text, "right horse");
    assert.notDeepEqual(encrypted, Buffer.from(text));
    assert.equal(await decryptWithPassphrase(encrypted, "right horse"), text);
    await assert.rejects(decryptWithPassphrase(encrypted, "wrong horse"));
    await assert.rejects(encryptWithPassphrase("text", "two\nlines"), /line break/);
    await assert.rejects(encryptWithPassphrase("text", ""), /empty/);

    await writeEncryptedFile(root, "vault.md.gpg", "# secret\n", "battery staple");
    assert.ok(!readFileSync(join(root, "vault.md.gpg")).includes(Buffer.from("# secret")));
    assert.equal((await decryptRepoFile(root, "vault.md.gpg", "battery staple")).content, "# secret\n");
    await assert.rejects(decryptRepoFile(root, "src/main.ts", "battery staple"), /not named as an encrypted file/);
    await assert.rejects(writeEncryptedFile(root, "plain.md", "x", "battery staple"), /not named as an encrypted file/);
  } finally {
    if (previous === undefined) delete process.env.GNUPGHOME;
    else process.env.GNUPGHOME = previous;
    spawnSync("gpgconf", ["--kill", "all"], { env: { ...process.env, GNUPGHOME: home } });
    rmSync(home, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

test("the finder creates a missing file or folder with its folders, and never outside the repo", () => {
  const root = createDemoRepo();
  const outside = mkdtempSync(join(tmpdir(), "mtl-outside-"));
  symlinkSync(outside, join(root, "out"));
  assert.deepEqual(createRepoPath(root, "docs/deep/new.md"), { path: "docs/deep/new.md", kind: "file", created: true });
  assert.equal(readFileSync(join(root, "docs", "deep", "new.md"), "utf8"), "");
  assert.deepEqual(createRepoPath(root, "a/b/"), { path: "a/b/", kind: "folder", created: true });
  assert.ok(existsSync(join(root, "a", "b")));
  assert.deepEqual(createRepoPath(root, "src/main.ts"), { path: "src/main.ts", kind: "file", created: false });
  assert.equal(readFileSync(join(root, "src", "main.ts"), "utf8"), "export const one = 1;\n");
  assert.throws(() => createRepoPath(root, "src"), /already a folder/);
  for (const bad of ["out/x.md", "out/new/", ".git/x", "../x", "/tmp/x", "notes.md.gpg"]) assert.throws(() => createRepoPath(root, bad), Error, bad);
  assert.deepEqual(readdirSync(outside), []);
});

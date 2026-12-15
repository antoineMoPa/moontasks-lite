import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { describeNeutralinoBinaryName, describeShellArguments, describeShellPackageName, findShellBinary, type ShellLookup } from "./desktop_shell.js";

function createFakeBinary(path: string): string {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, "#!/bin/sh\n");
  chmodSync(path, 0o755);
  return path;
}

function createLookup(root: string, overrides: Partial<ShellLookup> = {}): ShellLookup {
  return { env: {}, packageRoot: join(root, "lite"), platform: "darwin", arch: "arm64", resolvePackageFile: () => null, ...overrides };
}

test("the platform package follows esbuild's scheme and holds Neutralino's file", () => {
  assert.equal(describeShellPackageName("darwin", "arm64"), "moontasks-lite-darwin-arm64");
  assert.equal(describeNeutralinoBinaryName("darwin", "arm64"), "neutralino-mac_arm64");
  assert.equal(describeNeutralinoBinaryName("win32", "x64"), "neutralino-win_x64.exe");
  assert.equal(describeNeutralinoBinaryName("freebsd", "x64"), null);
});

test("MOONTASKS_LITE_SHELL wins, and a missing one means no window", () => {
  const root = mkdtempSync(join(tmpdir(), "lite-shell-"));
  const fromEnv = createFakeBinary(join(root, "custom", "shell"));
  createFakeBinary(join(root, "lite", "desktop", "bin", "neutralino-mac_arm64"));
  assert.equal(findShellBinary(createLookup(root, { env: { MOONTASKS_LITE_SHELL: fromEnv } })), fromEnv);
  assert.equal(findShellBinary(createLookup(root, { env: { MOONTASKS_LITE_SHELL: join(root, "nope") } })), null);
});

test("a fetched binary in desktop/bin comes before the platform package", () => {
  const root = mkdtempSync(join(tmpdir(), "lite-shell-"));
  const packaged = createFakeBinary(join(root, "node_modules", "moontasks-lite-darwin-arm64", "bin", "neutralino-mac_arm64"));
  const manifest = join(root, "node_modules", "moontasks-lite-darwin-arm64", "package.json");
  writeFileSync(manifest, "{}");
  const lookup = createLookup(root, { resolvePackageFile: (request) => (request === "moontasks-lite-darwin-arm64/package.json" ? manifest : null) });
  assert.equal(findShellBinary(lookup), packaged);
  const fetched = createFakeBinary(join(root, "lite", "desktop", "bin", "neutralino-mac_arm64"));
  assert.equal(findShellBinary(lookup), fetched);
});

test("no binary, or a machine Neutralino does not build for: the browser", () => {
  const root = mkdtempSync(join(tmpdir(), "lite-shell-"));
  assert.equal(findShellBinary(createLookup(root)), null);
  createFakeBinary(join(root, "lite", "desktop", "bin", "neutralino-mac_arm64"));
  assert.equal(findShellBinary(createLookup(root, { platform: "freebsd", arch: "x64" })), null);
});

test("the window opens the bootstrap page with the board's URL", () => {
  assert.deepEqual(describeShellArguments("/pkg/dist/desktop", "http://127.0.0.1:4790/?t=x", false), [
    "--load-dir-res", "--path=/pkg/dist/desktop", "--lite-url=http://127.0.0.1:4790/?t=x",
  ]);
  assert.ok(describeShellArguments("/d", "u", true).includes("--window-enable-inspector=true"));
});

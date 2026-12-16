// Installs this checkout as the global `moontasks-lite`, as a copy: later edits and builds here
// do not change what other repos run until the next install. Also installs or updates the
// Moontasks Lite launcher app, pointed at the installed copy.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const repoPath = join(import.meta.dirname, "..");
const packFolder = mkdtempSync(join(tmpdir(), "moontasks-lite-pack-"));
try {
  // npm pack runs prepack, which builds.
  const packed = JSON.parse(execFileSync(npm, ["pack", "--json", "--pack-destination", packFolder], { cwd: repoPath, stdio: ["ignore", "pipe", "inherit"] }).toString());
  const tarball = join(packFolder, packed[0].filename);
  execFileSync(npm, ["install", "--global", tarball], { stdio: "inherit" });
  const prefix = execFileSync(npm, ["prefix", "--global"]).toString().trim();
  console.log(`\nmoontasks-lite ${packed[0].version} installed in ${prefix}/bin`);
  // The launcher app runs the installed copy, so it is (re)written from that copy.
  if (process.platform === "darwin" || process.platform === "linux") {
    execFileSync(join(prefix, "bin", "moontasks-lite"), ["--install-launcher"], { cwd: repoPath, stdio: "inherit" });
  }
} finally {
  rmSync(packFolder, { recursive: true, force: true });
}

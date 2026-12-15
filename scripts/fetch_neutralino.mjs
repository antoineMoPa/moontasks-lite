// Neutralino's prebuilt window binaries, checked against pinned SHA-256 sums. Nothing compiles.
//   node scripts/fetch_neutralino.mjs            this machine's binary into desktop/bin/ (dev)
//   node scripts/fetch_neutralino.mjs --all      every platform's binary into desktop/bin/ (publish: one package carries them all)

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const VERSION = "6.11.0";
const ZIP_URL = `https://github.com/neutralinojs/neutralinojs/releases/download/v${VERSION}/neutralinojs-v${VERSION}.zip`;
const ZIP_SHA256 = "6f79cd5ade98a2c8bf0aefcf6f598d33ef8b7a3687fcabbe862f07ccec34c39e";
/** npm platform package suffix -> release file and its SHA-256. */
const BINARIES = {
  "darwin-arm64": ["neutralino-mac_arm64", "6e2d6daa9e7c37cf474a6962142f4d381dc81ad166e15cb38f00bf08afb79f4a"],
  "darwin-x64": ["neutralino-mac_x64", "d4ff11e6c79c9b3b0ec23c086a9eb4f194b10412e1f9380ccf1d0df6752755f9"],
  "linux-x64": ["neutralino-linux_x64", "b6ac7dec872810037a74cb64dcb3671c3cc955ecec4511fda22e9b57b4228a1e"],
  "linux-arm64": ["neutralino-linux_arm64", "fb4fb9b916bf107408c375237a9cf53247915fef1e2f060cf5bfcdd6512af9ad"],
  "win32-x64": ["neutralino-win_x64.exe", "878d5a7c5057adfbdfdb5ae6ae410e06a3246cb5c5dec34b9990c058b1330fa6"],
};

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function hashFile(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

async function downloadVerifiedZip() {
  const folder = mkdtempSync(join(tmpdir(), "neutralino-"));
  const zip = join(folder, "neutralino.zip");
  const response = await fetch(ZIP_URL);
  if (!response.ok) throw new Error(`download failed: ${response.status} ${ZIP_URL}`);
  writeFileSync(zip, Buffer.from(await response.arrayBuffer()));
  if (hashFile(zip) !== ZIP_SHA256) throw new Error(`checksum mismatch for ${ZIP_URL}`);
  execFileSync("unzip", ["-q", zip, "-d", join(folder, "bins")]);
  return join(folder, "bins");
}

function installVerifiedBinary(bins, suffix, destinationFolder) {
  const [name, sha256] = BINARIES[suffix];
  const source = join(bins, name);
  if (!existsSync(source) || hashFile(source) !== sha256) throw new Error(`checksum mismatch for ${name}`);
  mkdirSync(destinationFolder, { recursive: true });
  copyFileSync(source, join(destinationFolder, name));
  chmodSync(join(destinationFolder, name), 0o755);
  return join(destinationFolder, name);
}

const forEveryPlatform = process.argv.includes("--all");
const here = `${process.platform}-${process.arch}`;
if (!forEveryPlatform && !BINARIES[here]) throw new Error(`no Neutralino window for ${here}: use --browser`);
const bins = await downloadVerifiedZip();
if (forEveryPlatform) {
  for (const suffix of Object.keys(BINARIES)) {
    process.stdout.write(`${installVerifiedBinary(bins, suffix, join(root, "desktop", "bin"))}\n`);
  }
} else process.stdout.write(`${installVerifiedBinary(bins, here, join(root, "desktop", "bin"))}\n`);

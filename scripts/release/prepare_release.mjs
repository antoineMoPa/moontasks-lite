// Prepare a release: one version, tests, the site, every platform's verified window binary in
// the package, a dry-run pack, then the release commit, tag and push. What is left - npm login
// and npm publish - is printed.
//
//   scripts/publishFlow.sh            keep the current version
//   scripts/publishFlow.sh patch      or minor, major, or an exact 1.2.3

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const neutralinoConfigPath = join(root, "desktop", "neutralino.config.json");
/** One window binary per platform the package supports: scripts/fetch_neutralino.mjs's list. */
const WINDOW_BINARIES = [
  "neutralino-mac_arm64",
  "neutralino-mac_x64",
  "neutralino-linux_x64",
  "neutralino-linux_arm64",
  "neutralino-win_x64.exe",
];

function runStep(title, command, args) {
  process.stdout.write(`\n▸ ${title}\n`);
  execFileSync(command, args, { cwd: root, stdio: "inherit" });
}

function readCommandOutput(command, args) {
  return execFileSync(command, args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function stopWithError(message) {
  process.stderr.write(`\n✗ ${message}\n`);
  process.exit(1);
}

function computeNextVersion(current, asked) {
  if (!asked) return current;
  if (/^\d+\.\d+\.\d+$/.test(asked)) return asked;
  const [major, minor, patch] = current.split(".").map(Number);
  if (asked === "major") return `${major + 1}.0.0`;
  if (asked === "minor") return `${major}.${minor + 1}.0`;
  if (asked === "patch") return `${major}.${minor}.${patch + 1}`;
  return stopWithError(`unknown version "${asked}": use patch, minor, major or x.y.z`);
}

function checkGitState(version) {
  process.stdout.write("\n▸ git: branch, working tree, tag\n");
  const branch = readCommandOutput("git", ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (branch !== "main") stopWithError(`on branch ${branch}: release from main`);
  const dirty = readCommandOutput("git", ["status", "--porcelain"]);
  if (dirty) stopWithError(`uncommitted changes:\n${dirty}\ncommit or stash them first`);
  if (readCommandOutput("git", ["tag", "--list", `v${version}`])) stopWithError(`tag v${version} exists already: pass patch, minor or major`);
  process.stdout.write("  main, clean, tag free\n");
}

/** Whether `name@version` is on the registry already: 404 means the name is free. */
async function checkRegistry(name, version) {
  process.stdout.write(`\n▸ npm registry: ${name}@${version}\n`);
  const response = await fetch(`https://registry.npmjs.org/${encodeURIComponent(name)}`);
  if (response.status === 404) return process.stdout.write("  name free\n");
  const body = await response.json();
  if (body.versions?.[version]) stopWithError(`${name}@${version} is published already: pass patch, minor or major`);
  process.stdout.write("  name taken: make sure it is yours\n");
}

/** The version on package.json, its lockfile, and the window's config. */
function setVersionEverywhere(current, version) {
  if (version === current) return;
  execFileSync("npm", ["version", version, "--no-git-tag-version"], { cwd: root, stdio: "ignore" });
  const config = readJson(neutralinoConfigPath);
  config.version = version;
  writeFileSync(neutralinoConfigPath, `${JSON.stringify(config, null, 2)}\n`);
  process.stdout.write(`  version ${current} → ${version}\n`);
}

function checkPackedFiles() {
  process.stdout.write("\n▸ what the package ships (npm pack --dry-run)\n");
  const [packed] = JSON.parse(readCommandOutput("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"]));
  const paths = packed.files.map((file) => file.path);
  const unwanted = paths.filter((path) => /_tests\.js$|\.map$|(^|\/)\.env|\.moontasks\/|node_modules\/|\.pem$|\.key$/.test(path));
  if (unwanted.length) stopWithError(`the package would ship files it should not:\n${unwanted.join("\n")}`);
  const missing = WINDOW_BINARIES.filter((name) => !paths.includes(`desktop/bin/${name}`));
  if (missing.length) stopWithError(`the package is missing window binaries: ${missing.join(", ")}`);
  process.stdout.write(`  ${packed.name}@${packed.version}: ${packed.entryCount} files, ${(packed.size / 1024 / 1024).toFixed(1)} MB packed\n`);
}

function commitTagAndPush(version) {
  process.stdout.write(`\n▸ git: release commit, tag v${version}, push\n`);
  if (readCommandOutput("git", ["status", "--porcelain"])) {
    execFileSync("git", ["commit", "-am", `release ${version}`], { cwd: root, stdio: "inherit" });
  }
  execFileSync("git", ["tag", "-a", `v${version}`, "-m", `release ${version}`], { cwd: root, stdio: "inherit" });
  execFileSync("git", ["push", "--follow-tags"], { cwd: root, stdio: "inherit" });
}

const mainPackage = readJson(join(root, "package.json"));
const version = computeNextVersion(mainPackage.version, process.argv[2]);

checkGitState(version);
await checkRegistry(mainPackage.name, version);
setVersionEverywhere(mainPackage.version, version);
runStep("install exactly what the lockfile says", "npm", ["ci", "--no-audit", "--no-fund"]);
runStep("build and test", "npm", ["test"]);
runStep("build the site", "npm", ["run", "build:site"]);
runStep("window binaries for every platform: download Neutralino, check each SHA-256", "node", ["scripts/fetch_neutralino.mjs", "--all"]);
checkPackedFiles();
commitTagAndPush(version);

process.stdout.write(`
✓ ${mainPackage.name}@${version} is committed, tagged and pushed. To publish it:

  npm login
  npm publish --access public

Then, anywhere: npx ${mainPackage.name}
`);

// Release: one version, tests, the site, every platform's verified window binary in the package,
// a dry-run pack, the version commit pushed on main, then the packed package committed on the
// release branch, tagged v<version> and pushed. `npx github:antoineMoPa/moontasks-lite#release`
// installs it: no npm registry, no npm account.
//
//   scripts/publishFlow.sh            bump the patch version
//   scripts/publishFlow.sh minor      or major, patch, or an exact 1.2.3

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { commitReleaseTree, INSTALL_SPEC, pushRelease, RELEASE_BRANCH } from "./release_branch.mjs";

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

function computeNextVersion(current, asked = "patch") {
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
  const tagTaken = readCommandOutput("git", ["tag", "--list", `v${version}`]) || readCommandOutput("git", ["ls-remote", "--tags", "origin", `v${version}`]);
  if (tagTaken) stopWithError(`tag v${version} exists already: pass minor, major or a higher x.y.z`);
  process.stdout.write("  main, clean, tag free\n");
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

/** The version commit on main, pushed: main carries no tag, the release branch's commit does. */
function commitAndPushMain(version) {
  process.stdout.write(`\n▸ git: version commit on main, push\n`);
  if (readCommandOutput("git", ["status", "--porcelain"])) {
    execFileSync("git", ["commit", "-am", `release ${version}`], { cwd: root, stdio: "inherit" });
  }
  execFileSync("git", ["push"], { cwd: root, stdio: "inherit" });
  return readCommandOutput("git", ["rev-parse", "HEAD"]);
}

function publishReleaseBranch(version, sourceSha) {
  process.stdout.write(`\n▸ git: the packed package on ${RELEASE_BRANCH}, tag v${version}, push\n`);
  const commit = commitReleaseTree(root, version, sourceSha);
  pushRelease(root, version, commit);
}

const mainPackage = readJson(join(root, "package.json"));
const version = computeNextVersion(mainPackage.version, process.argv[2]);

checkGitState(version);
setVersionEverywhere(mainPackage.version, version);
runStep("install exactly what the lockfile says", "npm", ["ci", "--no-audit", "--no-fund"]);
runStep("build and test", "npm", ["test"]);
runStep("build the site", "npm", ["run", "build:site"]);
runStep("window binaries for every platform: download Neutralino, check each SHA-256", "node", ["scripts/fetch_neutralino.mjs", "--all"]);
checkPackedFiles();
publishReleaseBranch(version, commitAndPushMain(version));

process.stdout.write(`
✓ ${mainPackage.name}@${version} is on the ${RELEASE_BRANCH} branch. Anywhere:

  npx ${INSTALL_SPEC}
  npx ${INSTALL_SPEC.replace(`#${RELEASE_BRANCH}`, `#v${version}`)}   this version only
`);

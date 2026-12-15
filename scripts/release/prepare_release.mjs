// Prepare a release: one version everywhere, tests, the site, the verified window binaries,
// and a dry-run pack of every package. Publishing is left to you: the commands are printed.
//
//   scripts/publishFlow.sh            keep the current version
//   scripts/publishFlow.sh patch      or minor, major, or an exact 1.2.3

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const platformsDir = join(root, "desktop", "npm");
const neutralinoConfigPath = join(root, "desktop", "neutralino.config.json");

function runStep(title, command, args, options = {}) {
  process.stdout.write(`\n▸ ${title}\n`);
  return execFileSync(command, args, { cwd: root, stdio: options.capture ? "pipe" : "inherit", encoding: "utf8", ...options });
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function writeJson(path, value) {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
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

function checkGitState() {
  const branch = runStep("git: branch and working tree", "git", ["rev-parse", "--abbrev-ref", "HEAD"], { capture: true }).trim();
  if (branch !== "main") stopWithError(`on branch ${branch}: release from main`);
  const dirty = execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).trim();
  if (dirty) stopWithError(`uncommitted changes:\n${dirty}\ncommit or stash them first`);
  process.stdout.write("  main, clean\n");
}

/** Whether `name@version` is on the registry already: 404 means free. */
async function findPublishedVersion(name, version) {
  const response = await fetch(`https://registry.npmjs.org/${encodeURIComponent(name)}`);
  if (response.status === 404) return { exists: false, hasVersion: false };
  const body = await response.json();
  return { exists: true, hasVersion: Boolean(body.versions?.[version]) };
}

/** One version on the main package, each platform package, the window config, and the pins. */
function setVersionEverywhere(mainPackage, version, platformNames) {
  mainPackage.version = version;
  mainPackage.optionalDependencies = Object.fromEntries(platformNames.map((name) => [name, version]));
  writeJson(join(root, "package.json"), mainPackage);
  for (const dir of readdirSync(platformsDir)) {
    const path = join(platformsDir, dir, "package.json");
    const platformPackage = readJson(path);
    platformPackage.name = `${mainPackage.name}-${dir}`;
    platformPackage.version = version;
    writeJson(path, platformPackage);
  }
  const config = readJson(neutralinoConfigPath);
  config.version = version;
  writeJson(neutralinoConfigPath, config);
}

function listPackedFiles(directory) {
  const output = execFileSync("npm", ["pack", "--dry-run", "--json"], { cwd: directory, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const [packed] = JSON.parse(output);
  return packed;
}

function checkPackedFiles(packed) {
  const unwanted = packed.files.map((file) => file.path).filter((path) =>
    /_tests\.js$|\.map$|(^|\/)\.env|\.moontasks\/|node_modules\/|\.pem$|\.key$/.test(path));
  if (unwanted.length) stopWithError(`${packed.name} would ship files it should not:\n${unwanted.join("\n")}`);
}

const mainPackage = readJson(join(root, "package.json"));
const version = computeNextVersion(mainPackage.version, process.argv[2]);
const platformDirs = readdirSync(platformsDir).filter((dir) => existsSync(join(platformsDir, dir, "package.json")));
const platformNames = platformDirs.map((dir) => `${mainPackage.name}-${dir}`);

checkGitState();

process.stdout.write(`\n▸ npm registry: ${mainPackage.name}@${version}\n`);
for (const name of [mainPackage.name, ...platformNames]) {
  const published = await findPublishedVersion(name, version);
  if (published.hasVersion) stopWithError(`${name}@${version} is published already: pass patch, minor or major`);
  process.stdout.write(`  ${name}: ${published.exists ? "yours to update (check you own it)" : "free"}\n`);
}

setVersionEverywhere(mainPackage, version, platformNames);
process.stdout.write(`  version ${version} set on ${1 + platformNames.length} packages and the window config\n`);

runStep("install exactly what the lockfile says", "npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund"]);
runStep("build and test", "npm", ["test"]);
runStep("build the site", "npm", ["run", "build:site"]);
runStep("window binaries: download Neutralino, check each SHA-256", "node", ["scripts/fetch_neutralino.mjs", "--packages"]);

process.stdout.write("\n▸ what each package ships (npm pack --dry-run)\n");
const packedMain = listPackedFiles(root);
checkPackedFiles(packedMain);
process.stdout.write(`  ${packedMain.name}: ${packedMain.entryCount} files, ${(packedMain.size / 1024).toFixed(0)} kB\n`);
for (const dir of platformDirs) {
  const packed = listPackedFiles(join(platformsDir, dir));
  checkPackedFiles(packed);
  if (!packed.files.some((file) => file.path.startsWith("bin/"))) stopWithError(`${packed.name} has no binary in bin/`);
  process.stdout.write(`  ${packed.name}: ${packed.entryCount} files, ${(packed.size / 1024).toFixed(0)} kB\n`);
}

const publishPlatforms = platformDirs.map((dir) => `  (cd desktop/npm/${dir} && npm publish --access public)`).join("\n");
process.stdout.write(`
✓ ${mainPackage.name}@${version} is ready. To release it:

  git commit -am "release ${version}" && git tag v${version} && git push --follow-tags
  npm login
${publishPlatforms}
  npm publish --access public

The window packages go first: the main package pins them at ${version}.
Then try it anywhere: npx ${mainPackage.name}@${version}
`);

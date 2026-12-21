// The `release` branch: what `npx github:antoineMoPa/moontasks-lite#release` installs. Each
// commit holds the packed package - built dist, every window binary - with a package.json that
// has no scripts and no devDependencies, so npm installs it without building anything.
// The commit is made with a throwaway index, so main's working tree and index stay untouched.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const RELEASE_BRANCH = "release";
export const INSTALL_SPEC = `github:antoineMoPa/moontasks-lite#${RELEASE_BRANCH}`;

function runGit(root, args, env = {}) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "inherit"] }).trim();
}

/** The package as npm would publish it, unpacked in a new folder: `<folder>/package`. */
function unpackPackage(root) {
  const folder = mkdtempSync(join(tmpdir(), "moontasks-release-"));
  const [packed] = JSON.parse(execFileSync("npm", ["pack", "--json", "--ignore-scripts", "--pack-destination", folder], { cwd: root, encoding: "utf8" }));
  execFileSync("tar", ["-xzf", join(folder, packed.filename), "-C", folder]);
  rmSync(join(folder, packed.filename));
  return { folder, packageFolder: join(folder, "package") };
}

/** Drop what only building needs: npm would run `prepare` and install devDependencies on a git install. */
function stripBuildOnlyFields(packageFolder) {
  const path = join(packageFolder, "package.json");
  const manifest = JSON.parse(readFileSync(path, "utf8"));
  delete manifest.scripts;
  delete manifest.devDependencies;
  writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`);
}

/** The release branch's tip on origin, or "" before the first release. */
function fetchReleaseTip(root) {
  const line = runGit(root, ["ls-remote", "--heads", "origin", RELEASE_BRANCH]);
  if (!line) return "";
  runGit(root, ["fetch", "--quiet", "origin", RELEASE_BRANCH]);
  return line.split(/\s+/)[0];
}

/**
 * Commit the packed package on top of the release branch's tip and return the commit's sha.
 * Unchanged files - the window binaries, mostly - are the same blobs as before, so a release
 * only adds what changed.
 */
export function commitReleaseTree(root, version, sourceSha) {
  const { folder, packageFolder } = unpackPackage(root);
  try {
    stripBuildOnlyFields(packageFolder);
    const env = { GIT_INDEX_FILE: join(folder, "index"), GIT_WORK_TREE: packageFolder };
    runGit(root, ["add", "--all", "--force", "."], env);
    const tree = runGit(root, ["write-tree"], env);
    const parent = fetchReleaseTip(root);
    const message = `release ${version}\n\nBuilt from ${sourceSha} on main.`;
    return runGit(root, ["commit-tree", tree, ...(parent ? ["-p", parent] : []), "-m", message]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** Tag the release commit `v<version>`, then push it as the release branch and the tag. */
export function pushRelease(root, version, commit) {
  runGit(root, ["tag", "-a", `v${version}`, "-m", `release ${version}`, commit]);
  execFileSync("git", ["push", "origin", `${commit}:refs/heads/${RELEASE_BRANCH}`, `refs/tags/v${version}`], { cwd: root, stdio: "inherit" });
}

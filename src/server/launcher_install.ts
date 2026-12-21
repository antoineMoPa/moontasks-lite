// `moontasks-lite --install-launcher`: the entry the OS shows for the board, as classic moon's
// launchers.rs writes for Moontasks - a `Moontasks Lite.app` bundle on macOS, a `.desktop` file
// on Linux - with classic moontasks' icon. Each click runs launch.mjs in node, which starts
// `moontasks-lite --from-launcher` detached through the login shell (whose PATH finds the agents)
// and exits, so the next click runs it again: a board already served only opens a new window.
// macOS refuses a script as a bundle executable (-10669), so as in classic it is a link to a real
// binary - node - and the plist's NODE_OPTIONS has it import launch.mjs.

import { execFileSync } from "node:child_process";
import { accessSync, constants, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const LAUNCHER_NAME = "Moontasks Lite";
const BUNDLE_ID = "com.moontasks.lite.launcher";
const PROGRAM = "moontasks-lite";
/** What npx installs: the release branch on GitHub, as scripts/release/release_branch.mjs pushes it. */
export const INSTALL_SPEC = "github:antoineMoPa/moontasks-lite#release";
/** The ICNS types macOS reads PNG data under, with each one's pixel size (classic's ICNS_ENTRIES). */
const ICNS_ENTRIES: [string, number][] = [
  ["icp5", 32], ["ic11", 32], ["icp6", 64], ["ic12", 64], ["ic07", 128],
  ["ic08", 256], ["ic13", 256], ["ic09", 512], ["ic14", 512],
];
const LSREGISTER = "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";
/** The line of every file this writes, so only those are ever written over or removed. */
const WRITTEN_BY = "moontasks-lite --install-launcher";

/** What a click runs: node and the cli, or npx when this copy lives in npx's cache. */
export interface LauncherCommand {
  nodePath: string;
  args: string[];
}

function findHome(): string {
  return process.env.HOME || homedir();
}

function findPackageRoot(): string {
  return join(dirname(fileURLToPath(import.meta.url)), "..", "..");
}

/** `~/.moontasks/lite-last-repo`: the board the launcher opens. */
export function describeLastRepoPath(): string {
  return join(findHome(), ".moontasks", "lite-last-repo");
}

/** Boards in a temp folder (tests, scratch) and dev servers are not ones to open from the launcher. */
export function isRepoWorthRemembering(repoPath: string, env: NodeJS.ProcessEnv, tempDirs: string[]): boolean {
  if (env.MOONTASKS_LITE_DEV_TOKEN) return false;
  return !tempDirs.some((dir) => repoPath === dir || repoPath.startsWith(`${dir}${sep}`));
}

export function listTempDirs(): string[] {
  const dirs = [tmpdir(), "/tmp", "/private/tmp", "/var/folders", "/private/var/folders"];
  try {
    dirs.push(realpathSync(tmpdir()));
  } catch {
    // tmpdir itself is enough.
  }
  return dirs;
}

export function recordLastServedRepo(repoPath: string): void {
  let realPath = repoPath;
  try {
    realPath = realpathSync(repoPath);
  } catch {
    // A repo that is not there yet keeps the name it was given.
  }
  if (!isRepoWorthRemembering(realPath, process.env, listTempDirs())) return;
  try {
    mkdirSync(dirname(describeLastRepoPath()), { recursive: true });
    writeFileSync(describeLastRepoPath(), `${repoPath}\n`);
  } catch {
    // The launcher then opens the board it was installed from.
  }
}

/** The board a click opens: the last one served, while it still exists, else `fallback`. */
export function readLauncherRepo(fallback: string | null): string | null {
  try {
    const last = readFileSync(describeLastRepoPath(), "utf8").trim();
    if (last && existsSync(last)) return last;
  } catch {
    // None served yet.
  }
  return fallback;
}

/**
 * npx's cache (`.../_npx/<hash>/...`) is pruned, so a launcher pointing into it would break:
 * it runs `npx --yes github:antoineMoPa/moontasks-lite#release` then, which also picks up each new release. An installed copy runs its own cli.js.
 */
export function describeLauncherCommand(nodePath: string, cliPath: string, fallbackRepo: string): LauncherCommand {
  const tail = ["--from-launcher", "--repo-fallback", fallbackRepo];
  if (cliPath.split(/[\\/]/).includes("_npx")) {
    return { nodePath, args: [join(dirname(nodePath), "npx"), "--yes", INSTALL_SPEC, ...tail] };
  }
  return { nodePath, args: [cliPath, ...tail] };
}

function quoteForShell(word: string): string {
  return `'${word.replaceAll("'", `'\\''`)}'`;
}

/** What the login shell runs: the server, with node's folder first on PATH. */
export function describeLoginShellCommand(command: LauncherCommand): string {
  return `PATH=${quoteForShell(dirname(command.nodePath))}:"$PATH" exec ${[command.nodePath, ...command.args].map(quoteForShell).join(" ")}`;
}

/** launch.mjs: start the server detached in the login shell, then exit. */
export function describeLaunchModule(command: LauncherCommand, logPath: string): string {
  return `// Written by ${WRITTEN_BY}; node runs it on each click.
import { spawn } from "node:child_process";
import { openSync } from "node:fs";
import { homedir } from "node:os";
// The bundle's NODE_OPTIONS imports this file: the board's own node processes must not.
delete process.env.NODE_OPTIONS;
const log = openSync(${JSON.stringify(logPath)}, "a");
spawn(process.env.SHELL || "/bin/sh", ["-lc", ${JSON.stringify(describeLoginShellCommand(command))}], {
  cwd: process.env.HOME || homedir(),
  detached: true,
  stdio: ["ignore", log, log],
}).unref();
process.exit(0);
`;
}

export function describeInfoPlist(version: string, launchModule: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- Written by ${WRITTEN_BY} -->
<plist version="1.0">
<dict>
	<key>CFBundleName</key>
	<string>${LAUNCHER_NAME}</string>
	<key>CFBundleDisplayName</key>
	<string>${LAUNCHER_NAME}</string>
	<key>CFBundleExecutable</key>
	<string>${PROGRAM}</string>
	<key>CFBundleIdentifier</key>
	<string>${BUNDLE_ID}</string>
	<key>CFBundleIconFile</key>
	<string>${PROGRAM}.icns</string>
	<key>CFBundlePackageType</key>
	<string>APPL</string>
	<key>CFBundleShortVersionString</key>
	<string>${version}</string>
	<key>CFBundleVersion</key>
	<string>${version}</string>
	<key>LSMinimumSystemVersion</key>
	<string>11.0</string>
	<key>LSUIElement</key>
	<true/>
	<key>LSEnvironment</key>
	<dict>
		<key>NODE_OPTIONS</key>
		<string>--import "${launchModule}"</string>
	</dict>
</dict>
</plist>
`;
}

/** An .icns: magic, total length, then one length-prefixed PNG entry per size. */
export function buildIcns(readPng: (size: number) => Buffer): Buffer {
  const entries = ICNS_ENTRIES.map(([type, size]) => {
    const png = readPng(size);
    const head = Buffer.alloc(8);
    head.write(type, 0, "latin1");
    head.writeUInt32BE(png.length + 8, 4);
    return Buffer.concat([head, png]);
  });
  const body = Buffer.concat(entries);
  const head = Buffer.alloc(8);
  head.write("icns", 0, "latin1");
  head.writeUInt32BE(body.length + 8, 4);
  return Buffer.concat([head, body]);
}

function readIconPng(size: number): Buffer {
  return readFileSync(join(findPackageRoot(), "desktop", "icons", `moontasks-${size}.png`));
}

function readPackageVersion(): string {
  return (JSON.parse(readFileSync(join(findPackageRoot(), "package.json"), "utf8")) as { version: string }).version;
}

function describeLogPath(): string {
  return join(findHome(), ".moontasks", "lite-launcher.log");
}

/** `/Applications` when this account can write it, else `~/Applications` (classic's order). */
function listApplicationsDirs(): string[] {
  return ["/Applications", join(findHome(), "Applications")];
}

function isWritable(dir: string): boolean {
  try {
    accessSync(dir, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function isOurFile(path: string): boolean {
  try {
    return readFileSync(path, "utf8").includes(WRITTEN_BY);
  } catch {
    return false;
  }
}

/** Write the launcher for this machine; returns where it landed. */
export function installLauncher(fallbackRepo: string): string {
  const cliPath = join(findPackageRoot(), "dist", "server", "cli.js");
  const command = describeLauncherCommand(process.execPath, cliPath, fallbackRepo);
  mkdirSync(dirname(describeLogPath()), { recursive: true });
  const launchModule = describeLaunchModule(command, describeLogPath());
  if (process.platform === "darwin") return installMacBundle(launchModule);
  if (process.platform === "linux") return installLinuxEntry(launchModule);
  throw new Error("--install-launcher writes launchers for macOS and Linux only");
}

function installMacBundle(launchModule: string): string {
  const dir = listApplicationsDirs().find((candidate) => {
    mkdirSync(candidate, { recursive: true });
    return isWritable(candidate);
  });
  if (!dir) throw new Error(`none of ${listApplicationsDirs().join(" or ")} can be written`);
  const bundle = join(dir, `${LAUNCHER_NAME}.app`);
  const plist = join(bundle, "Contents", "Info.plist");
  if (existsSync(bundle) && !isOurFile(plist)) throw new Error(`${bundle} already exists and is not a moontasks-lite launcher; move it aside first`);
  mkdirSync(join(bundle, "Contents", "MacOS"), { recursive: true });
  mkdirSync(join(bundle, "Contents", "Resources"), { recursive: true });
  const launchPath = join(bundle, "Contents", "Resources", "launch.mjs");
  writeFileSync(launchPath, launchModule);
  writeFileSync(plist, describeInfoPlist(readPackageVersion(), launchPath));
  writeFileSync(join(bundle, "Contents", "Resources", `${PROGRAM}.icns`), buildIcns(readIconPng));
  const executable = join(bundle, "Contents", "MacOS", PROGRAM);
  if (existsSync(executable) || isLink(executable)) rmSync(executable, { force: true });
  symlinkSync(process.execPath, executable);
  // Finder caches the icon against the bundle's mtime; Launch Services may hold an old plist.
  runQuietly("touch", [bundle]);
  runQuietly(LSREGISTER, ["-f", bundle]);
  for (const other of listApplicationsDirs()) {
    const stale = join(other, `${LAUNCHER_NAME}.app`);
    if (stale !== bundle && isOurFile(join(stale, "Contents", "Info.plist"))) rmSync(stale, { recursive: true, force: true });
  }
  return bundle;
}

function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

function describeLinuxPaths(): { script: string; entry: string; icon: string; applications: string } {
  const data = join(findHome(), ".local", "share");
  return {
    script: join(data, PROGRAM, "launch.mjs"),
    entry: join(data, "applications", `${PROGRAM}.desktop`),
    icon: join(data, "icons", "hicolor", "256x256", "apps", `${PROGRAM}.png`),
    applications: join(data, "applications"),
  };
}

function installLinuxEntry(launchModule: string): string {
  const paths = describeLinuxPaths();
  if (existsSync(paths.entry) && !isOurFile(paths.entry)) throw new Error(`${paths.entry} already exists and is not a moontasks-lite launcher`);
  for (const path of [paths.script, paths.entry, paths.icon]) mkdirSync(dirname(path), { recursive: true });
  writeFileSync(paths.script, launchModule);
  writeFileSync(paths.icon, readIconPng(256));
  writeFileSync(paths.entry, `[Desktop Entry]
# Written by ${WRITTEN_BY}
Type=Application
Name=${LAUNCHER_NAME}
Comment=The moontasks board
Exec="${process.execPath}" "${paths.script}"
Icon=${PROGRAM}
Terminal=false
Categories=Development;
`);
  runQuietly("update-desktop-database", [paths.applications]);
  return paths.entry;
}

/** Remove every launcher this wrote; returns what went. */
export function uninstallLauncher(): string[] {
  const removed: string[] = [];
  if (process.platform === "darwin") {
    for (const dir of listApplicationsDirs()) {
      const bundle = join(dir, `${LAUNCHER_NAME}.app`);
      if (!isOurFile(join(bundle, "Contents", "Info.plist"))) continue;
      runQuietly(LSREGISTER, ["-u", bundle]);
      rmSync(bundle, { recursive: true, force: true });
      removed.push(bundle);
    }
  } else if (process.platform === "linux") {
    const paths = describeLinuxPaths();
    if (isOurFile(paths.entry)) {
      for (const path of [paths.entry, paths.script, paths.icon]) {
        if (existsSync(path)) {
          rmSync(path, { force: true });
          removed.push(path);
        }
      }
      runQuietly("update-desktop-database", [paths.applications]);
    }
  }
  return removed;
}

function runQuietly(file: string, args: string[]): void {
  try {
    execFileSync(file, args, { stdio: "ignore" });
  } catch {
    // Only a cache refresh: the launcher works without it.
  }
}

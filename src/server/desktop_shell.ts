// The board's own window: Neutralino's prebuilt binary (no compile, no Rust), so ⌘W, ⌘N and ⌘Q
// belong to the board. It opens dist/desktop/bootstrap, which sets the menu (Edit, Quit, Reload)
// and then loads the board's URL. Without a binary for this machine, or when it dies at once,
// the browser opens instead.

import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import open from "open";

/** A window that exits within this long failed to start: the browser takes over. */
const EARLY_EXIT_MS = 1500;
/** Neutralino's release file for each `${platform}-${arch}` npm package. */
const NEUTRALINO_BINARIES: Record<string, string> = {
  "darwin-arm64": "neutralino-mac_arm64",
  "darwin-x64": "neutralino-mac_x64",
  "linux-x64": "neutralino-linux_x64",
  "linux-arm64": "neutralino-linux_arm64",
  "win32-x64": "neutralino-win_x64.exe",
};

export interface ShellLookup {
  env: NodeJS.ProcessEnv;
  /** The package root: dist/server/../.. */
  packageRoot: string;
  platform: string;
  arch: string;
  resolvePackageFile(request: string): string | null;
}

/** esbuild-style optional package for this machine: moontasks-lite-darwin-arm64, ... */
export function describeShellPackageName(platform: string, arch: string): string {
  return `moontasks-lite-${platform}-${arch}`;
}

export function describeNeutralinoBinaryName(platform: string, arch: string): string | null {
  return NEUTRALINO_BINARIES[`${platform}-${arch}`] ?? null;
}

/** MOONTASKS_LITE_SHELL, then desktop/bin (`npm run fetch:neutralino`), then the platform package. */
export function findShellBinary(lookup: ShellLookup): string | null {
  const fromEnv = lookup.env.MOONTASKS_LITE_SHELL;
  if (fromEnv) return existsSync(fromEnv) ? fromEnv : null;
  const name = describeNeutralinoBinaryName(lookup.platform, lookup.arch);
  if (!name) return null;
  const fetched = join(lookup.packageRoot, "desktop", "bin", name);
  if (existsSync(fetched)) return fetched;
  const manifest = lookup.resolvePackageFile(`${describeShellPackageName(lookup.platform, lookup.arch)}/package.json`);
  const packaged = manifest ? join(dirname(manifest), "bin", name) : null;
  return packaged && existsSync(packaged) ? packaged : null;
}

export function describeThisMachineShellLookup(): ShellLookup {
  const require = createRequire(import.meta.url);
  return {
    env: process.env,
    packageRoot: findPackageRoot(),
    platform: process.platform,
    arch: process.arch,
    resolvePackageFile: (request) => {
      try {
        return require.resolve(request);
      } catch {
        return null;
      }
    },
  };
}

function findPackageRoot(): string {
  return join(dirname(fileURLToPath(import.meta.url)), "..", "..");
}

/** The arguments that open the bootstrap page, which then loads `url`. */
export function describeShellArguments(desktopDir: string, url: string, inspector: boolean): string[] {
  const args = ["--load-dir-res", `--path=${desktopDir}`, `--lite-url=${url}`];
  if (inspector) args.push("--window-enable-inspector=true");
  return args;
}

export interface BoardWindowOptions {
  /** --browser: skip the window. */
  forceBrowser: boolean;
  /** The window closed, with its exit code. */
  onShellExit(code: number | null): void;
}

const openWindows = new Set<ChildProcess>();
let onLastWindowClosed: () => void = () => {};

/** What happens once every window this server opened has closed: the server quits. */
export function setLastWindowClosedHandler(handler: () => void): void {
  onLastWindowClosed = handler;
}

/** Open the board in a window when there is a binary, else in the browser. Returns the window process. */
export async function openBoardWindow(url: string, options: BoardWindowOptions): Promise<ChildProcess | null> {
  const binary = options.forceBrowser ? null : findShellBinary(describeThisMachineShellLookup());
  const shell = binary ? await startShellOrNull(binary, url) : null;
  if (shell) {
    openWindows.add(shell);
    shell.on("exit", (code) => {
      openWindows.delete(shell);
      options.onShellExit(code);
      if (!openWindows.size) onLastWindowClosed();
    });
  } else await open(url).catch(() => undefined);
  return shell;
}

export function closeAllBoardWindows(): void {
  for (const shell of openWindows) shell.kill();
}

/** Start the window; null when it cannot spawn or exits within EARLY_EXIT_MS. */
function startShellOrNull(binary: string, url: string): Promise<ChildProcess | null> {
  const desktopDir = join(findPackageRoot(), "dist", "desktop");
  const inspector = Boolean(process.env.MOONTASKS_LITE_SHELL_INSPECTOR);
  return new Promise((settle) => {
    const child = spawn(binary, describeShellArguments(desktopDir, url, inspector), { stdio: ["ignore", "ignore", "inherit"] });
    const timer = setTimeout(() => {
      child.off("exit", reportEarlyExit);
      settle(child);
    }, EARLY_EXIT_MS);
    const reportEarlyExit = (code: number | null) => {
      clearTimeout(timer);
      process.stderr.write(`moontasks-lite: the window exited at once (${code ?? "signal"}), opening the browser\n`);
      settle(null);
    };
    child.once("error", (error) => {
      clearTimeout(timer);
      process.stderr.write(`moontasks-lite: could not start ${binary}: ${error.message}, opening the browser\n`);
      settle(null);
    });
    child.once("exit", reportEarlyExit);
  });
}

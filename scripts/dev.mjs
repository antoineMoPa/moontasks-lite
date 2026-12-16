// `npm run dev`: rebuild on save and keep the board open.
// - tsc --watch recompiles the server; node --watch restarts it (agents started in dev end then).
// - esbuild watches the browser code; the server tells open pages to reload.
// - One token for the whole session, so restarts do not sign the page out.
// Extra arguments go to the server: `npm run dev -- --repo ~/prog/x --port 5000`.
// `npm run desktop` (--desktop): the same, in the Neutralino window instead of the browser. It uses
// the window `moontasks-lite` would find; with none, it downloads Neutralino's prebuilt binary
// once (no compile). Browser rebuilds reload the page in the window too.

import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, watch } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { context } from "esbuild";
import { buildDesktopFiles } from "./build_desktop.mjs";
import open from "open";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "dist", "browser");
const require = createRequire(import.meta.url);
const token = randomBytes(24).toString("base64url");
const desktop = process.argv.includes("--desktop");
const serverArgs = process.argv.slice(2).filter((arg) => arg !== "--desktop");
const portIndex = serverArgs.indexOf("--port");
const port = portIndex >= 0 ? Number(serverArgs[portIndex + 1]) : 4790;
if (portIndex < 0) serverArgs.push("--port", String(port));

function copyStaticBrowserFiles() {
  copyFileSync(join(root, "src/browser/index.html"), join(out, "index.html"));
  copyFileSync(join(root, "src/browser/review/review.html"), join(out, "review.html"));
  copyFileSync(join(root, "src/browser/styles.css"), join(out, "styles.css"));
  for (const icon of ["favicon-32.png", "favicon-128.png", "logo-256.png"]) copyFileSync(join(root, "src/browser", icon), join(out, icon));
}

function runChild(command, args, env = {}) {
  const child = spawn(command, args, { cwd: root, stdio: "inherit", env: { ...process.env, ...env } });
  child.on("exit", (code) => code && process.exit(code));
  return child;
}

mkdirSync(out, { recursive: true });
copyStaticBrowserFiles();
copyFileSync(require.resolve("@wterm/ghostty/ghostty-vt.wasm"), join(out, "ghostty-vt.wasm"));
watch(join(root, "src/browser"), { recursive: true }, (_event, file) => {
  if (file?.endsWith(".html") || file === "styles.css") copyStaticBrowserFiles();
});

const browserBuild = await context({
  entryPoints: { app: join(root, "src/browser/main.ts"), review: join(root, "src/browser/review/review_main.ts") },
  bundle: true,
  format: "esm",
  target: "es2022",
  sourcemap: true,
  outdir: out,
  logLevel: "info",
});
await browserBuild.watch();

// One full compile first, so the server starts on current code.
await new Promise((done) => runChild("npx", ["tsc", "-p", "tsconfig.json"]).on("exit", done));
const children = [
  runChild("npx", ["tsc", "-p", "tsconfig.json", "--watch", "--preserveWatchOutput"]),
  runChild(
    process.execPath,
    ["--watch-path=dist/server", "--watch-path=dist/store", "--watch-path=dist/agents", "--watch-path=dist/watcher",
      "dist/server/cli.js", ...serverArgs.filter((arg) => arg !== "--no-open"), "--no-open"],
    { MOONTASKS_LITE_DEV_TOKEN: token },
  ),
];

const url = `http://127.0.0.1:${port}/?t=${token}`;
const desktopRoot = join(root, "desktop");
let shell = null;
let fetching = null;

/** dist/desktop (config + bootstrap page), then the window on the dev URL, with the inspector. */
async function launchShell(binary) {
  await buildDesktopFiles(root);
  const { describeShellArguments } = await import("../dist/server/desktop_shell.js");
  shell?.kill();
  shell = spawn(binary, describeShellArguments(join(root, "dist", "desktop"), url, true), { stdio: "inherit" });
}

/** The window `moontasks-lite` would use; without one, a one-time download (no compile). */
async function openShellOrFetchIt() {
  const { findShellBinary, describeThisMachineShellLookup } = await import("../dist/server/desktop_shell.js");
  const binary = findShellBinary(describeThisMachineShellLookup());
  if (binary) return launchShell(binary);
  process.stdout.write("moontasks-lite desktop: no window binary yet, downloading Neutralino once (checksum-verified, no compile); later starts reuse it\n");
  fetching = spawn(process.execPath, [join(root, "scripts", "fetch_neutralino.mjs")], { cwd: root, stdio: "inherit" });
  fetching.on("exit", (code) => {
    fetching = null;
    const fetched = findShellBinary(describeThisMachineShellLookup());
    if (code === 0 && fetched) void launchShell(fetched);
    else process.stdout.write(`moontasks-lite desktop: no window, open ${url} in a browser\n`);
  });
}

const SHELL_WATCH_DEBOUNCE_MS = 800;
const SHELL_RELAUNCH_GAP_MS = 3000;
/** Folders and files whose content shapes the window, and whether a change needs a relaunch. */
const SHELL_WATCHED = [
  { path: join(desktopRoot, "neutralino.config.json"), relaunch: true },
  { path: join(desktopRoot, "bootstrap"), relaunch: true },
  // The bootstrap script only runs at window start: rebuild it, keep the open window.
  { path: join(root, "src", "browser", "desktop"), relaunch: false },
];

/** Dotfiles, editor swap and backup files, and macOS's own files never count. */
function isIgnoredWatchName(name) {
  return name.startsWith(".") || name.endsWith("~") || /\.(swp|swx|tmp|bak|orig)$/.test(name) || /^#.*#$/.test(name) || name === "4913";
}

/** Path -> content hash of every watched file, so saves that change nothing do nothing. */
function hashShellFiles() {
  const hashes = new Map();
  const hashOne = (path) => hashes.set(path, createHash("sha256").update(readFileSync(path)).digest("hex"));
  for (const { path } of SHELL_WATCHED) {
    if (!existsSync(path)) continue;
    if (!statSync(path).isDirectory()) hashOne(path);
    else for (const name of readdirSync(path)) {
      const file = join(path, name);
      if (!isIgnoredWatchName(name) && statSync(file).isFile()) hashOne(file);
    }
  }
  return hashes;
}

function listChangedFiles(before, after) {
  const paths = new Set([...before.keys(), ...after.keys()]);
  return [...paths].filter((path) => before.get(path) !== after.get(path));
}

/**
 * The window's config and bootstrap page relaunch it, at most once per SHELL_RELAUNCH_GAP_MS and
 * only when a file's content changed: macOS sends several events per save, and some for metadata.
 * Board TS and CSS never relaunch it: the page reloads on its own.
 */
function watchShellFiles() {
  let hashes = hashShellFiles();
  let timer = null;
  let lastRelaunchAt = 0;
  const settleChanges = () => {
    const next = hashShellFiles();
    const changed = listChangedFiles(hashes, next);
    hashes = next;
    if (changed.length === 0 || !shell) return;
    const needsRelaunch = changed.some((path) => SHELL_WATCHED.some((entry) => entry.relaunch && (path === entry.path || path.startsWith(`${entry.path}/`))));
    if (!needsRelaunch) {
      void buildDesktopFiles(root).then(() => process.stdout.write("moontasks-lite desktop: bootstrap rebuilt; the next window start uses it, the open one stays\n"));
      return;
    }
    const wait = lastRelaunchAt + SHELL_RELAUNCH_GAP_MS - Date.now();
    if (wait > 0) {
      timer = setTimeout(settleChanges, wait);
      hashes = new Map([...hashes].filter(([path]) => !changed.includes(path)));
      return;
    }
    lastRelaunchAt = Date.now();
    process.stdout.write(`moontasks-lite desktop: ${changed.map((path) => path.slice(root.length + 1)).join(", ")} changed, relaunching the window\n`);
    void launchShell(shell.spawnfile);
  };
  const queueCheck = (_event, name) => {
    if (name && isIgnoredWatchName(String(name).split("/").pop())) return;
    clearTimeout(timer);
    timer = setTimeout(settleChanges, SHELL_WATCH_DEBOUNCE_MS);
  };
  for (const { path } of SHELL_WATCHED) if (existsSync(path)) watch(path, queueCheck);
}

setTimeout(() => {
  process.stdout.write(`\nmoontasks-lite dev: ${url}\n\n`);
  if (serverArgs.includes("--no-open")) return;
  if (desktop) {
    void openShellOrFetchIt();
    watchShellFiles();
  } else void open(url).catch(() => undefined);
}, 1500);

const stopAll = () => {
  shell?.kill();
  fetching?.kill();
  for (const child of children) child.kill();
  void browserBuild.dispose();
  process.exit(0);
};
process.on("SIGINT", stopAll);
process.on("SIGTERM", stopAll);

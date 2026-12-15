// The desktop window's first page, served by Neutralino itself. It sets the menu bar, then loads
// the board (`--lite-url`). Only this page and the board's server reach Neutralino's API: the
// token is one-time and neutralino.config.json allows window.setMainMenu and app.exit only.
// The board's page never sees it.
//
// Closing: Neutralino's exitProcessOnClose crashes on macOS (a crash report on every close), so
// it is off. This page hands the window's port and token to the board's server, which answers
// `windowClose` with `app.exit`. If that fails, this page stays and answers it itself.
//
// The menu leaves ⌘W, ⌘T, ⌘N, ⌘K, ⌘P, ⌘F and ⌘1-9 to the page. Its items are native actions
// (copy:, terminate:, reload:, ...), so they keep working after this page is gone.

import { app, events, init, window as neutralinoWindow, type WindowMenu } from "@neutralinojs/lib";

const BOARD_MENU: WindowMenu = [
  { id: "app", text: "moontasks-lite", menuItems: [
    { id: "hide", text: "Hide moontasks-lite", action: "hide:", shortcut: "h" },
    { id: "quit", text: "Quit moontasks-lite", action: "terminate:", shortcut: "q" },
  ] },
  { id: "edit", text: "Edit", menuItems: [
    { id: "undo", text: "Undo", action: "undo:", shortcut: "z" },
    { id: "redo", text: "Redo", action: "redo:", shortcut: "Z" },
    { id: "cut", text: "Cut", action: "cut:", shortcut: "x" },
    { id: "copy", text: "Copy", action: "copy:", shortcut: "c" },
    { id: "paste", text: "Paste", action: "paste:", shortcut: "v" },
    { id: "selectAll", text: "Select All", action: "selectAll:", shortcut: "a" },
  ] },
  { id: "view", text: "View", menuItems: [{ id: "reload", text: "Reload", action: "reload:", shortcut: "r" }] },
  { id: "window", text: "Window", menuItems: [{ id: "minimize", text: "Minimize", action: "performMiniaturize:", shortcut: "m" }] },
];

/** `--lite-url=http://127.0.0.1:PORT/?t=TOKEN`, and only a local http address. */
export function readBoardUrlFromArgs(args: readonly string[]): string | null {
  const url = args.find((arg) => arg.startsWith("--lite-url="))?.slice("--lite-url=".length) ?? "";
  return /^http:\/\/(127\.0\.0\.1|localhost):\d+\//.test(url) ? url : null;
}

/** POST /api/desktop/attach?t=… on the board's server: it quits this window when it closes. */
async function attachWindowToBoardServer(boardUrl: string): Promise<boolean> {
  const board = new URL(boardUrl);
  const attach = new URL("/api/desktop/attach", board);
  attach.searchParams.set("t", board.searchParams.get("t") ?? "");
  const token = window.NL_TOKEN || sessionStorage.getItem("NL_TOKEN") || "";
  try {
    // text/plain keeps it a simple request: no preflight to the board's server.
    const response = await fetch(attach, { method: "POST", body: JSON.stringify({ port: window.NL_PORT, token }) });
    return response.ok;
  } catch {
    return false;
  }
}

async function setMenuThenOpenBoard(): Promise<void> {
  // A failed menu leaves copy/paste keys dead, but the board still opens.
  await neutralinoWindow.setMainMenu(BOARD_MENU).catch(() => undefined);
  const url = readBoardUrlFromArgs(window.NL_ARGS ?? []);
  if (!url) {
    document.body.textContent = "moontasks-lite: start this window with --lite-url=http://127.0.0.1:PORT/?t=TOKEN";
    return;
  }
  if (await attachWindowToBoardServer(url)) location.replace(url);
  else document.body.textContent = `moontasks-lite: the board's server did not answer. Open ${url.replace(/\?.*/, "")} in a browser.`;
}

init();
// Until the board's server attaches, and for good if it never does, this page quits the window.
void events.on("windowClose", () => void app.exit(0));
void events.on("ready", () => void setMenuThenOpenBoard());

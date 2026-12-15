// The desktop window's first page, served by Neutralino itself. It sets the menu bar, then loads
// the board (`--lite-url`). Only this page can reach Neutralino's API: the token is one-time and
// neutralino.config.json allows nothing but window.setMainMenu. The board never sees it.
//
// The menu leaves ⌘W, ⌘T, ⌘N, ⌘K, ⌘P, ⌘F and ⌘1-9 to the page. Its items are native actions
// (copy:, terminate:, reload:, ...), so they keep working after this page is gone.

import { events, init, window as neutralinoWindow, type WindowMenu } from "@neutralinojs/lib";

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

async function setMenuThenOpenBoard(): Promise<void> {
  // A failed menu leaves copy/paste keys dead, but the board still opens.
  await neutralinoWindow.setMainMenu(BOARD_MENU).catch(() => undefined);
  const url = readBoardUrlFromArgs(window.NL_ARGS ?? []);
  if (url) location.replace(url);
  else document.body.textContent = "moontasks-lite: start this window with --lite-url=http://127.0.0.1:PORT/?t=TOKEN";
}

init();
void events.on("ready", () => void setMenuThenOpenBoard());

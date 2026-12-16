// Window › Restart (classic moon's Restart): a fresh server on the code installed now. In the
// desktop window the new server opens its own window and the old one closes with its server; in
// a browser the page goes to the new server's URL.

import { showError } from "./dom_helpers.js";
import { isInDesktopWindow } from "./desktop_window.js";

export async function restartBoardServer(): Promise<void> {
  const inWindow = isInDesktopWindow();
  try {
    const response = await fetch("/api/server/restart", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ window: inWindow }),
    });
    const value = (await response.json().catch(() => ({}))) as { url?: string; error?: string };
    if (value.error === "no such route") throw new Error("this server is too old to restart itself: run `moontasks-lite restart` in a shell in this repo");
    if (!response.ok || !value.url) throw new Error(value.error ?? `restart failed (${response.status})`);
    if (!inWindow) window.location.href = value.url;
  } catch (failure) {
    showError(failure);
  }
}

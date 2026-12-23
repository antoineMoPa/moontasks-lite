// In the desktop window (Neutralino adds "moontasks-lite-desktop" to the user agent), the page
// has no popups: new windows and links to other sites go through the server, which opens another
// window or the system browser. ⌘N opens another window. In a browser this does nothing.

import { showError } from "./dom_helpers.js";

const DESKTOP_MARK = "moontasks-lite-desktop";

export function isInDesktopWindow(): boolean {
  return navigator.userAgent.includes(DESKTOP_MARK);
}

export function installDesktopWindow(): void {
  if (!isInDesktopWindow()) return;
  window.open = (url?: string | URL) => {
    if (url) askServerToOpen(new URL(String(url), location.href).href);
    return null;
  };
  // A card's links stop the click's propagation (it would open the task's pane), so the router
  // listens on the link itself: added now, it runs after lite's own handlers (review tabs, web
  // panes), which keep theirs by preventing the default.
  document.addEventListener("click", attachLinkRouterToClickedLink, true);
  window.addEventListener("keydown", (event) => {
    if (event.metaKey && !event.altKey && !event.ctrlKey && !event.shiftKey && event.code === "KeyN") {
      event.preventDefault();
      event.stopPropagation();
      openNewBoardWindow();
    }
  }, true);
}

/** Another window on this board: a desktop window through the server, a browser tab otherwise. */
export function openNewBoardWindow(): void {
  if (isInDesktopWindow()) void fetch("/api/desktop/new-window", { method: "POST" });
  else window.open("/", "_blank");
}

function attachLinkRouterToClickedLink(event: MouseEvent): void {
  const link = (event.target as Element | null)?.closest?.("a[href]");
  if (link instanceof HTMLAnchorElement) link.addEventListener("click", (linkEvent) => routeLinkClick(linkEvent, link), { once: true });
}

/** A link that would leave this page's window: a new tab, or another site. */
function routeLinkClick(event: MouseEvent, link: HTMLAnchorElement): void {
  if (event.defaultPrevented || event.button !== 0) return;
  const url = new URL(link.href, location.href);
  const leaves = link.target === "_blank" || event.metaKey || url.origin !== location.origin;
  if (!leaves || url.protocol === "javascript:") return;
  event.preventDefault();
  askServerToOpen(url.href);
}

function askServerToOpen(url: string): void {
  void fetch("/api/desktop/open", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ url }),
  }).then(async (response) => {
    if (!response.ok) throw new Error(((await response.json()) as { error?: string }).error ?? "could not open the link");
  }).catch(showError);
}

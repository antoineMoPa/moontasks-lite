// Small DOM helpers shared by the views.

import { postMessage } from "./messages/message_toasts.js";

type Child = Node | string | null | undefined | false;

export function createElement<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attributes: Record<string, string> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (name === "class") element.className = value;
    else element.setAttribute(name, value);
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    element.append(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return element;
}

/**
 * Edit an element's text where it stands: it wraps over as many lines as it needs. Enter or a
 * lasting blur commits, Escape cancels. Clicks and drags inside it stay in it, so selecting text
 * neither opens the card's pane nor drags the card.
 */
export function editTextInPlace(
  element: HTMLElement,
  initial: string,
  onCommit: (value: string) => void,
): void {
  if (element.isContentEditable) return;
  const draggable = element.closest<HTMLElement>("[draggable=true]");
  draggable?.setAttribute("draggable", "false");
  element.textContent = initial;
  element.contentEditable = "plaintext-only";
  element.spellcheck = false;
  element.classList.add("inline-edit");
  element.focus();
  selectAllTextOf(element);
  const keepEventInside = (event: Event) => event.stopPropagation();
  const insideEvents = ["click", "dblclick", "mousedown", "pointerdown", "dragstart", "contextmenu"] as const;
  for (const name of insideEvents) element.addEventListener(name, keepEventInside);
  let done = false;
  const finish = (commit: boolean) => {
    if (done) return;
    done = true;
    const value = (element.textContent ?? "").replace(/\s+/g, " ").trim();
    for (const name of insideEvents) element.removeEventListener(name, keepEventInside);
    element.removeEventListener("keydown", onKey);
    element.removeAttribute("contenteditable");
    element.classList.remove("inline-edit");
    draggable?.setAttribute("draggable", "true");
    window.getSelection()?.removeAllRanges();
    const committed = commit && value !== "" && value !== initial;
    element.textContent = committed ? value : initial;
    if (committed) onCommit(value);
  };
  const onKey = (event: KeyboardEvent) => {
    event.stopPropagation();
    if (event.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      finish(true);
    }
    if (event.key === "Escape") {
      event.preventDefault();
      finish(false);
    }
  };
  element.addEventListener("keydown", onKey);
  // A redraw that moves the element blurs it and hands focus back right away: only a blur that lasts ends the edit.
  element.addEventListener("blur", () => setTimeout(() => {
    if (document.activeElement !== element) finish(true);
  }));
}

function selectAllTextOf(element: HTMLElement): void {
  const range = document.createRange();
  range.selectNodeContents(element);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

/** A small menu under `anchor`; a click anywhere else closes it. */
/** A menu's row: its label, what it does, and what hovering it says. */
export type MenuItem = [label: string, action: () => void, hover?: string];

export function showMenu(anchor: HTMLElement, items: MenuItem[]): void {
  document.querySelector(".menu")?.remove();
  const menu = createElement("div", { class: "menu" });
  for (const [label, action, hover] of items) {
    const item = createElement("button", { class: "menu-item", ...(hover ? { title: hover } : {}) }, label);
    item.addEventListener("click", (event) => {
      event.stopPropagation();
      menu.remove();
      action();
    });
    menu.append(item);
  }
  const rect = anchor.getBoundingClientRect();
  menu.style.left = `${rect.left}px`;
  menu.style.top = `${rect.bottom + 4}px`;
  document.body.append(menu);
  setTimeout(() => document.addEventListener("click", () => menu.remove(), { once: true }));
}

/** A failure: a red-striped toast, written in the message buffer (classic moon's ToastKind::Error). */
export function showError(error: unknown): void {
  postMessage("error", error instanceof Error ? error.message : String(error));
}

/** A note: a teal-striped toast, written in the message buffer (classic moon's ToastKind::Info). */
export function showNote(text: string): void {
  postMessage("info", text);
}

/** The issue id a tracker URL names: `BM-3343`, `moon#12`, or the URL's last part. */
export function describeTrackerId(url: string): string {
  const jiraLike = /\/([A-Z][A-Z0-9]+-\d+)(?:\/|$)/.exec(url);
  if (jiraLike?.[1]) return jiraLike[1];
  const github = /\/([^/]+)\/(?:issues|pull|-\/issues)\/(\d+)/.exec(url);
  if (github?.[1] && github[2]) return `${github[1]}#${github[2]}`;
  return url.replace(/\/$/, "").split("/").pop() ?? url;
}

// Classic moon's toasts (src/native/app/draw.rs draw_toasts): bottom-left, above the status bar,
// a stripe down the left (teal for a note, red for a failure), a × to put one away, 6 s each.
// A repeated text refreshes the toast already up rather than stacking a copy; the log records
// every posting.

import { recordMessage, type MessageKind } from "./message_log.js";
import "./messages.css";

/** classic's TOAST_LIFETIME. */
const TOAST_LIFETIME_MS = 6000;

interface ShownToast {
  element: HTMLElement;
  text: string;
  timer: ReturnType<typeof setTimeout>;
}

const shownToasts: ShownToast[] = [];
let toastStack: HTMLElement | null = null;

/** classic's Model::toast: written down in the log, then shown in the corner. */
export function postMessage(kind: MessageKind, text: string): void {
  recordMessage(kind, text);
  showToast(kind, text);
}

function showToast(kind: MessageKind, text: string): void {
  const repeat = shownToasts.find((toast) => toast.text === text);
  if (repeat) {
    repeat.element.dataset.kind = kind;
    clearTimeout(repeat.timer);
    repeat.timer = setTimeout(() => removeToast(repeat), TOAST_LIFETIME_MS);
    return;
  }
  const element = document.createElement("div");
  element.className = "message-toast";
  element.dataset.kind = kind;
  element.title = text;
  const stripe = document.createElement("span");
  stripe.className = "message-toast-stripe";
  const said = document.createElement("span");
  said.className = "message-toast-text";
  said.textContent = text;
  const close = createCloseMark("Dismiss");
  element.append(stripe, said, close);
  const toast: ShownToast = { element, text, timer: setTimeout(() => removeToast(toast), TOAST_LIFETIME_MS) };
  close.addEventListener("click", () => removeToast(toast));
  shownToasts.push(toast);
  readToastStack().append(element);
}

function removeToast(toast: ShownToast): void {
  clearTimeout(toast.timer);
  toast.element.remove();
  const at = shownToasts.indexOf(toast);
  if (at >= 0) shownToasts.splice(at, 1);
}

function readToastStack(): HTMLElement {
  if (!toastStack || !toastStack.isConnected) {
    toastStack = document.createElement("div");
    toastStack.className = "message-toasts";
    document.body.append(toastStack);
  }
  return toastStack;
}

/** classic's widgets::close_button: a thin ×, muted, red under the pointer. */
export function createCloseMark(hover: string): HTMLButtonElement {
  const button = document.createElement("button");
  button.className = "message-close";
  button.title = hover;
  button.setAttribute("aria-label", hover);
  button.innerHTML = '<svg viewBox="0 0 12 12" width="12" height="12"><path d="M2.75 2.75l6.5 6.5M9.25 2.75l-6.5 6.5" stroke="currentColor" stroke-width="1" fill="none"/></svg>';
  return button;
}

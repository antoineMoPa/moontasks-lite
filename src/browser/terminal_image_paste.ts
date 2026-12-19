// Images pasted in a terminal. A PTY carries no image: Claude and codex read the clipboard
// themselves when they get Ctrl+V, and the server runs them on the person's own machine. wterm
// keeps every Ctrl+V and ⌘V for the browser's paste event, which carries only text, so:
// - macOS: Ctrl+V is no paste chord there (⌘V is), so the program gets the key.
// - everywhere: a paste with an image and no text becomes the Ctrl+V the program waits for.

import type { WTerm } from "@wterm/dom";

const KITTY_DISAMBIGUATE = 1;
const KITTY_REPORT_ALL = 8;

/** Ctrl+V as the program asked for its keys: Kitty's encoding, or the control byte. */
export function encodeControlV(kittyFlags: number): string {
  return kittyFlags & (KITTY_DISAMBIGUATE | KITTY_REPORT_ALL) ? "\x1b[118;5u" : "\x16";
}

function isPlainControlV(event: KeyboardEvent): boolean {
  return event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "v";
}

function holdsImageWithoutText(clipboard: DataTransfer | null): boolean {
  if (!clipboard || clipboard.getData("text")) return false;
  return Array.from(clipboard.items).some((item) => item.kind === "file" && item.type.startsWith("image/"));
}

/** Send the program Ctrl+V when the person pastes an image, so it reads the clipboard. */
export function installImagePaste(terminal: WTerm, sendTypedInput: (data: string) => void): () => void {
  const macos = /Mac|iPhone|iPad/.test(navigator.platform);
  const sendControlV = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
    terminal.clearSelection();
    sendTypedInput(encodeControlV(terminal.bridge?.kittyKeyboardFlags?.() ?? 0));
  };
  const sendControlVKey = (event: KeyboardEvent) => {
    if (macos && !event.isComposing && isPlainControlV(event)) sendControlV(event);
  };
  const sendControlVForImage = (event: ClipboardEvent) => {
    if (holdsImageWithoutText(event.clipboardData)) sendControlV(event);
  };
  // Capture on the terminal runs before the listeners wterm puts on its hidden textarea.
  terminal.element.addEventListener("keydown", sendControlVKey, true);
  terminal.element.addEventListener("paste", sendControlVForImage, true);
  return () => {
    terminal.element.removeEventListener("keydown", sendControlVKey, true);
    terminal.element.removeEventListener("paste", sendControlVForImage, true);
  };
}

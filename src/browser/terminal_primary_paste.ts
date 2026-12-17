// Middle-click paste in a terminal, as X11 and Wayland terminals do it: the text selected last,
// without a copy. On Linux the browser holds that text (the PRIMARY selection, from any app) and
// hands it over in a `paste` event of its own, to the focused field, after the release. Nothing
// else lets a page read it. Where no such event comes (macOS, Windows), the text selected last
// in this page is pasted instead.

import type { WTerm } from "@wterm/dom";

/** How long the browser's own paste event has to come after the release. */
const NATIVE_PASTE_WAIT_MS = 80;

let lastSelectedText = "";

function rememberSelectedText(text: string | null | undefined): void {
  if (text) lastSelectedText = text;
}

// Read once the gesture is over: a terminal's next output, or the next click, drops the
// selection. The timeout lets the click select first (a double click takes a word).
for (const type of ["mouseup", "keyup"]) {
  window.addEventListener(type, () => setTimeout(() => rememberSelectedText(window.getSelection()?.toString())), true);
}

/** Paste the text selected last on a middle click; a program reading the mouse gets the click, unless shift is held. */
export function installMiddleClickPaste(terminal: WTerm): () => void {
  const element = terminal.element;
  let pastesOnRelease = false;
  let fallbackTimer: ReturnType<typeof setTimeout> | undefined;

  // wterm's own text of a selection: wrapped lines joined, rectangles, rows not drawn.
  const rememberTerminalSelection = () => setTimeout(() => rememberSelectedText(terminal.getSelectionText()));
  const onMouseDown = (event: MouseEvent) => {
    if (event.button !== 1) return;
    const programReadsMouse = (terminal.bridge?.mouseTracking?.() ?? 0) !== 0;
    pastesOnRelease = !programReadsMouse || event.shiftKey;
    if (!pastesOnRelease) return;
    // Keeps the focus here for the paste event, and Windows' autoscroll away.
    event.preventDefault();
    terminal.focus();
  };
  const onMouseUp = (event: MouseEvent) => {
    if (event.button !== 1 || !pastesOnRelease) return;
    pastesOnRelease = false;
    clearTimeout(fallbackTimer);
    fallbackTimer = setTimeout(() => {
      if (lastSelectedText) pasteTextInTerminal(element, lastSelectedText);
    }, NATIVE_PASTE_WAIT_MS);
  };
  const cancelFallback = () => clearTimeout(fallbackTimer);

  window.addEventListener("mouseup", rememberTerminalSelection, true);
  element.addEventListener("mousedown", onMouseDown, true);
  element.addEventListener("mouseup", onMouseUp, true);
  element.addEventListener("paste", cancelFallback, true);
  return () => {
    cancelFallback();
    window.removeEventListener("mouseup", rememberTerminalSelection, true);
    element.removeEventListener("mousedown", onMouseDown, true);
    element.removeEventListener("mouseup", onMouseUp, true);
    element.removeEventListener("paste", cancelFallback, true);
  };
}

/** Goes through wterm's paste handler, for its bracketed paste and the ESC bytes it strips. */
function pasteTextInTerminal(element: HTMLElement, text: string): void {
  const clipboardData = new DataTransfer();
  clipboardData.setData("text/plain", text);
  element.querySelector("textarea")?.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
}

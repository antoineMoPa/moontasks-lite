// moon: ⌘C in a terminal with nothing selected in the page. An agent like Claude takes the mouse,
// so the text selected in it is its own selection (it copies that itself) and the page has none.
// In the desktop window the key then finds Edit > Copy disabled, and macOS beeps. Taking the key
// here keeps it quiet. With a selection in the page, the menu copies it as usual.

import type { WTerm } from "@wterm/dom";

function isCopyKey(event: KeyboardEvent): boolean {
  return event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "c";
}

/** Take ⌘C when the page has nothing to copy, so macOS does not beep. */
export function silenceCopyKeyWithoutSelection(terminal: WTerm): () => void {
  const takeCopyKey = (event: KeyboardEvent) => {
    if (!isCopyKey(event) || terminal.getSelectionText() || window.getSelection()?.toString()) return;
    event.preventDefault();
  };
  terminal.element.addEventListener("keydown", takeCopyKey, true);
  return () => terminal.element.removeEventListener("keydown", takeCopyKey, true);
}

// The review is a page of its own in an iframe tab, and an iframe keeps its keys and presses to
// itself. This hands the board what it needs of them: its chords (⌘W, ⌘T, ⌘K, ⌘P, ⌘1-9...), and
// that the review's frame was pressed, so ⌘W closes the review and not another frame's tab.

import { FRAME_PRESSED_EVENT } from "../frames/frame_pressed.js";

/** Does nothing when the review is the whole page, in its own browser tab. */
export function linkReviewToBoard(): void {
  const frame = window.frameElement;
  if (!frame) return;
  window.addEventListener("pointerdown", () => {
    frame.dispatchEvent(new CustomEvent(FRAME_PRESSED_EVENT, { bubbles: true }));
  }, true);
  // Not captured: a key the review takes itself (⌘F, ⌘Enter) stays in the review.
  window.addEventListener("keydown", (event) => {
    if (!(event.metaKey || event.ctrlKey || event.altKey) || event.defaultPrevented || event.isComposing) return;
    if (!sendChordToBoard(frame, event)) return;
    event.preventDefault();
    event.stopPropagation();
  });
}

/** Replays the key on the review's iframe element; true when the board took it. */
function sendChordToBoard(frame: Element, event: KeyboardEvent): boolean {
  const { key, code, location, repeat, metaKey, ctrlKey, altKey, shiftKey } = event;
  return !frame.dispatchEvent(new KeyboardEvent("keydown", {
    key, code, location, repeat, metaKey, ctrlKey, altKey, shiftKey, bubbles: true, cancelable: true,
  }));
}

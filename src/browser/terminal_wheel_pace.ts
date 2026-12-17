// The pace of the wheel in a program that reads the mouse (Claude Code, vim). wterm sends one
// wheel report per browser wheel event, whatever its size: a trackpad fires 60 to 120 small ones
// a second, and the program scrolls a line or more for each. Only one event per row of travel
// reaches wterm here, so the text follows the fingers.

import type { WTerm } from "@wterm/dom";

/** A pause this long between two wheel events starts a new scroll gesture. */
const WHEEL_GESTURE_GAP_MS = 200;
/** wterm's own tolerance: further than this from the bottom, the wheel scrolls the history. */
const HISTORY_BOTTOM_TOLERANCE_PX = 5;
const FALLBACK_ROW_HEIGHT_PX = 16;

/** Hold back the wheel events that have not travelled a row yet, before wterm reports them. */
export function installWheelPace(terminal: WTerm): () => void {
  const element = terminal.element;
  let heading = "";
  let travelledPx = 0;
  let lastWheelAt = -Infinity;

  const holdBackPartialRows = (event: WheelEvent) => {
    if (!doesProgramGetWheel(terminal, event)) {
      heading = "";
      return;
    }
    const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY);
    const delta = horizontal ? event.deltaX : event.deltaY;
    if (delta === 0) return;
    const rowHeight = element.querySelector(".term-row")?.getBoundingClientRect().height || FALLBACK_ROW_HEIGHT_PX;
    const newHeading = `${horizontal ? "x" : "y"}${Math.sign(delta)}`;
    const startsGesture = event.timeStamp - lastWheelAt > WHEEL_GESTURE_GAP_MS;
    // A gesture's first event counts as a full row: a small scroll answers at once.
    if (startsGesture) travelledPx = rowHeight;
    else if (newHeading !== heading) travelledPx = 0;
    heading = newHeading;
    lastWheelAt = event.timeStamp;
    travelledPx += Math.abs(delta) * measureDeltaUnit(event, rowHeight, element.clientHeight);
    if (travelledPx >= rowHeight) {
      // One report at most per event: a mouse wheel's notch, many rows long, stays one report.
      travelledPx = startsGesture ? 0 : travelledPx % rowHeight;
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
  };

  // Capture on the terminal runs before wterm's own wheel listener.
  element.addEventListener("wheel", holdBackPartialRows, { capture: true, passive: false });
  return () => element.removeEventListener("wheel", holdBackPartialRows, true);
}

/** Whether wterm reports this event to the program, rather than scroll the terminal's history. */
function doesProgramGetWheel(terminal: WTerm, event: WheelEvent): boolean {
  if ((terminal.bridge?.mouseTracking?.() ?? 0) === 0) return false;
  const { scrollHeight, clientHeight, scrollTop } = terminal.element;
  const historyPx = scrollHeight - clientHeight;
  return historyPx <= 0 || (!event.shiftKey && historyPx - scrollTop <= HISTORY_BOTTOM_TOLERANCE_PX);
}

function measureDeltaUnit(event: WheelEvent, rowHeight: number, pageHeight: number): number {
  if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) return rowHeight;
  return event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? pageHeight : 1;
}

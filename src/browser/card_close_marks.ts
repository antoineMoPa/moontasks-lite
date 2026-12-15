// moon's close_button on a card's rows: a muted × that turns to the warning ink under the
// pointer. What only takes a line off (a file, a review's file) goes at once; what stops
// shells and agents (a task, a running run) asks first with `[really ...]`, as moon does.

import { createElement } from "./dom_helpers.js";

/** How long an armed `[really ...]` waits for its second press before it puts the × back. */
const CONFIRM_WAIT_MS = 4000;

/** A × that does `act` on a press, without asking. */
export function renderCloseMark(hover: string, act: () => void): HTMLElement {
  const mark = createElement("button", { class: "close-mark", title: hover, "aria-label": hover }, "×");
  mark.addEventListener("click", (event) => {
    event.stopPropagation();
    act();
  });
  stopCardGestures(mark);
  return mark;
}

/**
 * A × whose first press turns it into `[really <verb>]`; the second press does `act`. A press
 * anywhere else, Esc, or a few quiet seconds put the × back.
 */
export function renderConfirmingCloseMark(hover: string, verb: string, warning: string, act: () => void): HTMLElement {
  const holder = createElement("span", { class: "close-mark-holder" });
  const showMark = () => holder.replaceChildren(renderCloseMark(hover, armConfirm));
  function armConfirm(): void {
    const confirm = createElement("button", { class: "close-confirm", title: warning }, `[really ${verb}]`);
    let timer = 0;
    const disarm = () => {
      window.clearTimeout(timer);
      document.removeEventListener("pointerdown", disarmOnOutsidePress, true);
      document.removeEventListener("keydown", disarmOnEscape, true);
      showMark();
    };
    const disarmOnOutsidePress = (event: Event) => {
      if (!confirm.contains(event.target as Node)) disarm();
    };
    const disarmOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") disarm();
    };
    confirm.addEventListener("click", (event) => {
      event.stopPropagation();
      disarm();
      act();
    });
    stopCardGestures(confirm);
    timer = window.setTimeout(disarm, CONFIRM_WAIT_MS);
    document.addEventListener("pointerdown", disarmOnOutsidePress, true);
    document.addEventListener("keydown", disarmOnEscape, true);
    holder.replaceChildren(confirm);
  }
  showMark();
  return holder;
}

/** A mark is pressed, not the start of a card drag or a double-click rename. */
function stopCardGestures(element: HTMLElement): void {
  element.draggable = false;
  element.addEventListener("dragstart", (event) => event.preventDefault());
  element.addEventListener("dblclick", (event) => event.stopPropagation());
}

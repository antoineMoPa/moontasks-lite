// The history box as moon's egui_command_palette/history.rs draws it: above the palette,
// newest at the bottom next to the query line, older going up. At rest it is faint and fades
// out towards its top; in use it comes up brighter, and the rows newer than the one the
// keyboard is on roll off the bottom, so that one - fully opaque - is the bottom row.

import { createElement } from "./dom_helpers.js";
import { HISTORY_LABEL, NOTHING_MATCHES, type HistoryCursor, type ShownEntry } from "./palette_history.js";
import { buildRowElement } from "./palette_row_elements.js";

/** How opaque the box is at its bottom, next to the query line, and at its top. */
interface Fade {
  bottom: number;
  top: number;
}
const FADE_AT_REST: Fade = { bottom: 0.6, top: 0.15 };
const FADE_IN_USE: Fade = { bottom: 1, top: 0.5 };

/** Draw the box into `box`; a click on an entry, while the box is in use, runs `onPick` with its place. */
export function renderHistoryBox(box: HTMLElement, shown: ShownEntry[], cursor: HistoryCursor, onPick: (index: number) => void): void {
  const fade = cursor.active ? FADE_IN_USE : FADE_AT_REST;
  box.classList.toggle("in-use", cursor.active);
  box.style.setProperty("--fade-bottom", String(fade.bottom));
  box.style.setProperty("--fade-top", String(fade.top));
  const highlighted = Math.min(cursor.highlighted, Math.max(0, shown.length - 1));
  const firstShown = cursor.active ? highlighted : 0;
  const rows = createElement("div", { class: "palette-history-rows" });
  if (!shown.length) rows.append(createElement("div", { class: "palette-empty palette-history-empty" }, NOTHING_MATCHES));
  // Oldest at the top.
  for (let index = shown.length - 1; index >= firstShown; index -= 1) {
    const isHighlighted = cursor.active && index === highlighted;
    const element = buildRowElement(shown[index]!.row, true, isHighlighted);
    if (isHighlighted) element.dataset.opaque = "";
    element.addEventListener("pointerdown", (event) => event.preventDefault());
    element.addEventListener("click", () => {
      if (cursor.active) onPick(index);
    });
    rows.append(element);
  }
  const label = createElement(
    "div",
    { class: "palette-section palette-history-label" },
    createElement("span", { class: "palette-section-label" }, HISTORY_LABEL),
  );
  box.replaceChildren(createElement("div", { class: "palette-history-ground" }), rows, label);
  rows.scrollTop = rows.scrollHeight;
  fadeFreshHistoryRows(box, fade);
  rows.addEventListener("scroll", () => fadeHistoryRows(box, fade));
}

/**
 * Fade rows just built without their opacity transition: measuring them computes their style
 * at full opacity, so the transition would flash each one from opaque to faint on every keystroke.
 */
function fadeFreshHistoryRows(box: HTMLElement, fade: Fade): void {
  box.classList.add("fresh");
  fadeHistoryRows(box, fade);
  void box.offsetHeight;
  box.classList.remove("fresh");
}

/** Each row and the label as opaque as the fade is at its middle; the row the keyboard is on is read, not hinted at. */
function fadeHistoryRows(box: HTMLElement, fade: Fade): void {
  const rect = box.getBoundingClientRect();
  if (!rect.height) return;
  for (const element of box.querySelectorAll<HTMLElement>(".palette-history-rows > *, .palette-history-label")) {
    const own = element.getBoundingClientRect();
    const up = Math.min(1, Math.max(0, (rect.bottom - (own.top + own.height / 2)) / rect.height));
    element.style.opacity = element.dataset.opaque !== undefined ? "1" : String(fade.bottom + (fade.top - fade.bottom) * up);
  }
}

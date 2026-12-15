// The minimap at the right edge, as moon's review draws it (review/minimap.rs): a band per
// card, a 2px bar per line, comments as accent bands, and the viewport as a slider. A press or
// drag centers the pointed row.
//
// moon folds the map from the layout, not by measuring every row: one position read per card,
// rows placed at card top + toolbar + index * row pitch, painted on one canvas.

import { listMinimapCards, ROW_PITCH_PX } from "./review_diff_view.js";

const CHAR_WIDTH = 0.8;
const LINE_HEIGHT = 2;

/** moon's dark inks for the map (theme.rs dark(), minimap style.rs). */
const INKS = {
  card: "#0d121a",
  addedBand: "rgba(114,216,156,.122)",
  removedBand: "rgba(255,139,130,.122)",
  note: "rgba(238,141,104,.6)",
  line: "rgba(169,182,196,.8)",
  added: "#72d89c",
  removed: "#ff8b82",
};

/** The current-view box never shrinks below this, however long the review. */
const MIN_SLIDER_PX = 24;

export function drawReviewMinimap(diff: HTMLElement, map: HTMLElement, layer: HTMLElement, slider: HTMLElement): void {
  const width = map.clientWidth;
  const height = map.clientHeight;
  const scale = Math.min(LINE_HEIGHT / ROW_PITCH_PX, height / Math.max(diff.scrollHeight, 1));
  const diffTop = diff.getBoundingClientRect().top - diff.scrollTop;
  // Reads first, all of them, then paint: no layout between reads.
  const cards = listMinimapCards().map((card) => {
    const rect = card.element.getBoundingClientRect();
    const rows = card.element.querySelector<HTMLElement>(".hunk__rows");
    const rowsTop = rows ? rows.getBoundingClientRect().top : rect.top;
    return { top: rect.top - diffTop, height: rect.height, rowsTop: rowsTop - diffTop, lines: card.lines };
  });
  const notes = [...diff.querySelectorAll<HTMLElement>("[data-note]")].map((note) => {
    const rect = note.getBoundingClientRect();
    return { top: rect.top - diffTop, height: rect.height };
  });

  let canvas = layer.querySelector("canvas");
  if (!canvas) {
    canvas = document.createElement("canvas");
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    layer.replaceChildren(canvas);
  }
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(width * ratio));
  canvas.height = Math.max(1, Math.round(height * ratio));
  const paint = canvas.getContext("2d");
  if (paint) {
    paint.setTransform(ratio, 0, 0, ratio, 0, 0);
    paint.clearRect(0, 0, width, height);
    for (const card of cards) {
      paint.fillStyle = INKS.card;
      paint.fillRect(0, card.top * scale, width, Math.max(card.height * scale, 1));
      card.lines.forEach((line, index) => {
        const y = (card.rowsTop + index * ROW_PITCH_PX) * scale;
        if (line.kind !== "c") {
          paint.fillStyle = line.kind === "a" ? INKS.addedBand : INKS.removedBand;
          paint.fillRect(0, y, width, Math.max(ROW_PITCH_PX * scale, 1));
        }
        paint.fillStyle = line.kind === "a" ? INKS.added : line.kind === "r" ? INKS.removed : INKS.line;
        paint.fillRect(0, y, Math.min(line.length * CHAR_WIDTH, width), LINE_HEIGHT * 0.9);
      });
    }
    paint.fillStyle = INKS.note;
    for (const note of notes) paint.fillRect(0, note.top * scale, width, Math.max(note.height * scale, 1));
  }

  const syncSlider = () => {
    // A long review folds the view to a sliver of map: keep it big enough to see and grab.
    const sliderHeight = Math.min(Math.max(diff.clientHeight * scale, MIN_SLIDER_PX), height);
    const centre = (diff.scrollTop + diff.clientHeight / 2) * scale;
    slider.style.top = `${Math.min(Math.max(centre - sliderHeight / 2, 0), height - sliderHeight)}px`;
    slider.style.height = `${sliderHeight}px`;
  };
  const seekToPointer = (event: PointerEvent) => {
    const y = event.clientY - map.getBoundingClientRect().top;
    diff.scrollTop = Math.max(y / scale - diff.clientHeight / 2, 0);
  };
  map.onpointerdown = (event) => {
    // No default: a press would start a text selection that the drag spreads over the page.
    event.preventDefault();
    map.setPointerCapture(event.pointerId);
    seekToPointer(event);
    map.onpointermove = seekToPointer;
  };
  map.onpointerup = () => (map.onpointermove = null);
  map.onlostpointercapture = () => (map.onpointermove = null);
  diff.onscroll = syncSlider;
  syncSlider();
}

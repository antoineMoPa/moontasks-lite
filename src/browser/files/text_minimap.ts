// The minimap down a file tab's right edge, with classic moon's look (egui_moon_editor/src/minimap.rs):
// a bar of one ink per line, dimmed until the pointer is on it, the stretch on screen marked. A press
// or a drag puts the pointed line in the middle of the screen.

import type { EditorView } from "@codemirror/view";
import { createElement } from "../dom_helpers.js";
import { CHAR_WIDTH_PX, computeMinimapScale, foldLinesToRows, measureLineSpan, type MinimapSpan } from "../../files/minimap_rows.js";

/** moon's minimap_ink: muted × 0.8. */
const LINE_INK = "rgba(169,182,196,.8)";

export class TextMinimap {
  private readonly canvas = createElement("canvas", { class: "text-minimap-lines" });
  private readonly slider = createElement("div", { class: "text-minimap-slider" });
  private readonly element = createElement("div", { class: "text-minimap" }, this.canvas, this.slider);
  private readonly resizes = new ResizeObserver(() => this.scheduleDrawing());
  private readonly followScroll = () => this.placeSlider();
  private frame: number | null = null;

  constructor(parent: HTMLElement, private readonly view: EditorView) {
    parent.append(this.element);
    this.resizes.observe(this.element);
    view.scrollDOM.addEventListener("scroll", this.followScroll, { passive: true });
    this.listenForPresses();
  }

  /** Draw on the next frame, once however many changes came before it. */
  scheduleDrawing(): void {
    this.frame ??= requestAnimationFrame(() => {
      this.frame = null;
      this.drawLines();
      this.placeSlider();
    });
  }

  destroyMinimap(): void {
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.resizes.disconnect();
    this.view.scrollDOM.removeEventListener("scroll", this.followScroll);
    this.element.remove();
  }

  private readScale(): number {
    return computeMinimapScale(this.view.state.doc.lines, this.view.defaultLineHeight, this.element.clientHeight);
  }

  private drawLines(): void {
    const width = this.element.clientWidth;
    const height = this.element.clientHeight;
    // A tab in the back has no size: the observer draws it as it comes to the front.
    if (width === 0 || height === 0) return;
    const maxChars = Math.floor(width / CHAR_WIDTH_PX);
    const lines: MinimapSpan[] = [];
    for (const line of this.view.state.doc.iterLines()) lines.push(measureLineSpan(line, maxChars));

    const ratio = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(width * ratio);
    this.canvas.height = Math.round(height * ratio);
    const paint = this.canvas.getContext("2d");
    if (!paint) return;
    paint.scale(ratio, ratio);
    paint.fillStyle = LINE_INK;
    foldLinesToRows(lines, this.view.defaultLineHeight, height).forEach((row, y) => {
      if (row.end > row.start) paint.fillRect(row.start * CHAR_WIDTH_PX, y, (row.end - row.start) * CHAR_WIDTH_PX, 1);
    });
  }

  private placeSlider(): void {
    const scale = this.readScale();
    this.slider.style.top = `${this.view.scrollDOM.scrollTop * scale}px`;
    this.slider.style.height = `${this.view.scrollDOM.clientHeight * scale}px`;
  }

  private listenForPresses(): void {
    // No default: a press would take the caret out of the text.
    this.element.addEventListener("mousedown", (event) => event.preventDefault());
    this.element.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      this.element.setPointerCapture(event.pointerId);
      this.element.classList.add("dragging");
      this.scrollToPointer(event);
    });
    this.element.addEventListener("pointermove", (event) => {
      if (this.element.classList.contains("dragging")) this.scrollToPointer(event);
    });
    this.element.addEventListener("lostpointercapture", () => this.element.classList.remove("dragging"));
  }

  private scrollToPointer(event: PointerEvent): void {
    const y = event.clientY - this.element.getBoundingClientRect().top;
    const scroller = this.view.scrollDOM;
    scroller.scrollTop = y / this.readScale() - scroller.clientHeight / 2;
  }
}

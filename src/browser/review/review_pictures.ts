// The pictures of a review: what a changed image file looked like before and after, side by side.
// A click enlarges one to the width of the page. Its figure is kept from one redraw of the page to the next,
// so selecting a line neither loads a picture again nor folds one back.

import type { DiffFile, ReviewPageData } from "../../board_types.js";
import { isEncryptedName, isPictureName } from "../../files/file_names.js";
import { createElement } from "../dom_helpers.js";

type PictureSide = "before" | "after";

let figuresOfLastDraw = new Map<string, HTMLElement>();
let figuresOfThisDraw = new Map<string, HTMLElement>();
let afterPictureResized: () => void = () => undefined;

/** Called when a picture changes height: the minimap is drawn from the layout. */
export function setPictureResizedListener(listener: () => void): void {
  afterPictureResized = listener;
}

/** Before a redraw: the figures it does not ask for again are let go at the next one. */
export function startPictureRedraw(): void {
  figuresOfLastDraw = figuresOfThisDraw;
  figuresOfThisDraw = new Map();
}

export function isPictureFile(file: DiffFile): boolean {
  return isPictureName(file.path) && !isEncryptedName(file.path);
}

/** The sides worth showing: one when the file is new, gone, or only moved. */
export function listPictureSides(file: DiffFile): PictureSide[] {
  if (file.status === "added") return ["after"];
  if (file.status === "deleted") return ["before"];
  const sameBytes = !file.binary && !file.hunks.length;
  return sameBytes ? ["after"] : ["before", "after"];
}

export function renderPictureCard(file: DiffFile, data: ReviewPageData): HTMLElement {
  const sides = listPictureSides(file);
  return createElement(
    "div",
    { class: `hunk picture-card${sides.length > 1 ? " has-two-sides" : ""}`, "data-card": "" },
    ...sides.map((side) => reuseOrCreateFigure(describeReviewPictureUrl(file, data, side), file, side, sides.length > 1)),
  );
}

function describeReviewPictureUrl(file: DiffFile, data: ReviewPageData, side: PictureSide): string {
  const change = file.section === undefined ? data.diff : data.sections?.[file.section] ?? data.diff;
  const path = side === "before" && file.status === "renamed" ? file.movedFrom ?? file.path : file.path;
  const query = new URLSearchParams({ repo: change.repoLabel, path, side });
  if (change.commit) query.set("commit", change.commit);
  // Only there to tell one state of the file from the next.
  if (file.version) query.set("v", file.version);
  return `/api/review/picture?${query}`;
}

function reuseOrCreateFigure(url: string, file: DiffFile, side: PictureSide, namesSide: boolean): HTMLElement {
  const figure = figuresOfThisDraw.get(url) ?? figuresOfLastDraw.get(url) ?? createPictureFigure(url, file, side, namesSide);
  figuresOfThisDraw.set(url, figure);
  return figure;
}

function createPictureFigure(url: string, file: DiffFile, side: PictureSide, namesSide: boolean): HTMLElement {
  const size = createElement("span", {});
  const image = createElement("img", { src: url, alt: `${file.path}, ${side}`, loading: "lazy" });
  const frame = createElement("div", { class: "picture__frame", title: "click to enlarge it" }, image);
  const figure = createElement(
    "figure",
    { class: `picture picture--${side}` },
    createElement("figcaption", { class: "picture__caption" }, namesSide ? createElement("span", { class: "picture__side" }, side) : "", size),
    frame,
  );
  image.addEventListener("load", () => {
    // An SVG with no size of its own has none to tell.
    if (image.naturalWidth) size.textContent = `${image.naturalWidth} × ${image.naturalHeight}`;
  });
  image.addEventListener("error", () => {
    figure.classList.add("is-broken");
    frame.removeAttribute("title");
    frame.replaceChildren("This picture could not be shown.");
    afterPictureResized();
  });
  frame.addEventListener("click", () => {
    if (figure.classList.contains("is-broken")) return;
    const full = figure.classList.toggle("is-full");
    frame.title = full ? "click to shrink it" : "click to enlarge it";
    afterPictureResized();
  });
  return figure;
}

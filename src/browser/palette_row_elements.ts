// The palette's rows as elements: a section's header, a row's title over its second line,
// with its prefix, dot, chips and asides, as moon's egui_command_palette draws them.

import { createElement } from "./dom_helpers.js";
import type { PaletteAside, PaletteChip, PaletteRow, PaletteSection } from "./palette_rows.js";

/** A section's header: its label in small capitals and its count, what it has beyond its rows at the right. */
export function buildSectionHeader(section: PaletteSection, openWholeList: () => void): HTMLElement {
  const header = section.header!;
  const element = createElement(
    "div",
    { class: "palette-section" },
    createElement("span", { class: "palette-section-label" }, header.label),
    createElement("span", { class: "palette-section-count" }, header.count),
  );
  if (header.more) {
    const more = createElement("span", { class: `palette-section-more${header.count ? "" : " error"}` }, header.more);
    if (header.count) {
      more.addEventListener("pointerdown", (event) => event.preventDefault());
      more.addEventListener("click", openWholeList);
    }
    element.append(more);
  }
  return element;
}

/** A row: its title over its second line, the chips at its end. */
export function buildRowElement(row: PaletteRow, keepsEnd: boolean, highlighted: boolean): HTMLElement {
  const texts = createElement("div", { class: "palette-texts" }, buildRowTitle(row));
  if (row.description) {
    // A path is cut at its start: the file, and the line in it, are what is read.
    const description = createElement(
      "span",
      { class: `palette-description${keepsEnd ? " keeps-end" : ""}` },
      keepsEnd ? createElement("bdi", {}, row.description) : row.description,
    );
    texts.append(description);
  }
  const element = createElement(
    "div",
    { class: `palette-row${highlighted ? " highlighted" : ""}${row.description ? "" : " single"}` },
    ...(row.dot ? [buildRowDot(row.dot)] : []),
    texts,
    ...(row.asides?.length ? [buildRowAsides(row.asides)] : []),
    ...(row.chips?.length ? [buildRowChips(row.chips)] : []),
  );
  if (row.hover) element.title = row.hover;
  return element;
}

/** A row's title, its inked end in that colour. */
function buildRowTitle(row: PaletteRow): HTMLElement {
  const title = createElement("span", { class: `palette-title${row.mono ? " mono" : ""}` });
  if (row.prefix) {
    const prefix = createElement("span", { class: "palette-prefix" }, row.prefix.text);
    if (row.prefix.color) prefix.style.color = row.prefix.color;
    title.append(prefix);
  }
  title.append(row.title);
  if (row.inked) {
    const ink = createElement("span", { class: "palette-ink" }, row.inked.text);
    ink.style.color = row.inked.color;
    title.append(ink);
  }
  return title;
}

/** The chips at a row's end: the picked one on its agent's colour, the others muted. */
function buildRowChips(chips: PaletteChip[]): HTMLElement {
  return createElement(
    "span",
    { class: "palette-chips" },
    ...chips.map((chip) => {
      const element = createElement("span", { class: `palette-chip${chip.picked ? " picked" : ""}` }, chip.label);
      if (chip.picked) element.style.background = chip.color;
      element.addEventListener("click", (event) => {
        event.stopPropagation();
        chip.run();
      });
      return element;
    }),
  );
}

/** A quick task's dot, in its agent's colour. */
function buildRowDot(color: string): HTMLElement {
  const dot = createElement("span", { class: "palette-dot" });
  dot.style.background = color;
  return dot;
}

/** The small words at a row's end: a kind in its box, an age, an agent's state in its colour. */
function buildRowAsides(asides: PaletteAside[]): HTMLElement {
  return createElement(
    "span",
    { class: "palette-asides" },
    ...asides.map((aside) => {
      const element = createElement("span", { class: `palette-aside${aside.boxed ? " boxed" : ""}` }, aside.text);
      if (aside.color) element.style.color = aside.color;
      return element;
    }),
  );
}

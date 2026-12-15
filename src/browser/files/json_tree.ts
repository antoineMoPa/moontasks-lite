// A JSON file as a tree whose parts fold (moon's json_tree.rs): `[tree]` in the header. The
// first two levels open, the rest folded, so a big file opens on its shape.

import { createElement } from "../dom_helpers.js";

export function fillJsonTree(target: HTMLElement, text: string): void {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    target.replaceChildren(createElement("div", { class: "file-error" }, `not valid JSON: ${error instanceof Error ? error.message : String(error)}`));
    return;
  }
  target.replaceChildren(createElement("div", { class: "json-tree" }, drawJsonValue(value, null, 0)));
}

function drawJsonValue(value: unknown, key: string | null, depth: number): HTMLElement {
  const label = key === null ? "" : `${key}: `;
  if (value !== null && typeof value === "object") {
    const entries: Array<[string, unknown]> = Array.isArray(value)
      ? value.map((item, index) => [String(index), item])
      : Object.entries(value as Record<string, unknown>);
    const summary = Array.isArray(value) ? `${label}[ ${entries.length} ]` : `${label}{ ${entries.length} }`;
    const fold = createElement("details", { class: "json-fold" }, createElement("summary", {}, summary));
    fold.open = depth < 2;
    // Folded parts are drawn as they open, so a large file does not build every row up front.
    const fill = () => {
      if (fold.dataset.filled) return;
      fold.dataset.filled = "1";
      fold.append(...entries.map(([name, item]) => drawJsonValue(item, name, depth + 1)));
    };
    if (fold.open) fill();
    else fold.addEventListener("toggle", fill, { once: true });
    return fold;
  }
  const [text, kind] = typeof value === "string" ? [JSON.stringify(value), "string"] : value === null ? ["null", "null"] : [String(value), "plain"];
  return createElement("div", { class: "json-leaf" }, createElement("span", { class: "json-key" }, label), createElement("span", { class: `json-${kind}` }, text));
}

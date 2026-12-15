// Small DOM helpers shared by the views.

type Child = Node | string | null | undefined | false;

export function createElement<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attributes: Record<string, string> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (name === "class") element.className = value;
    else element.setAttribute(name, value);
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    element.append(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return element;
}

/** Turn an element into a one-line input until Enter (commit) or Escape / blur (cancel). */
export function editTextInPlace(
  element: HTMLElement,
  initial: string,
  onCommit: (value: string) => void,
): void {
  const input = createElement("input", { class: "inline-edit", value: initial });
  input.value = initial;
  element.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const finish = (commit: boolean) => {
    if (done) return;
    done = true;
    input.replaceWith(element);
    const value = input.value.trim();
    if (commit && value && value !== initial) onCommit(value);
  };
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") finish(true);
    if (event.key === "Escape") finish(false);
  });
  // A redraw that moves the box blurs it and hands focus back right away: only a blur that lasts ends the edit.
  input.addEventListener("blur", () => setTimeout(() => {
    if (document.activeElement !== input) finish(true);
  }));
}

/** A small menu under `anchor`; a click anywhere else closes it. */
export function showMenu(anchor: HTMLElement, items: Array<[string, () => void]>): void {
  document.querySelector(".menu")?.remove();
  const menu = createElement("div", { class: "menu" });
  for (const [label, action] of items) {
    const item = createElement("button", { class: "menu-item" }, label);
    item.addEventListener("click", (event) => {
      event.stopPropagation();
      menu.remove();
      action();
    });
    menu.append(item);
  }
  const rect = anchor.getBoundingClientRect();
  menu.style.left = `${rect.left}px`;
  menu.style.top = `${rect.bottom + 4}px`;
  document.body.append(menu);
  setTimeout(() => document.addEventListener("click", () => menu.remove(), { once: true }));
}

export function showError(error: unknown): void {
  const toast = createElement("div", { class: "toast" }, error instanceof Error ? error.message : String(error));
  document.body.append(toast);
  setTimeout(() => toast.remove(), 4000);
}

/** The issue id a tracker URL names: `BM-3343`, `moon#12`, or the URL's last part. */
export function describeTrackerId(url: string): string {
  const jiraLike = /\/([A-Z][A-Z0-9]+-\d+)(?:\/|$)/.exec(url);
  if (jiraLike?.[1]) return jiraLike[1];
  const github = /\/([^/]+)\/(?:issues|pull|-\/issues)\/(\d+)/.exec(url);
  if (github?.[1] && github[2]) return `${github[1]}#${github[2]}`;
  return url.replace(/\/$/, "").split("/").pop() ?? url;
}

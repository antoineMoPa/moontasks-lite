// Review tabs: the review page (its own HTML document) in an iframe tab at the right, as moon
// opens a review as a pane of its window. The page is ours and calls the API with the
// person's cookie, so unlike an attached page it is framed with its own origin, unsandboxed.
// Also moon's submodule hub (src/native/submodules.rs): the repo and its submodules, each
// with its changed-file count; a row opens that repo's review.

import type { SubmoduleView } from "../board_types.js";
import { api, describeRepoReviewUrl, requestShellAtRepo } from "./api_client.js";
import { createElement, showError } from "./dom_helpers.js";
import type { FramesLayout, Id } from "./frames/frames_layout.js";
import type { FramePane, FramesView } from "./frames/frames_view.js";
import "./review_pane.css";

const OPEN_REVIEW_EVENT = "moontasks:open-review";
const OPEN_SUBMODULES_EVENT = "moontasks:open-submodules";

interface OpenReviewRequest {
  url: string;
  title: string;
}

export interface ReviewPanesHost {
  layout: FramesLayout<FramePane>;
  frames: FramesView;
  openSidePane(payload: FramePane): Id;
}

/** Open a review page in a frame tab at the right, or bring its tab forward. */
export function openReviewPane(url: string, title: string): void {
  document.dispatchEvent(new CustomEvent<OpenReviewRequest>(OPEN_REVIEW_EVENT, { detail: { url, title } }));
}

/** moon's "review": the local changes of the repo the board is on, named after the repo by the caller. */
export function openRepoReviewPane(repo: string, title: string): void {
  openReviewPane(describeRepoReviewUrl(repo), title);
}

export function openSubmodulesPane(): void {
  document.dispatchEvent(new Event(OPEN_SUBMODULES_EVENT));
}

export function installReviewPanes(host: ReviewPanesHost): void {
  const open = new Map<string, Id>();
  const bringOrOpenPane = (key: string, makePane: () => FramePane) => {
    const paneId = open.get(key);
    if (paneId !== undefined && host.layout.panes.has(paneId)) return host.frames.focusFramePane(paneId);
    const pane = makePane();
    const onPaneClosed = pane.onPaneClosed;
    open.set(key, host.openSidePane({ ...pane, onPaneClosed: () => {
      open.delete(key);
      onPaneClosed?.();
    } }));
  };
  document.addEventListener(OPEN_REVIEW_EVENT, (event) => {
    const { url, title } = (event as CustomEvent<OpenReviewRequest>).detail;
    bringOrOpenPane(url, () => ({ title, hover: url, element: createReviewFrameElement(url), closable: true }));
  });
  document.addEventListener(OPEN_SUBMODULES_EVENT, () => {
    bringOrOpenPane("submodules", () => {
      const hub = createSubmodulesHub();
      return { title: "submodules", element: hub.element, closable: true, setPaneVisible: (visible) => visible && hub.refresh() };
    });
  });
}

function createReviewFrameElement(url: string): HTMLElement {
  const frame = createElement("iframe", { class: "review-pane-frame", src: url, title: url });
  return createElement("div", { class: "review-pane" }, frame);
}

/** moon's changes_label. */
export function describeChangeCount(changedFiles: number): string {
  if (changedFiles === 0) return "no changes";
  return changedFiles === 1 ? "1 change" : `${changedFiles.toLocaleString("en-US")} changes`;
}

function describeUnpushedCount(unpushedCommits: number): string | null {
  if (unpushedCommits === 0) return null;
  return unpushedCommits === 1 ? "1 commit not pushed" : `${unpushedCommits.toLocaleString("en-US")} commits not pushed`;
}

/** The submodule's review: the repo's own is moon's "review", a submodule's is named after it. */
export function openSubmoduleReview(submodule: SubmoduleView): void {
  openRepoReviewPane(submodule.path, submodule.path === "." ? "review" : submodule.name);
}

/** The hub: a filter box, "N of M changed", then the repo and its submodules grouped by folder. */
function createSubmodulesHub(): { element: HTMLElement; refresh(): void } {
  const filter = createElement("input", { class: "submodules-filter", placeholder: "Filter submodules", spellcheck: "false" });
  const count = createElement("div", { class: "submodules-count" });
  const list = createElement("div", { class: "submodules-list" });
  const element = createElement("div", { class: "submodules-pane" }, filter, count, createElement("div", { class: "submodules-divider" }), list);
  let all: SubmoduleView[] = [];
  let highlighted: string | null = null;

  const listShownRows = () => {
    const query = filter.value.trim().toLowerCase();
    return all.filter((row) => !query || (row.path === "." ? row.name : row.path).toLowerCase().includes(query));
  };
  const render = () => {
    const shown = listShownRows();
    const changed = shown.filter((row) => row.changedFiles > 0).length;
    count.textContent = `${changed} of ${shown.length} changed`;
    if (!shown.length) {
      list.replaceChildren(createElement("div", { class: "submodules-empty" }, "no submodule matches"));
      return;
    }
    const countWidth = Math.max(...shown.map((row) => describeChangeCount(row.changedFiles).length));
    const groups: Array<{ folder: string; rows: SubmoduleView[] }> = [];
    for (const row of shown) {
      const folder = row.path === "." ? "" : row.path.includes("/") ? row.path.slice(0, row.path.lastIndexOf("/")) : "";
      const last = groups[groups.length - 1];
      if (last && last.folder === folder) last.rows.push(row);
      else groups.push({ folder, rows: [row] });
    }
    const column = createElement("div", { class: "submodules-column" });
    column.style.setProperty("--changes-width", `${countWidth}ch`);
    for (const group of groups) {
      const box = createElement("div", { class: "submodules-group" });
      if (group.folder) box.append(createElement("div", { class: "submodules-folder" }, `${group.folder}/`));
      for (const row of group.rows) box.append(createSubmoduleRow(row, row.path === highlighted));
      column.append(box);
    }
    const noSubmodules = !filter.value.trim() && all.length === 1;
    list.replaceChildren(column, ...(noSubmodules ? [createElement("div", { class: "submodules-empty" }, "this repo has no submodules")] : []));
  };
  const createSubmoduleRow = (row: SubmoduleView, isHighlighted: boolean) => {
    const unpushed = describeUnpushedCount(row.unpushedCommits);
    const element = createElement(
      "div",
      { class: `submodule-row${isHighlighted ? " highlighted" : ""}${unpushed ? " unpushed" : ""}`, title: `Review ${row.path}` },
      createElement("div", { class: "submodule-line" },
        createElement("span", { class: `submodule-changes${row.changedFiles > 0 ? " changed" : ""}` }, describeChangeCount(row.changedFiles)),
        createElement("span", { class: "submodule-name" }, row.name)),
      unpushed ? createElement("div", { class: "submodule-unpushed" }, unpushed) : "",
    );
    element.addEventListener("click", () => openSubmoduleReview(row));
    // moon's shell button sits outside the row, to its right (submodules.rs:110).
    const shell = createElement("button", { class: "submodule-shell", title: `Open a shell in ${row.path === "." ? "the repo root" : row.path}` }, "[shell]");
    shell.addEventListener("click", () => requestShellAtRepo(row.path));
    return createElement("div", { class: "submodule-row-line" }, element, shell);
  };
  // ↑ ↓ walk the rows from the box, Enter opens the one walked to, else the first match.
  filter.addEventListener("keydown", (event) => {
    const shown = listShownRows();
    const at = shown.findIndex((row) => row.path === highlighted);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = event.key === "ArrowDown" ? Math.min(at + 1, shown.length - 1) : Math.max(at - 1, 0);
      highlighted = shown[next]?.path ?? null;
      render();
    } else if (event.key === "Enter") {
      const row = shown[at] ?? (filter.value.trim() ? shown[0] : undefined);
      if (row) openSubmoduleReview(row);
    } else if (event.key === "Escape" && filter.value) {
      filter.value = "";
      render();
    }
  });
  filter.addEventListener("input", () => {
    highlighted = null;
    render();
  });
  const refresh = () => {
    api.listSubmodules().then((rows) => {
      all = rows;
      render();
    }, showError);
  };
  list.append(createElement("div", { class: "submodules-empty" }, "looking for submodules…"));
  refresh();
  return { element, refresh };
}

/** The submodules the palette last heard of: moon polls them for its rows of changed ones. */
let knownSubmodules: SubmoduleView[] = [];

export function readKnownSubmodules(): SubmoduleView[] {
  return knownSubmodules;
}

/** Ask the server again, and call `onChange` once the answer differs from what was known. */
export function refreshKnownSubmodules(onChange: () => void): void {
  api.listSubmodules().then((rows) => {
    const changed = JSON.stringify(rows) !== JSON.stringify(knownSubmodules);
    knownSubmodules = rows;
    if (changed) onChange();
  }, () => undefined);
}

/** A review link's plain click opens it in a frame tab; ⌘-, ctrl-, shift- and middle-clicks keep the browser tab. */
export function openReviewFromClick(event: MouseEvent, url: string, title: string): void {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
  event.preventDefault();
  openReviewPane(url, title);
}

// The tree of the repo's files at the left of a file tab (moon's file_tree.rs): one tree for
// the page, shared by every file tab - shown or not, how wide, which folders are open - and
// each tab draws it with its own file marked. ‹ › go back and forward through the files shown.

import { createElement } from "../dom_helpers.js";
import { filesApi } from "./files_api.js";
import { createQuietButton } from "./passphrase_ask.js";

const STARTING_WIDTH = 240;
const NARROWEST = 140;
const AT_MOST_OF_THE_PANE = 0.6;
const INDENT = 12;
const SIDE = 10;
/** How long the file list is trusted before it is asked for again. */
const LISTED_FOR_MS = 4000;
const HISTORY_LIMIT = 64;
const FIND_LIMIT = 50;
const STORAGE_KEY = "moontasks.fileTree";

interface TreeRow {
  depth: number;
  name: string;
  path: string;
  kind: "folder" | "file" | "note";
  open: boolean;
  ignored: boolean;
}

interface StoredTree {
  shown: boolean;
  width: number;
  showIgnored: boolean;
  open: string[];
}

export interface FileTreeHost {
  openFileFromTree(path: string): void;
}

/** The page's one tree state, and the trees drawn from it. */
class SharedFileTree {
  shown = true;
  width = STARTING_WIDTH;
  showIgnored = false;
  filter = "";
  readonly open = new Set<string>();
  files: string[] | null = null;
  ignored = new Set<string>();
  error: string | null = null;
  private listedAt = 0;
  private listing = false;
  private filtered: { query: string; showIgnored: boolean; paths: string[] | null; error: string | null } | null = null;
  private revealed: string | null = null;
  scrollToRevealed = false;
  readonly history: string[] = [];
  historyAt = -1;
  private stepping = false;
  private readonly redrawers = new Set<() => void>();

  constructor() {
    try {
      const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as Partial<StoredTree> | null;
      if (stored) {
        this.shown = stored.shown ?? true;
        this.width = stored.width ?? STARTING_WIDTH;
        this.showIgnored = stored.showIgnored ?? false;
        for (const folder of stored.open ?? []) this.open.add(folder);
      }
    } catch {
      // a broken entry is the default tree
    }
  }

  saveTreeState(): void {
    const stored: StoredTree = { shown: this.shown, width: this.width, showIgnored: this.showIgnored, open: [...this.open] };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
  }

  subscribeRedraw(redraw: () => void): () => void {
    this.redrawers.add(redraw);
    return () => this.redrawers.delete(redraw);
  }

  redrawAllTrees(): void {
    for (const redraw of this.redrawers) redraw();
  }

  /** Ask for the file list again when it is older than LISTED_FOR_MS. */
  refreshFileListIfStale(): void {
    if (this.listing || Date.now() - this.listedAt < LISTED_FOR_MS) return;
    this.listing = true;
    filesApi.listFiles(this.showIgnored).then(({ files, ignored }) => {
      const changed = files.join("\n") !== (this.files ?? []).join("\n");
      this.files = files;
      this.ignored = new Set(ignored);
      this.error = null;
      if (changed) this.redrawAllTrees();
    }, (error: unknown) => {
      // A list from before stays up: better shown as it was than emptied.
      this.error = error instanceof Error ? error.message : String(error);
      this.redrawAllTrees();
    }).finally(() => {
      this.listing = false;
      this.listedAt = Date.now();
    });
  }

  forgetFileList(): void {
    this.listedAt = 0;
  }

  /** Unfold the tree down to `path` once, as its tab comes forward. */
  revealFileInTree(path: string): void {
    if (this.revealed === path) return;
    this.revealed = path;
    this.scrollToRevealed = true;
    for (const folder of listAncestorFolders(path)) this.open.add(folder);
    this.saveTreeState();
  }

  /** A file came to the front: it goes into the history, as a browser's pages do. */
  noteFileShown(path: string): void {
    if (this.stepping) {
      this.stepping = false;
      return;
    }
    if (this.history[this.historyAt] === path) return;
    this.history.splice(this.historyAt + 1);
    this.history.push(path);
    if (this.history.length > HISTORY_LIMIT) this.history.shift();
    this.historyAt = this.history.length - 1;
  }

  stepThroughHistory(by: number): string | null {
    const target = this.historyAt + by;
    const path = this.history[target];
    if (path === undefined) return null;
    this.historyAt = target;
    this.stepping = true;
    return path;
  }

  /** The rows a filter found, asking the palette's file search when the query changes. */
  readFilteredRows(): { rows: TreeRow[]; note: string | null } {
    const query = this.filter.trim();
    if (!this.filtered || this.filtered.query !== query || this.filtered.showIgnored !== this.showIgnored) {
      const asked = { query, showIgnored: this.showIgnored, paths: null as string[] | null, error: null as string | null };
      this.filtered = asked;
      filesApi.findFiles(query, this.showIgnored).then(({ files }) => {
        asked.paths = files;
      }, (error: unknown) => {
        asked.error = error instanceof Error ? error.message : String(error);
      }).finally(() => this.redrawAllTrees());
    }
    const { paths, error } = this.filtered;
    if (error) return { rows: [], note: error };
    if (!paths) return { rows: [], note: "searching…" };
    if (!paths.length) return { rows: [], note: "no file matches" };
    return { rows: layOutFilteredRows(paths), note: paths.length >= FIND_LIMIT ? `first ${paths.length} shown - keep typing` : null };
  }

  readTreeRows(): { rows: TreeRow[]; note: string | null } {
    if (this.error && !this.files) return { rows: [], note: this.error };
    if (!this.files) return { rows: [], note: "loading…" };
    return { rows: layOutTreeRows(this.files, this.open, this.ignored, this.showIgnored), note: null };
  }
}

export const sharedFileTree = new SharedFileTree();

/** Every folder `path` is under, from the root down: `src`, `src/browser`. */
export function listAncestorFolders(path: string): string[] {
  const parts = path.split("/");
  return parts.slice(1).map((_, index) => parts.slice(0, index + 1).join("/"));
}

interface FolderNode {
  folders: Map<string, FolderNode>;
  files: string[];
}

/** The open folders' rows, folders first, each level alphabetical (case-insensitive). */
function layOutTreeRows(files: string[], open: Set<string>, ignored: Set<string>, showIgnored: boolean): TreeRow[] {
  const root: FolderNode = { folders: new Map(), files: [] };
  for (const path of files) {
    if (!showIgnored && ignored.has(path)) continue;
    const parts = path.split("/");
    let node = root;
    for (const part of parts.slice(0, -1)) {
      let next = node.folders.get(part);
      if (!next) node.folders.set(part, (next = { folders: new Map(), files: [] }));
      node = next;
    }
    node.files.push(parts[parts.length - 1]!);
  }
  const rows: TreeRow[] = [];
  const byName = (a: string, b: string) => a.toLowerCase().localeCompare(b.toLowerCase());
  const walk = (node: FolderNode, folder: string, depth: number) => {
    for (const name of [...node.folders.keys()].sort(byName)) {
      const path = folder ? `${folder}/${name}` : name;
      const isOpen = open.has(path);
      const ignoredFolder = isFolderAllIgnored(node.folders.get(name)!, path, ignored);
      rows.push({ depth, name, path, kind: "folder", open: isOpen, ignored: ignoredFolder });
      if (isOpen) walk(node.folders.get(name)!, path, depth + 1);
    }
    for (const name of [...node.files].sort(byName)) {
      const path = folder ? `${folder}/${name}` : name;
      rows.push({ depth, name, path, kind: "file", open: false, ignored: ignored.has(path) });
    }
  };
  walk(root, "", 0);
  return rows;
}

function isFolderAllIgnored(node: FolderNode, folder: string, ignored: Set<string>): boolean {
  if (!ignored.size) return false;
  return node.files.every((name) => ignored.has(`${folder}/${name}`))
    && [...node.folders.entries()].every(([name, child]) => isFolderAllIgnored(child, `${folder}/${name}`, ignored));
}

/** The paths a filter found, as a tree with every folder on the way open. */
function layOutFilteredRows(paths: string[]): TreeRow[] {
  const shown = new Set<string>();
  const rows: TreeRow[] = [];
  for (const path of [...paths].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))) {
    const parts = path.split("/");
    for (let depth = 0; depth < parts.length - 1; depth++) {
      const folder = parts.slice(0, depth + 1).join("/");
      if (shown.has(folder)) continue;
      shown.add(folder);
      rows.push({ depth, name: parts[depth]!, path: folder, kind: "folder", open: true, ignored: false });
    }
    rows.push({ depth: parts.length - 1, name: parts[parts.length - 1]!, path, kind: "file", open: false, ignored: false });
  }
  return rows;
}

/** One tab's drawing of the shared tree, with its own file marked. */
export class FileTreeView {
  readonly element: HTMLElement;
  private readonly rowsElement: HTMLElement;
  private readonly filterInput: HTMLInputElement;
  private readonly arrows: HTMLElement;
  private readonly unsubscribe: () => void;

  constructor(
    private currentPath: string,
    private readonly host: FileTreeHost,
    private readonly readPaneWidth: () => number,
    /** Whether this tab shows its tree: the shared [files] switch, unless the tab keeps its own. */
    private readonly isTreeShown: () => boolean = () => sharedFileTree.shown,
  ) {
    this.filterInput = createElement("input", { class: "file-tree-filter", placeholder: "filter…", spellcheck: "false" });
    this.filterInput.addEventListener("input", () => {
      sharedFileTree.filter = this.filterInput.value;
      sharedFileTree.redrawAllTrees();
    });
    this.filterInput.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      this.filterInput.value = sharedFileTree.filter = "";
      this.filterInput.blur();
      sharedFileTree.redrawAllTrees();
    });
    this.arrows = createElement("span", { class: "file-tree-arrows" });
    this.rowsElement = createElement("div", { class: "file-tree-rows" });
    const footer = createElement(
      "div",
      { class: "file-tree-footer" },
      createQuietButton("[collapse all]", "Fold every folder", () => {
        sharedFileTree.open.clear();
        sharedFileTree.saveTreeState();
        sharedFileTree.redrawAllTrees();
      }),
      createElement("span", { class: "file-tree-ignored-slot" }),
    );
    const edge = createElement("div", { class: "file-tree-edge" });
    this.element = createElement(
      "aside",
      { class: "file-tree" },
      createElement("div", { class: "file-tree-heading" }, this.arrows, createElement("span", { class: "file-tree-title" }, "FILES")),
      createElement("div", { class: "file-tree-filter-row" }, this.filterInput),
      this.rowsElement,
      footer,
      edge,
    );
    this.dragTreeEdge(edge);
    this.unsubscribe = sharedFileTree.subscribeRedraw(() => this.drawFileTree());
  }

  setCurrentPath(path: string): void {
    this.currentPath = path;
  }

  /** Pointer drag on the right edge: wider or narrower, never past 60% of the tab. */
  private dragTreeEdge(edge: HTMLElement): void {
    edge.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      edge.setPointerCapture(event.pointerId);
      const startX = event.clientX;
      const startWidth = this.element.getBoundingClientRect().width;
      edge.classList.add("dragging");
      const move = (moved: PointerEvent) => {
        sharedFileTree.width = clampTreeWidth(startWidth + moved.clientX - startX, this.readPaneWidth());
        sharedFileTree.redrawAllTrees();
      };
      const up = () => {
        edge.classList.remove("dragging");
        edge.removeEventListener("pointermove", move);
        edge.removeEventListener("pointerup", up);
        sharedFileTree.saveTreeState();
      };
      edge.addEventListener("pointermove", move);
      edge.addEventListener("pointerup", up);
    });
  }

  drawFileTree(): void {
    const shown = this.isTreeShown();
    this.element.classList.toggle("hidden", !shown);
    if (!shown) return;
    this.element.style.width = `${clampTreeWidth(sharedFileTree.width, this.readPaneWidth())}px`;
    if (this.filterInput.value !== sharedFileTree.filter) this.filterInput.value = sharedFileTree.filter;
    this.drawHistoryArrows();
    const ignoredSlot = this.element.querySelector(".file-tree-ignored-slot")!;
    ignoredSlot.replaceChildren(createQuietButton(
      sharedFileTree.showIgnored ? "[hide ignored]" : "[show ignored]",
      "Files git ignores - target/, node_modules/ - shown dimmed, or left out",
      () => {
        sharedFileTree.showIgnored = !sharedFileTree.showIgnored;
        sharedFileTree.forgetFileList();
        sharedFileTree.saveTreeState();
        sharedFileTree.refreshFileListIfStale();
        sharedFileTree.redrawAllTrees();
      },
    ));
    const filtering = sharedFileTree.filter.trim() !== "";
    const { rows, note } = filtering ? sharedFileTree.readFilteredRows() : sharedFileTree.readTreeRows();
    const scroll = this.rowsElement.scrollTop;
    const drawn: HTMLElement[] = rows.map((row) => this.drawTreeRow(row, filtering));
    if (note) drawn.push(createElement("div", { class: "file-tree-note" }, note));
    this.rowsElement.replaceChildren(...drawn);
    this.rowsElement.scrollTop = scroll;
    const current = this.rowsElement.querySelector<HTMLElement>(".file-tree-row.current");
    if (current && sharedFileTree.scrollToRevealed && this.element.isConnected && this.element.offsetParent) {
      current.scrollIntoView({ block: "center" });
      sharedFileTree.scrollToRevealed = false;
    }
  }

  private drawTreeRow(row: TreeRow, filtering: boolean): HTMLElement {
    const current = row.kind === "file" && row.path === this.currentPath;
    const element = createElement("div", {
      class: `file-tree-row ${row.kind}${current ? " current" : ""}${row.ignored ? " ignored" : ""}`,
      title: row.path,
    });
    element.style.paddingLeft = `${SIDE + row.depth * INDENT}px`;
    const chevron = createElement("span", { class: `file-tree-chevron${row.kind === "folder" ? (row.open ? " open" : " folded") : ""}` });
    element.append(chevron, createElement("span", { class: "file-tree-name" }, row.name));
    element.addEventListener("click", () => {
      if (row.kind === "file") return this.host.openFileFromTree(row.path);
      if (row.kind !== "folder" || filtering) return;
      if (!sharedFileTree.open.delete(row.path)) sharedFileTree.open.add(row.path);
      sharedFileTree.saveTreeState();
      sharedFileTree.redrawAllTrees();
    });
    return element;
  }

  /** ‹ ›: back and forward through the files shown, each saying where it goes. */
  private drawHistoryArrows(): void {
    const { history, historyAt } = sharedFileTree;
    const arrow = (by: -1 | 1) => {
      const target = history[historyAt + by];
      const name = target?.slice(target.lastIndexOf("/") + 1);
      const button = createElement("button", {
        class: `file-tree-arrow${target ? "" : " nowhere"}`,
        type: "button",
        title: target ? `${by < 0 ? "Back to" : "Forward to"} ${name}` : by < 0 ? "Nothing to go back to" : "Nothing to go forward to",
      });
      button.innerHTML = by < 0
        ? '<svg viewBox="0 0 12 16"><path d="M8 4L4.5 8 8 12"/></svg>'
        : '<svg viewBox="0 0 12 16"><path d="M4 4l3.5 4L4 12"/></svg>';
      button.addEventListener("click", () => {
        const path = sharedFileTree.stepThroughHistory(by);
        if (path) this.host.openFileFromTree(path);
      });
      return button;
    };
    this.arrows.replaceChildren(arrow(-1), arrow(1));
  }

  disposeFileTree(): void {
    this.unsubscribe();
  }
}

function clampTreeWidth(width: number, paneWidth: number): number {
  const widest = Math.max(paneWidth * AT_MOST_OF_THE_PANE, NARROWEST);
  return Math.min(Math.max(width, NARROWEST), widest);
}

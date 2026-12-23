// The palette, as in moon: one list in sections - commands, the quick task made of what is
// typed, files, then content matches. ⌘K and ⌘⇧P open it on commands, ⌘P on files. The two
// searches have a list of their own each, a switch at the line's end and Tab between them.

import type { PathCompletion } from "../board_types.js";
import { api } from "./api_client.js";
import { createElement } from "./dom_helpers.js";
import {
  buildCommandRows,
  buildCommandSections,
  buildContentRow,
  buildCreatePathRow,
  buildFileRow,
  buildFolderRow,
  buildQuickTaskSection,
  type ClosePalette,
  type PaletteContext,
  type PaletteMode,
  type PaletteRow,
  type PaletteSection,
} from "./palette_rows.js";
import { buildRowElement, buildSectionHeader } from "./palette_row_elements.js";
import {
  findGoneThings,
  hasPaletteHistory,
  HistoryCursor,
  isPaletteShellOn,
  listShownEntries,
  loadPaletteHistory,
  recordInPaletteHistory,
  SEARCH_LABEL,
  type HistoryReach,
  type ShownEntry,
} from "./palette_history.js";
import { completeTypedLine, findPathToCreate, isTypedPath, mergeFoundPaths, type FoundPath } from "./palette_paths.js";
import { renderHistoryBox } from "./palette_history_box.js";
import { buildShellSection, readShellLine, ShellOutputBox } from "./palette_shell.js";
import { refreshKnownSubmodules } from "./review_pane.js";
import { isControlKeyTypedInTerminal } from "./terminal_chords.js";

export type { PaletteContext } from "./palette_rows.js";

const SEARCH_PAUSE_MS = 120;
const SEARCH_MIN_CHARS = 2;
/** How many of a search's rows the command list shows, as in moon: the rest are a Tab away. */
const FILE_ROWS_IN_COMMANDS = 3;
const CONTENT_ROWS_IN_COMMANDS = 2;
const FILE_LIMIT = 50;

const HINTS: Record<PaletteMode, string> = {
  all: "Execute a command…",
  files: "Open a file by name, or by a path: src/*.ts, ../, ~/, /…",
  contents: "Find text in the files…",
};
const EMPTY_MESSAGES: Record<PaletteMode, string> = {
  all: "nothing matches",
  files: "no file of the repo has that name",
  contents: "no file of the repo holds that text",
};

/** What one of the two searches has found for the query it was last asked. */
interface SearchState<T> {
  found: T[];
  busy: boolean;
  error: string | null;
  /** The query and scope it answers, once it is done: an empty answer rules out narrower queries. */
  searched?: { query: string; includeIgnored: boolean };
}

/** moon's file_names::narrows: extending literal terms keeps their text; a regex or wildcard can match new paths. */
function doesFileQueryNarrow(previous: string, next: string): boolean {
  const isPattern = (query: string) => /[*?]/.test(query) || (query.trim().startsWith("/") && query.trim().endsWith("/") && query.trim().length > 2);
  // A typed path goes into folders: `src/..` finds nothing, `src/../` does.
  return !isTypedPath(next) && !isPattern(previous) && !isPattern(next) && next.trimStart().startsWith(previous.trim());
}

/** moon's file_contents::narrows: contents match literally. */
function doesContentQueryNarrow(previous: string, next: string): boolean {
  return previous.length > 0 && next.includes(previous);
}

/** Whether a done, empty search also answers `query` in the same scope (3b6306e). */
function isRuledOut(search: SearchState<unknown>, query: string, narrows: (previous: string, next: string) => boolean): boolean {
  return !search.busy && !search.error && !search.found.length && !!search.searched
    && search.searched.includeIgnored === includeIgnored && narrows(search.searched.query, query);
}

/** Where the pointer last was, noted after the rows saw the move. */
let pointerAt: { x: number; y: number } | null = null;
window.addEventListener("pointermove", (event) => {
  pointerAt = { x: event.clientX, y: event.clientY };
});

/** The palette open now, put away before another opens. */
let closeOpenPalette: ClosePalette | null = null;

/** Whether the searches read the files .gitignore leaves out. Kept while the page is open. */
let includeIgnored = false;

let installedContext: PaletteContext | null = null;

/** Opens the palette in `mode`, as its chords do: what the menu bar's items call. */
export function openPaletteInMode(mode: PaletteMode): void {
  if (installedContext) openCommandPalette(installedContext, mode);
}

export function installCommandPalette(context: PaletteContext): void {
  installedContext = context;
  const isMac = navigator.platform.toLowerCase().includes("mac");
  // Captured before the terminal or the browser sees it: ⌘P is not printing here.
  window.addEventListener(
    "keydown",
    (event) => {
      // M-x, as in Emacs: a second binding for the commands that reaches into a terminal too.
      if (event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey && event.code === "KeyX") {
        event.preventDefault();
        event.stopPropagation();
        openCommandPalette(context, "all");
        return;
      }
      const modifier = isMac ? event.metaKey : event.ctrlKey;
      if (!modifier || event.altKey || isControlKeyTypedInTerminal(event)) return;
      const key = event.key.toLowerCase();
      // ⌘K and ⌘⇧P open the commands, ⌘P the file finder.
      if (event.shiftKey ? key !== "p" : key !== "k" && key !== "p") return;
      event.preventDefault();
      event.stopPropagation();
      openCommandPalette(context, key === "p" && !event.shiftKey ? "files" : "all");
    },
    { capture: true },
  );
}

function openCommandPalette(context: PaletteContext, startMode: PaletteMode, startQuery = ""): void {
  closeOpenPalette?.(false);
  document.querySelector(".palette")?.remove();
  let mode = startMode;
  const input = createElement("input", { class: "palette-input", spellcheck: "false", autocomplete: "off" });
  input.value = startQuery;
  const switchElement = createElement("div", { class: "palette-switch" });
  const searchLabel = createElement("span", { class: "palette-history-search hidden" }, SEARCH_LABEL);
  const line = createElement("div", { class: "palette-line" }, searchLabel, input, switchElement);
  const scopeBox = createElement("input", { type: "checkbox" });
  scopeBox.checked = includeIgnored;
  const scope = createElement("label", { class: "palette-scope" }, scopeBox, "include gitignored");
  const list = createElement("div", { class: "palette-list" });
  const historyBox = createElement("div", { class: "palette-history hidden" });
  const output = new ShellOutputBox();
  const palette = createElement("div", { class: "palette" }, historyBox, line, scope, list, output.element);
  const previousFocus = document.activeElement as HTMLElement | null;
  document.body.append(palette);
  input.focus();

  let rows: PaletteRow[] = [];
  let rowKinds: PaletteSection["kind"][] = [];
  let highlighted = 0;
  let files: SearchState<FoundPath> & { completion?: PathCompletion } = { found: [], busy: false, error: null };
  let contents: SearchState<{ path: string; line: number; text: string }> = { found: [], busy: false, error: null };
  let searchTimer: number | undefined;
  let searchGeneration = 0;
  /** Ends the content search under way: a newer one, or the palette closing, makes it useless. */
  let contentsSearch = new AbortController();
  /** Tab was pressed on a typed path before its rows were in: they complete it as they come. */
  let tabWaits = false;
  const cursor = new HistoryCursor();
  let shownEntries: ShownEntry[] = [];
  /** The tallest the list has been since something was typed: it does not shrink and grow with each key. */
  let keptListHeight = 0;
  /** Where the pointer last was: only a pointer that moved takes the highlight (9458817). */
  let lastPointer: { x: number; y: number } | null = null;

  const closePalette: ClosePalette = (restoreFocus = true) => {
    window.clearTimeout(searchTimer);
    searchGeneration += 1;
    contentsSearch.abort();
    output.throwAway();
    palette.remove();
    document.removeEventListener("pointerdown", closeOnOutsidePointer, true);
    window.removeEventListener("keydown", takeEscape, true);
    if (closeOpenPalette === closePalette) closeOpenPalette = null;
    if (restoreFocus) previousFocus?.focus();
  };
  closeOpenPalette = closePalette;
  // Esc wherever the keyboard is - the switch, the box, a terminal under it: first the
  // history box back to faint, then the palette away.
  const takeEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    if (cursor.active) {
      cursor.rest();
      renderRows();
    } else closePalette();
  };
  window.addEventListener("keydown", takeEscape, true);
  const closeOnOutsidePointer = (event: PointerEvent) => {
    if (!palette.contains(event.target as Node)) closePalette(false);
  };
  document.addEventListener("pointerdown", closeOnOutsidePointer, true);

  const switchMode = (to: PaletteMode) => {
    mode = to;
    highlighted = 0;
    files = { found: [], busy: false, error: null };
    contents = { found: [], busy: false, error: null };
    renderLine();
    renderRows();
    searchRepo();
    input.focus();
  };

  /** Put a path on the finder's line, and list what completes it. */
  const typeFilePath = (path: string) => {
    input.value = path;
    switchMode("files");
    input.setSelectionRange(path.length, path.length);
    input.scrollLeft = input.scrollWidth;
  };
  /** A shell's Tab on a typed path; false when the line is no path, or nothing is there to complete it with. */
  const completeTypedPath = (): boolean => {
    if (mode !== "files" || !isTypedPath(input.value)) return false;
    const typed = input.value.trim();
    // The rows up are an earlier line's until this one's are in: Tab waits for them.
    tabWaits = !files.error && (files.busy || files.searched?.query !== typed);
    if (tabWaits) return true;
    const completed = completeTypedLine(typed, files.completion, files.found[highlighted]);
    if (completed !== null) typeFilePath(completed);
    return completed !== null || files.found.length > 0;
  };

  const renderLine = () => {
    input.placeholder = HINTS[mode];
    searchLabel.classList.toggle("hidden", !cursor.searching);
    line.classList.toggle("searching-history", cursor.searching);
    // A line of shell searches nothing: no box for what the searches read.
    scope.classList.toggle("hidden", mode === "all" && readShellLine(input.value, isPaletteShellOn()) !== null);
    const searching = mode !== "all";
    switchElement.classList.toggle("hidden", !searching);
    line.classList.toggle("with-switch", searching);
    switchElement.replaceChildren(
      ...(["files", "contents"] as const).map((to) => {
        const side = createElement("span", { class: `palette-switch-side${to === mode ? " on" : ""}` }, to === "files" ? "files" : "content");
        side.addEventListener("pointerdown", (event) => {
          event.preventDefault();
          if (to !== mode) switchMode(to);
        });
        return side;
      }),
    );
  };

  const buildSections = (): PaletteSection[] => {
    const query = input.value;
    const repoPath = context.readBoard()?.repoPath ?? "";
    const fileRows = files.found.map((found) =>
      found.kind === "folder" ? buildFolderRow(found.line, typeFilePath) : buildFileRow(found.path, found.line ?? found.path, repoPath, closePalette));
    const contentRows = contents.found.map((match) => buildContentRow(match, repoPath, includeIgnored, closePalette));
    if (mode === "files") {
      // Once the search is in: a typed path that names nothing can be created.
      const toCreate = files.busy || files.error ? null : findPathToCreate(query, files.found);
      const createRows = toCreate ? [buildCreatePathRow(toCreate, repoPath, typeFilePath, closePalette)] : [];
      return [{ kind: "files", header: null, rows: [...fileRows, ...createRows], keepsEnd: true }];
    }
    if (mode === "contents") return [{ kind: "contents", header: null, rows: contentRows, keepsEnd: true }];
    // A line of shell lists nothing else.
    const shellLine = readShellLine(query, isPaletteShellOn());
    if (shellLine !== null) return [buildShellSection(shellLine, () => output.startLine(shellLine))];
    const sections = [...buildCommandSections(context, query, closePalette), ...buildQuickTaskSection(context, query, closePalette)];
    if (query.trim().length < SEARCH_MIN_CHARS) return sections;
    const searched = (kind: "files" | "contents", label: string, search: SearchState<unknown>, found: PaletteRow[], shown: number) => {
      if (search.error) return [{ kind, header: { label, count: "", more: search.error }, rows: [], keepsEnd: true }];
      if (!search.busy && !found.length) return [];
      const plus = kind === "files" && search.found.length >= FILE_LIMIT ? "+" : "";
      const count = search.busy ? "…" : `${found.length}${plus}`;
      const more = found.length > shown ? `+${found.length - shown}${plus} · Tab` : undefined;
      return [{ kind, header: { label, count, ...(more ? { more } : {}) }, rows: found.slice(0, shown), keepsEnd: true }];
    };
    return [
      ...sections,
      ...searched("files", "Files", files, fileRows, FILE_ROWS_IN_COMMANDS),
      ...searched("contents", "Contents", contents, contentRows, CONTENT_ROWS_IN_COMMANDS),
    ];
  };

  const describeReach = (): HistoryReach => ({ context, commandRows: buildCommandRows(context, closePalette), closePalette: () => closePalette() });
  /** Run a row of the list, kept in the history as just run. */
  const runRow = (row: PaletteRow) => {
    if (row.history) recordInPaletteHistory(row.history, findGoneThings(describeReach()));
    row.run();
  };
  /** Run an entry again: it is recorded as the newest, the box goes back to faint. A line of shell runs under the palette. */
  const runEntry = (index: number) => {
    const entry = shownEntries[index];
    if (!entry) return;
    cursor.rest();
    if (entry.shellLine !== null) {
      input.value = `! ${entry.shellLine}`;
      output.startLine(entry.shellLine);
      renderLine();
      renderRows();
      return;
    }
    recordInPaletteHistory(entry.thing, findGoneThings(describeReach()));
    entry.run();
  };
  const renderHistory = () => {
    const shown = mode === "all" && hasPaletteHistory();
    historyBox.classList.toggle("hidden", !shown);
    shownEntries = shown ? listShownEntries(describeReach(), input.value, readShellLine(input.value, isPaletteShellOn())) : [];
    if (shown) renderHistoryBox(historyBox, shownEntries, cursor, runEntry);
    output.followTypedLine(readShellLine(input.value, isPaletteShellOn()));
  };
  /** While something is typed the list keeps the tallest it has been; the whole list of an empty query does not count. */
  const keepListHeight = () => {
    list.style.minHeight = "";
    if (!input.value) {
      keptListHeight = 0;
      return;
    }
    keptListHeight = Math.max(keptListHeight, list.offsetHeight);
    list.style.minHeight = `${keptListHeight}px`;
  };

  const renderRows = () => {
    cursor.followQuery(input.value);
    renderLine();
    const sections = buildSections();
    rows = sections.flatMap((section) => section.rows);
    rowKinds = sections.flatMap((section) => section.rows.map(() => section.kind));
    highlighted = Math.min(highlighted, Math.max(0, rows.length - 1));
    let index = 0;
    list.replaceChildren(
      ...sections.flatMap((section) => {
        const header = section.header ? [buildSectionHeader(section, () => switchMode(section.kind === "files" ? "files" : "contents"))] : [];
        const elements = section.rows.map((row) => {
          const at = index++;
          const element = buildRowElement(row, section.keepsEnd, at === highlighted);
          element.addEventListener("pointermove", (event) => {
            // A row takes the highlight only from a pointer that moved onto it: one resting
            // over the list would take it back from the keyboard as rows change under it.
            if (pointerAt && pointerAt.x === event.clientX && pointerAt.y === event.clientY) return;
            if (highlighted === at) return;
            highlighted = at;
            renderRows();
          });
          element.addEventListener("click", () => runRow(row));
          return element;
        });
        return [...header, ...elements];
      }),
    );
    if (mode === "files" && files.completion?.more) {
      list.append(createElement("div", { class: "palette-empty" }, `${files.completion.more} more: keep typing to narrow them`));
    }
    list.querySelector(".highlighted")?.scrollIntoView({ block: "nearest" });
    if (!rows.length && !sections.some((section) => section.header)) {
      const waiting = (mode === "files" && files.busy) || (mode === "contents" && contents.busy);
      const short = mode === "contents" && input.value.trim().length < SEARCH_MIN_CHARS;
      const error = mode === "files" ? files.error : mode === "contents" ? contents.error : null;
      const message = error ?? (short ? "type what to look for in the files" : waiting ? "searching…" : EMPTY_MESSAGES[mode]);
      list.append(createElement("div", { class: "palette-empty" }, message));
    }
    keepListHeight();
    renderHistory();
  };

  const searchRepo = () => {
    const query = input.value.trim();
    const generation = ++searchGeneration;
    contentsSearch.abort();
    contentsSearch = new AbortController();
    // A line of shell is not looked for in the repo.
    const typingShell = mode === "all" && readShellLine(query, isPaletteShellOn()) !== null;
    const wantsFiles = !typingShell && (mode === "files" || (mode === "all" && query.length >= SEARCH_MIN_CHARS));
    const wantsContents = !typingShell && mode !== "files" && query.length >= SEARCH_MIN_CHARS;
    // A done, empty search answers the narrower query too: it is kept rather than asked again.
    const filesRuledOut = wantsFiles && isRuledOut(files, query, doesFileQueryNarrow);
    const contentsRuledOut = wantsContents && isRuledOut(contents, query, doesContentQueryNarrow);
    const asked = { query, includeIgnored };
    if (!filesRuledOut) files = { found: wantsFiles ? files.found : [], busy: wantsFiles, error: null };
    if (!contentsRuledOut) contents = { found: wantsContents ? contents.found : [], busy: wantsContents, error: null };
    renderRows();
    if (wantsFiles && !filesRuledOut) {
      void api.findFiles(query, includeIgnored).then(
        (answer) => {
          if (generation !== searchGeneration) return;
          const { completion } = answer;
          files = { found: mergeFoundPaths(query, answer.files.slice(0, FILE_LIMIT), completion), busy: false, error: null, searched: asked, completion };
          renderRows();
          if (tabWaits) completeTypedPath();
        },
        (error: unknown) => {
          if (generation !== searchGeneration) return;
          files = { found: [], busy: false, error: error instanceof Error ? error.message : String(error) };
          renderRows();
        },
      );
    }
    if (wantsContents && !contentsRuledOut) {
      void api.searchContents(query, includeIgnored, contentsSearch.signal).then(
        (answer) => {
          if (generation !== searchGeneration) return;
          contents = { found: answer.matches, busy: false, error: null, searched: asked };
          renderRows();
        },
        () => {
          if (generation !== searchGeneration) return;
          contents = { found: [], busy: false, error: null };
          renderRows();
        },
      );
    }
  };

  scopeBox.addEventListener("change", () => {
    includeIgnored = scopeBox.checked;
    searchRepo();
    input.focus();
  });
  input.addEventListener("input", () => {
    tabWaits = false;
    highlighted = 0;
    renderRows();
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(searchRepo, SEARCH_PAUSE_MS);
  });
  input.addEventListener("keydown", (event) => {
    if (takeHistoryKey(event)) {
      event.preventDefault();
      renderRows();
      return;
    }
    if (event.key === "ArrowDown" || (event.ctrlKey && event.key === "n")) {
      highlighted = Math.min(highlighted + 1, rows.length - 1);
      renderRows();
    } else if (event.key === "ArrowUp" || (event.ctrlKey && event.key === "p")) {
      highlighted = Math.max(highlighted - 1, 0);
      renderRows();
    } else if (event.key === "Enter") {
      const row = rows[highlighted];
      if (row) runRow(row);
    }
    else if (event.key === "Tab") {
      // Tab completes a typed path, else flips the switch between the two searches; on a found
      // file or line in the command list, it opens that search's whole list on the same query.
      if (!event.shiftKey && completeTypedPath()) {
        // the line went on
      } else if (mode !== "all") switchMode(mode === "files" ? "contents" : "files");
      else {
        const kind = rowKinds[highlighted];
        if (!event.shiftKey && (kind === "files" || kind === "contents")) switchMode(kind);
      }
    } else return;
    event.preventDefault();
  });
  /** The keys the history box takes before the list: ↑ from the first row and Ctrl+R into it, ↑ ↓ and Enter in it. */
  const takeHistoryKey = (event: KeyboardEvent): boolean => {
    if (mode !== "all" || !hasPaletteHistory()) return false;
    if (event.ctrlKey && !event.metaKey && event.key.toLowerCase() === "r") {
      cursor.searchOlder(shownEntries.length);
      return true;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    if (event.key === "ArrowUp") return cursor.moveUp(highlighted === 0, shownEntries.length);
    if (event.key === "ArrowDown") return cursor.moveDown();
    if (event.key === "Enter" && cursor.active && shownEntries.length) {
      runEntry(Math.min(cursor.highlighted, shownEntries.length - 1));
      return true;
    }
    return false;
  };
  renderRows();
  if (mode !== "all" || input.value.trim().length >= SEARCH_MIN_CHARS) searchRepo();
  loadPaletteHistory(() => {
    if (palette.isConnected) renderRows();
  });
  refreshKnownSubmodules(() => {
    if (palette.isConnected) renderRows();
  });
}


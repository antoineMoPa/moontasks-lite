// Project › Switch Project… : classic moon's launch screen (src/native/app/draw.rs draw_prompt):
// the logo, the program's name, the folder to open, Open board and New project…, and the recent
// projects under them. Lite's page has no folder picker, so the folder is typed, as on a remote
// moon's launch screen, with Tab completing it. The board stays under the screen: Esc goes back.
// Picking a project sends the window to that repo's board (see src/project/project_switch.ts).
// Project › Open Project… is the same screen, but the project opens in another window.

import type { RecentProject } from "../../board_types.js";
import { createElement, showNote } from "../dom_helpers.js";
import { openFolderInNewWindow } from "./project_new_window.js";
import { elidePath, requestSwitchJson } from "./project_switch_requests.js";
import "./project_switch.css";

/** moon's elide_path at 52 characters, under each recent project's name. */
const PARENT_CHARS = 52;
const SUGGEST_PAUSE_MS = 120;

interface SwitchAnswer {
  url: string | null;
  openedWindow?: boolean;
}

/** The longest start every suggestion shares: what Tab can fill in without choosing. */
export function findSharedStart(words: string[]): string {
  if (!words.length) return "";
  let shared = words[0]!;
  for (const word of words.slice(1)) {
    while (!word.startsWith(shared)) shared = shared.slice(0, -1);
  }
  return shared;
}

function createLogoBlock(): HTMLElement {
  return createElement("div", { class: "switch-logo-block" },
    createElement("img", { class: "switch-logo", src: "/logo-256.png", alt: "" }),
    createElement("div", { class: "switch-name" }, "moontasks"),
  );
}

/** Where the picker starts: the folder typed, or the folder of what is typed so far. */
export function readPickerStart(typed: string): string {
  const trimmed = typed.trim();
  if (!trimmed || trimmed.endsWith("/")) return trimmed;
  return trimmed.slice(0, trimmed.lastIndexOf("/") + 1);
}

let openScreen: HTMLElement | null = null;

export function isSwitchScreenOpen(): boolean {
  return openScreen !== null;
}

export function closeSwitchProjectScreen(): void {
  openScreen?.remove();
  openScreen = null;
}

/** Classic moon's draw_opening: the logo, the name, a spinner and what it is doing. */
function showOpeningScreen(screen: HTMLElement, path: string): void {
  screen.replaceChildren(createElement("div", { class: "switch-column opening" },
    createLogoBlock(),
    createElement("div", { class: "switch-opening-line" },
      createElement("span", { class: "switch-spinner" }),
      createElement("span", { class: "switch-muted" }, "opening the board…"),
    ),
    createElement("div", { class: "switch-muted small" }, path),
  ));
}

/** Where the project picked goes: this window, or another one while this board stays. */
type ProjectDestination = "this_window" | "new_window";

export function openSwitchProjectScreen(): void {
  showProjectScreen("this_window");
}

export function openProjectScreen(): void {
  showProjectScreen("new_window");
}

function showProjectScreen(destination: ProjectDestination): void {
  // The other item picked while one shows: the screen starts again for it.
  closeSwitchProjectScreen();
  const screen = createElement("div", { class: "switch-screen", tabindex: "-1" });
  const column = createElement("div", { class: "switch-column" });
  const input = createElement("input", { class: "switch-path", placeholder: "~/prog/project", autocomplete: "off", spellcheck: "false", list: "switch-folders" });
  const folders = createElement("datalist", { id: "switch-folders" });
  const error = createElement("div", { class: "switch-error" });
  const openButton = createElement("button", { class: "switch-button", type: "button" }, "Open board");
  const chooseButton = createElement("button", { class: "switch-button", type: "button" }, "Choose a folder…");
  const newButton = createElement("button", { class: "switch-button", type: "button" }, "New project…");
  const recent = createElement("div", { class: "switch-recent" });
  const back = createElement("div", { class: "switch-back switch-muted small" });

  const showError = (message: string) => {
    error.textContent = message;
    error.hidden = !message;
  };
  showError("");

  const goToProject = async (path: string, create: boolean) => {
    if (!path.trim()) return showError(create ? "type where the new project goes" : "type the path of a folder");
    showOpeningScreen(screen, path);
    try {
      if (destination === "new_window") {
        await openFolderInNewWindow(path, create);
        // Esc, then the screen opened again meanwhile: that one is not this one's to close.
        if (openScreen === screen) closeSwitchProjectScreen();
        return;
      }
      const answer = await requestSwitchJson<SwitchAnswer>("POST", "/api/projects/switch", { path, create });
      if (answer.url) window.location.href = answer.url;
      else closeSwitchProjectScreen();
      if (answer.openedWindow) showNote(`${path} opened in its own window: its server predates Switch Project…`);
    } catch (failure) {
      screen.replaceChildren(column);
      showError(failure instanceof Error ? failure.message : String(failure));
      input.focus();
    }
  };

  /** The system picker, opened by the server; then the folder picked opens (or is made). */
  const pickThenGo = async (purpose: "open" | "new") => {
    showError("");
    try {
      const { path } = await requestSwitchJson<{ path: string | null }>("POST", "/api/projects/pick", { purpose, from: readPickerStart(input.value) });
      if (!path) return;
      input.value = path;
      await goToProject(path, purpose === "new");
    } catch (failure) {
      showError(failure instanceof Error ? failure.message : String(failure));
    }
  };

  let suggestTimer: number | undefined;
  /** The folders that complete what is typed; errors show under the box. */
  const fetchSuggestions = async (typed: string): Promise<string[]> => {
    try {
      return (await requestSwitchJson<{ folders: string[] }>("GET", `/api/projects/folders?q=${encodeURIComponent(typed)}`)).folders;
    } catch (failure) {
      showError(failure instanceof Error ? failure.message : String(failure));
      return [];
    }
  };
  const refreshSuggestions = async () => {
    const typed = input.value;
    const found = await fetchSuggestions(typed);
    if (input.value !== typed) return;
    folders.replaceChildren(...found.map((folder) => createElement("option", { value: folder })));
  };
  /** A shell's Tab: what every matching folder shares, asked for what is typed right now. */
  const completeTypedFolder = async () => {
    const typed = input.value;
    const found = await fetchSuggestions(typed);
    if (input.value !== typed) return;
    const shared = findSharedStart(found);
    if (shared.length > typed.length) input.value = shared;
    await refreshSuggestions();
  };

  input.addEventListener("input", () => {
    showError("");
    window.clearTimeout(suggestTimer);
    suggestTimer = window.setTimeout(() => void refreshSuggestions(), SUGGEST_PAUSE_MS);
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      void goToProject(input.value, false);
    } else if (event.key === "Tab" && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      void completeTypedFolder();
    }
  });
  openButton.addEventListener("click", () => void goToProject(input.value, false));
  chooseButton.addEventListener("click", () => void pickThenGo("open"));
  // classic's New project… asks where with the picker; what is typed starts it there.
  newButton.addEventListener("click", () => void pickThenGo("new"));
  screen.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    closeSwitchProjectScreen();
  });

  column.append(
    createLogoBlock(),
    createElement("div", { class: "switch-muted" }, "connected to local"),
    createElement("div", { class: "switch-ask switch-muted" }, destination === "new_window" ? "Which folder to open in a new window:" : "Which folder to open the board of:"),
    input,
    folders,
    error,
    createElement("div", { class: "switch-buttons" }, openButton, chooseButton, newButton),
    recent,
    back,
  );
  screen.append(column);
  // Under the menu bar, as classic draws it inside the window's frame with its bar round it.
  screen.style.top = `${document.querySelector(".top-bar")?.getBoundingClientRect().bottom ?? 0}px`;
  document.body.append(screen);
  openScreen = screen;
  input.focus();

  void requestSwitchJson<{ repoPath: string; projects: RecentProject[] }>("GET", "/api/projects/recent").then(({ repoPath, projects }) => {
    back.textContent = `esc: back to ${repoPath.split("/").filter(Boolean).pop() ?? repoPath}`;
    if (!input.value) {
      // Where the next project usually is: beside the last one (moon's folder_beside_the_last_project).
      const parent = projects[0]?.parent;
      // No suggestions yet: filling the list now would pop it open over the screen before any typing.
      if (parent) input.value = `${parent}/`;
    }
    renderRecentProjects(recent, projects, (path) => void goToProject(path, false));
  }).catch(() => undefined);
}

/** moon's draw_recent_projects: name in bold, the folder it sits in beside it, the path on hover. */
function renderRecentProjects(list: HTMLElement, projects: RecentProject[], onPick: (path: string) => void): void {
  if (!projects.length) return;
  list.append(createElement("div", { class: "switch-muted switch-recent-title" }, "Recent projects"));
  for (const project of projects) {
    const row = createElement("button", { class: `switch-recent-row${project.current ? " current" : ""}${project.missing ? " missing" : ""}`, type: "button", title: project.path },
      createElement("span", { class: "switch-recent-name" }, project.name),
      createElement("span", { class: "switch-recent-parent" }, elidePath(project.parent, PARENT_CHARS)),
    );
    row.addEventListener("click", () => onPick(project.path));
    list.append(row);
  }
}

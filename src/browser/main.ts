// The page: moon's frames workspace, with the board in the first frame and task panes and
// terminals beside it.

import "@wterm/dom/css";
import type { BoardEventMessage, BoardPageMessage, BoardView, RunView, StartableAgent, StartedRun, TaskCardView } from "../board_types.js";
import { api, OPEN_SHELL_EVENT, openSocket } from "./api_client.js";
import { createBoardMarks, markOnlyTask } from "./board_marks.js";
import { paintBoardMarks, renderBoardView, type BoardActions, type BoardViewState, type TaskRef } from "./board_view.js";
import "./hooks/hooks.css";
import { createElement, showError } from "./dom_helpers.js";
import type { RunTabPlace } from "./run_activity.js";
import { disableTextCorrectionOnFocus } from "./text_correction.js";
import { createTaskPane, type TaskPane } from "./task_pane.js";
import { createTaskRunHeader, type RunTabKind, type TaskRunHeader } from "./task_run_header.js";
import { isControlKeyTypedInTerminal } from "./terminal_chords.js";
import { createTerminalTab, type TerminalTab } from "./terminal_tab.js";
import { installCommandPalette } from "./command_palette.js";
import { FramesLayout, type Id } from "./frames/frames_layout.js";
import { FramesView, type FramePane } from "./frames/frames_view.js";
import "./frames/frames.css";
import { installFileTabs } from "./files/file_tabs.js";
import { FILE_TABS_CHANGED_EVENT, openFileFromShell } from "./files/file_opening.js";
import { installWebPanes } from "./web_pane.js";
import { installReviewPanes } from "./review_pane.js";
import { installWireTab } from "./wire/wire_tab.js";
import { installDesktopWindow } from "./desktop_window.js";
import { createAppMenuBar } from "./menu/app_menus.js";
import { installProjectPane } from "./project/project_pane.js";
import { installMessages } from "./messages/message_pane.js";
import { installProjectState, OPEN_BUILD_TERMINAL_EVENT } from "./project/project_state.js";

type Tab =
  | { key: string; kind: "task"; taskId: string; pane: TaskPane; frameId: Id }
  | { key: string; kind: "terminal"; terminalId: string; taskId: string; runId: string; runKind: RunTabKind; place: RunTabPlace; header: TaskRunHeader; terminal: TerminalTab; frameId: Id; seenOnBoard?: boolean }
  | { key: string; kind: "shell"; terminalId: string; terminal: TerminalTab; frameId: Id };

const boardElement = document.getElementById("board")!;
const workspace = document.getElementById("workspace")!;
const filterInput = document.getElementById("filter") as HTMLInputElement;
const repoName = document.getElementById("repo-name")!;

let board: BoardView | null = null;
let refreshQueued = false;
const tabs: Tab[] = [];
const viewState: BoardViewState = { query: "", selectedTaskId: null, marks: createBoardMarks(), draggingTaskIds: null, draggingColumnId: null };

const actions: BoardActions = {
  openTaskPane: (taskId) => openTaskTab(taskId),
  openRunTerminal: (task, run, place) => openRunTerminalTab(task, run, place),
  startRunOnTask: (task, agent) => startRunInTab(task, agent),
  openShellInTaskFolder: (task) => openStartedRunInTab(task, "shell", api.startShellInTaskFolder(task.id)),
  startRunOnBoardTask: (agent) => startRunInTab({ id: "board-task", title: "board" }, agent),
  refreshBoard: () => void refreshBoard(),
  repaintMarks: () => {
    if (board) paintBoardMarks(boardElement, board, viewState, actions);
  },
};

// moon fires a board's hooks in the window last focused on it: this page, while it has focus.
const noteWindowFocus = (focused: boolean) => void api.noteWindowFocus(focused).catch(() => undefined);
window.addEventListener("focus", () => noteWindowFocus(true));
window.addEventListener("blur", () => noteWindowFocus(false));
if (document.hasFocus()) noteWindowFocus(true);

// The workspace: moon's frames. The board is the first frame's tab and cannot close; task
// panes and terminals open in a frame at its right, and tabs drag anywhere to split.
const layout = new FramesLayout<FramePane>();
const boardPaneElement = createElement("div", { class: "board-pane" }, boardElement);
layout.addPane(layout.findPrimaryFrame(), { title: "moontasks", element: boardPaneElement, closable: false });
const frames = new FramesView(workspace, layout, {
  requestNewTab: (frame) => openRepoShellTab(frame),
  describeEmptyFrame: () => "⌘K to execute a command",
  // The tab's record is pushed after the pane opens, so it is looked up once the opening is done.
  onFrontPaneChanged: (pane) => queueMicrotask(() => markCardOfFrontTab(pane)),
});
frames.renderWorkspace();
let sideFrame: Id | null = null;

/** Opens a pane in the side frame (the last one a pane opened in), or a new right column. */
function openSidePane(payload: FramePane, place: "first" | "last" = "last"): Id {
  const firstTab = place === "first" && sideFrame !== null ? layout.frames.get(sideFrame)?.panes[0] ?? null : null;
  const id = sideFrame !== null && layout.frames.has(sideFrame) && sideFrame !== layout.findPrimaryFrame()
    ? layout.addPane(sideFrame, payload, firstTab)
    : layout.addPaneAgainstEdge("right", 0.48, payload);
  sideFrame = layout.findFrameOfPane(id);
  frames.renderWorkspace();
  return id;
}

let refreshHeldForInput = false;

function isBoardInputFocused(): boolean {
  const focused = document.activeElement;
  const typedIn = focused instanceof HTMLInputElement || (focused instanceof HTMLElement && focused.isContentEditable);
  return typedIn && focused.isConnected && boardElement.contains(focused);
}

/** Refresh once the input loses focus or leaves the board; removal does not always fire blur. */
function holdRefreshUntilBoardInputLetsGo(): void {
  if (refreshHeldForInput) return;
  refreshHeldForInput = true;
  const input = document.activeElement as HTMLElement;
  const release = () => {
    if (!refreshHeldForInput) return;
    refreshHeldForInput = false;
    clearInterval(watch);
    // After the input's own blur handlers have run.
    setTimeout(() => void refreshBoard());
  };
  input.addEventListener("blur", release, { once: true });
  const watch = setInterval(() => {
    if (!input.isConnected || document.activeElement !== input) release();
  }, 500);
}

/** The repo's name in the top bar opens its home page; without a remote it is plain text. */
function showRepoLink({ repoPath, repoWebUrl }: BoardView): void {
  if (repoWebUrl) repoName.setAttribute("href", repoWebUrl);
  else repoName.removeAttribute("href");
  repoName.title = repoWebUrl ? `${repoPath}\nOpen ${repoWebUrl}` : repoPath;
}

async function refreshBoard(): Promise<void> {
  // A drag in progress keeps the board it started on; the drop refreshes it.
  if (viewState.draggingTaskIds || viewState.draggingColumnId) {
    refreshQueued = true;
    return;
  }
  // A title typed on the board (new card, new column, rename) lives in the board's DOM: a rebuild would erase it.
  if (isBoardInputFocused()) {
    holdRefreshUntilBoardInputLetsGo();
    return;
  }
  try {
    board = await api.fetchBoard();
  } catch (error) {
    showError(error);
    return;
  }
  repoName.textContent = board.repoName;
  showRepoLink(board);
  document.title = `${board.repoName} · moontasks`;
  renderBoardView(boardElement, board, viewState, actions);
  closeTabsOfRemovedRuns(board);
  let retitled = false;
  for (const tab of tabs) {
    if (tab.kind === "terminal") {
      tab.header.updateTaskRunHeader(board);
      retitled = retitleTerminalTab(tab, board) || retitled;
      continue;
    }
    if (tab.kind !== "task") continue;
    tab.pane.updateTaskPane(board);
    const payload = layout.panes.get(tab.frameId);
    const title = describeTaskTabTitle(tab.taskId);
    if (payload && payload.title !== title) {
      payload.title = title;
      retitled = true;
    }
  }
  if (retitled) frames.renderWorkspace();
}

/** The task a terminal tab's run is on, a card's or the board's own, and the run if it is still there. */
function findRunOfTab(tab: Extract<Tab, { kind: "terminal" }>, current: BoardView): { task: TaskRef; run: RunView } | null {
  const task = tab.taskId === current.boardTask?.id ? current.boardTask : current.tasks.find((candidate) => candidate.id === tab.taskId);
  const run = task?.runs.find((candidate) => candidate.id === tab.runId);
  return task && run ? { task, run } : null;
}

/**
 * moon: a run closed with its ×, from any card or the board strip, takes its tab with it. Only a
 * run the board has listed counts as gone: a board read before a run's start returned lacks it.
 */
function closeTabsOfRemovedRuns(current: BoardView): void {
  const gone: Id[] = [];
  for (const tab of tabs) {
    if (tab.kind !== "terminal") continue;
    if (findRunOfTab(tab, current)) tab.seenOnBoard = true;
    else if (tab.seenOnBoard) gone.push(tab.frameId);
  }
  for (const frameId of gone) frames.closeFramePane(frameId);
}

/** A renamed run, or a renamed task, renames its terminal's tab. */
function retitleTerminalTab(tab: Extract<Tab, { kind: "terminal" }>, current: BoardView): boolean {
  const { task, run } = findRunOfTab(tab, current) ?? {};
  const payload = layout.panes.get(tab.frameId);
  if (!task || !run || !payload) return false;
  const title = describeRunTabTitle(task, run, tab.place);
  const hover = describeRunTabHover(task, run);
  if (payload.title === title && payload.hover === hover) return false;
  payload.title = title;
  payload.renameText = run.name;
  payload.hover = hover;
  return true;
}

/**
 * moon's names for the one tab tasks' agents are shown in, and the one their shells are. Tabs of
 * runs' own sit side by side, where only the task tells one `claude` from the next.
 */
function describeRunTabTitle(task: TaskRef, run: RunView, place: RunTabPlace): string {
  if (place === "own") return `${run.name} - ${task.title}`;
  return `${describeRunTabKind(run) === "shell" ? "Shell" : "Agent"} - ${run.name}`;
}

function describeRunTabKind(run: RunView): RunTabKind {
  return run.kind === "shell" ? "shell" : "agent";
}

function describeRunTabHover(task: TaskRef, run: RunView): string {
  return `${run.name} - ${task.title} (closing the tab keeps it running)`;
}

function describeTaskTabTitle(taskId: string): string {
  return `Task - ${board?.tasks.find((task) => task.id === taskId)?.title ?? taskId}`;
}

function openTaskTab(taskId: string): void {
  viewState.selectedTaskId = taskId;
  // A task's pane marks its card, and only it, as in moon.
  markOnlyTask(viewState.marks, taskId);
  const key = `task:${taskId}`;
  const open = tabs.find((tab) => tab.key === key);
  if (open) frames.focusFramePane(open.frameId);
  else {
    const pane = createTaskPane(taskId, actions);
    if (board) pane.updateTaskPane(board);
    const payload: FramePane = {
      title: describeTaskTabTitle(taskId),
      element: pane.element,
      closable: true,
      onPaneClosed: () => forgetTab(key),
    };
    // One task pane at a time, in the tab of the one before. The first opens ahead of the other
    // tabs, as in moon: it is read now, and not looked for at the end of the strip.
    const previous = tabs.find((tab) => tab.kind === "task");
    const frameId = previous ? replaceTabPane(previous.frameId, payload) : openSidePane(payload, "first");
    tabs.push({ key, kind: "task", taskId, pane, frameId });
  }
  if (board) renderBoardView(boardElement, board, viewState, actions);
}

function replaceTabPane(paneId: Id, payload: FramePane): Id {
  frames.replaceFramePane(paneId, payload);
  sideFrame = layout.findFrameOfPane(paneId);
  return paneId;
}

/**
 * moon's AttachTerminal: tasks' agents share one Agent tab and their shells one Shell tab. The run
 * shown before keeps running, and is had back from its card. With no such tab yet, the run takes
 * the place of its task's pane; either way that pane closes, since what it offered has happened.
 * Lite's own: a run asked for in its "own" tab (⌘+click) leaves the shared tab and the task's pane
 * as they are, and no other run replaces it. Asked of the run in the shared tab, that tab becomes its own.
 */
function openRunTerminalTab(task: TaskRef, run: RunView, place: RunTabPlace = "shared"): void {
  const { terminalId } = run;
  if (!terminalId) return;
  const key = `terminal:${terminalId}`;
  const runKind = describeRunTabKind(run);
  const taskPane = place === "own" ? undefined : tabs.find((tab) => tab.kind === "task" && tab.taskId === task.id);
  const open = tabs.find((tab) => tab.key === key);
  if (open) {
    const payload = layout.panes.get(open.frameId);
    if (place === "own" && open.kind === "terminal" && payload) {
      open.place = place;
      payload.title = describeRunTabTitle(task, run, place);
    }
    frames.focusFramePane(open.frameId);
  } else {
    const terminal = createTerminalTab(terminalId, () => void refreshBoard());
    const header = createTaskRunHeader(task.id, runKind);
    if (board) header.updateTaskRunHeader(board);
    terminal.element.prepend(header.element);
    const payload: FramePane = {
      title: describeRunTabTitle(task, run, place),
      renameText: run.name,
      onPaneRenamed: (name) => api.renameRun(task.id, run.id, name).then(() => refreshBoard(), showError),
      element: terminal.element,
      closable: true,
      hover: describeRunTabHover(task, run),
      setPaneVisible: (visible) => terminal.setTerminalVisible(visible),
      onPaneClosed: () => {
        terminal.disposeTerminal();
        forgetTab(key);
      },
    };
    const replaced = place === "own"
      ? undefined
      : tabs.find((tab) => tab.kind === "terminal" && tab.place === "shared" && tab.runKind === runKind) ?? taskPane;
    const frameId = replaced ? replaceTabPane(replaced.frameId, payload) : openSidePane(payload);
    const tab: Extract<Tab, { kind: "terminal" }> = { key, kind: "terminal", terminalId, taskId: task.id, runId: run.id, runKind, place, header, terminal, frameId };
    // A run opened from its row is on the board already: ending it before the next refresh closes the tab.
    tab.seenOnBoard = !!board && findRunOfTab(tab, board) !== null;
    tabs.push(tab);
  }
  if (taskPane && tabs.includes(taskPane)) frames.closeFramePane(taskPane.frameId);
  // A run shown in the tab already in front, or a pane closed behind it, changes no front tab.
  markCardOfFrontTab(layout.frames.get(layout.activeFrame)?.activePane ?? null);
}

let repoShellCount = 0;
document.addEventListener(OPEN_SHELL_EVENT, (event) => {
  const repo = (event as CustomEvent<{ repo: string }>).detail?.repo ?? ".";
  openRepoShellTab(layout.activeFrame, repo);
});
const MIN_COLUMN_WIDTH_PX = 320;
const NEW_SHELL_SHARE = 0.35;

/** moon's "+": a shell at the repo root, in a 35% right column while the workspace is one
 * frame wide enough for both halves (workspace.rs:218), else another tab of that frame. Closing it ends the shell. */
function openRepoShellTab(frame: Id, repo = "."): void {
  api.startRepoShell(repo).then(({ terminalId }) => {
    const key = `shell:${terminalId}`;
    let exited = false;
    const terminal = createTerminalTab(terminalId, () => (exited = true));
    repoShellCount += 1;
    const payload: FramePane = {
      title: repo === "." ? `Shell - ${repoShellCount}` : `Shell - ${repo}`,
      element: terminal.element,
      closable: true,
      hover: `a shell at ${repo === "." ? "the repo root" : repo} (closing the tab ends it, and what runs in it)`,
      setPaneVisible: (visible) => terminal.setTerminalVisible(visible),
      onPaneClosed: () => {
        terminal.disposeTerminal();
        forgetTab(key);
        // On no card, so nothing could bring it back. One that already exited is gone from the server.
        if (!exited) api.stopTerminal(terminalId).catch(showError);
      },
    };
    const width = workspace.getBoundingClientRect().width;
    const fits = width * NEW_SHELL_SHARE >= MIN_COLUMN_WIDTH_PX && width * (1 - NEW_SHELL_SHARE) >= MIN_COLUMN_WIDTH_PX;
    const frameId = layout.frames.size === 1 && fits
      ? layout.addPaneAgainstEdge("right", NEW_SHELL_SHARE, payload)
      : layout.addPane(frame, payload);
    frames.renderWorkspace();
    tabs.push({ key, kind: "shell", terminalId, terminal, frameId });
  }, showError);
}

/** moon's Build terminal: the one shell the Project menu types every build and run into. */
document.addEventListener(OPEN_BUILD_TERMINAL_EVENT, (event) => {
  const { terminalId } = (event as CustomEvent<{ terminalId: string }>).detail;
  const key = `shell:${terminalId}`;
  const open = tabs.find((tab) => tab.key === key);
  if (open && layout.panes.has(open.frameId)) return frames.focusFramePane(open.frameId);
  const terminal = createTerminalTab(terminalId, () => undefined);
  const frameId = openSidePane({
    title: "Build terminal",
    element: terminal.element,
    closable: true,
    hover: "the shell the Project menu builds and runs in (closing the tab keeps it running)",
    setPaneVisible: (visible) => terminal.setTerminalVisible(visible),
    onPaneClosed: () => {
      terminal.disposeTerminal();
      forgetTab(key);
    },
  });
  tabs.push({ key, kind: "shell", terminalId, terminal, frameId });
});

function startRunInTab(task: TaskRef, agent: StartableAgent): void {
  openStartedRunInTab(task, agent, api.startRun(task.id, agent));
}

function openStartedRunInTab(task: TaskRef, agent: StartableAgent, started: Promise<StartedRun>): void {
  started.then(async ({ runId, terminalId }) => {
    await refreshBoard();
    const runs = task.id === board?.boardTask?.id ? board.boardTask.runs : board?.tasks.find((candidate) => candidate.id === task.id)?.runs;
    const run = runs?.find((candidate) => candidate.id === runId);
    openRunTerminalTab(task, run ?? {
      id: runId, kind: agent === "shell" ? "shell" : "agent", agent: agent === "shell" ? "none" : agent,
      name: agent, state: "running_here", terminalId, startedAtUnix: Date.now() / 1000, canResume: false, quietForSecs: null,
      startedByHook: null,
    });
  }, showError);
}

/**
 * moon's `follow_task_in_front`: a task's tab coming to the front (its pane, an agent's or a
 * shell's terminal) marks its card, as a click on the card would. Anything else coming forward
 * (the board, a review, a repo shell) leaves the marks alone, and so does the board's own task.
 */
function markCardOfFrontTab(pane: Id | null): void {
  const tab = tabs.find((candidate) => candidate.frameId === pane && layout.panes.has(candidate.frameId));
  if (!tab || tab.kind === "shell" || tab.taskId === board?.boardTask?.id) return;
  if (viewState.marks.marked.size === 1 && viewState.marks.marked.has(tab.taskId)) return;
  markOnlyTask(viewState.marks, tab.taskId);
  if (board) renderBoardView(boardElement, board, viewState, actions);
}

/** The task whose pane is open, else the only card marked: the one whose agent is in front. */
function findTaskInHand(): TaskCardView | null {
  const [marked] = viewState.marks.marked.size === 1 ? viewState.marks.marked : [];
  const taskId = viewState.selectedTaskId ?? marked;
  return board?.tasks.find((task) => task.id === taskId) ?? null;
}

function forgetTab(key: string): void {
  const index = tabs.findIndex((tab) => tab.key === key);
  if (index < 0) return;
  const [tab] = tabs.splice(index, 1);
  if (tab?.kind === "task" && viewState.selectedTaskId === tab.taskId) {
    viewState.selectedTaskId = null;
    // Closing the pane lets its card go, unless the card is one of several marked.
    if (viewState.marks.marked.size === 1 && viewState.marks.marked.has(tab.taskId)) viewState.marks.marked.clear();
    if (board) renderBoardView(boardElement, board, viewState, actions);
  }
}

/** The page's open file tabs, told to the server on every (re)connect and change: `edit --wait`. */
let openFileTabPaths: string[] = [];
let boardEventSocket: WebSocket | null = null;
const tellServerFileTabs = () => {
  const message: BoardPageMessage = { type: "file_tabs", paths: openFileTabPaths };
  if (boardEventSocket?.readyState === WebSocket.OPEN) boardEventSocket.send(JSON.stringify(message));
};
document.addEventListener(FILE_TABS_CHANGED_EVENT, (event) => {
  openFileTabPaths = (event as CustomEvent<string[]>).detail;
  tellServerFileTabs();
});

function listenForBoardEvents(): void {
  const socket = openSocket("/events");
  boardEventSocket = socket;
  socket.addEventListener("open", tellServerFileTabs);
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data)) as BoardEventMessage;
    if (message.type === "browser_rebuilt") {
      reloadingForRebuild = true;
      location.reload();
    }
    // `moontasks-lite edit` / `moon edit` from a shell.
    else if (message.type === "open_file") {
      openFileFromShell(message.path, message.line, message.editing);
      window.focus();
    }
    else void refreshBoard();
  });
  // The server went away (restart): try again, and refetch once it is back.
  socket.addEventListener("close", () => setTimeout(() => {
    listenForBoardEvents();
    void refreshBoard();
  }, 2000));
}

filterInput.addEventListener("input", () => {
  viewState.query = filterInput.value;
  if (board) renderBoardView(boardElement, board, viewState, actions);
});
// moon's ⌘W closes the active frame's tab. A browser tab keeps ⌘W/Ctrl+W for itself and
// never sends it to the page; an installed app window may. Alt+W always reaches the page.
// moon's ⌘T opens a shell tab in the active frame (Action::NewShellTab). Like ⌘W, a browser
// keeps ⌘T for itself; an app window (Neutralino/Tauri) passes it on. Alt+T always works.
window.addEventListener("keydown", (event) => {
  const newShellChord = event.code === "KeyT" && !event.shiftKey &&
    ((event.altKey && !event.metaKey && !event.ctrlKey) || ((event.metaKey || event.ctrlKey) && !event.altKey));
  if (!newShellChord || isControlKeyTypedInTerminal(event)) return;
  event.preventDefault();
  event.stopPropagation();
  openRepoShellTab(layout.activeFrame);
}, true);
window.addEventListener("keydown", (event) => {
  const closeChord = event.code === "KeyW" && !event.shiftKey &&
    ((event.altKey && !event.metaKey && !event.ctrlKey) || ((event.metaKey || event.ctrlKey) && !event.altKey));
  if (!closeChord || isControlKeyTypedInTerminal(event)) return;
  event.preventDefault();
  event.stopPropagation();
  frames.closeActiveFrameTab();
}, true);
// When ⌘W does reach the browser, ask before the page goes with its open tabs.
let reloadingForRebuild = false;
window.addEventListener("beforeunload", (event) => {
  if (reloadingForRebuild || !frames.hasClosableFrameTabs()) return;
  event.preventDefault();
  event.returnValue = "";
});

document.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key === "f" && !(document.activeElement instanceof HTMLTextAreaElement) && !document.activeElement?.closest(".terminal-tab")) {
    event.preventDefault();
    filterInput.focus();
  }
  if (event.key === "Escape" && document.activeElement === filterInput) {
    filterInput.value = viewState.query = "";
    filterInput.blur();
    if (board) renderBoardView(boardElement, board, viewState, actions);
  }
});
document.addEventListener("dragend", () => {
  if (refreshQueued) {
    refreshQueued = false;
    setTimeout(() => void refreshBoard());
  }
});

installCommandPalette({
  readBoard: () => board,
  readSelectedTask: () => findTaskInHand(),
  openTaskPane: (taskId) => openTaskTab(taskId),
  openRunTerminal: (task, run) => openRunTerminalTab(task, run),
  startRunOnTask: (task, agent) => startRunInTab(task, agent),
  refreshBoard: () => void refreshBoard(),
  focusFilter: () => filterInput.focus(),
  showNewColumnInput: () => document.querySelector<HTMLElement>(".add-column")?.click(),
});
disableTextCorrectionOnFocus();
installFileTabs({ layout, frames, openSidePane });
installWebPanes({ layout, frames, openSidePane });
installReviewPanes({ layout, frames, openSidePane });
installWireTab({ layout, frames, openSidePane });
installDesktopWindow();
installProjectState();
installProjectPane({ layout, frames, openSidePane });
installMessages({ layout, frames, openSidePane });
document.getElementById("menu-bar-slot")!.replaceWith(createAppMenuBar({
  focusFilter: () => filterInput.focus(),
  closeActiveTab: () => frames.closeActiveFrameTab(),
  startNewTask: () => document.querySelector<HTMLElement>(".add-card")?.click(),
}));
void refreshBoard();
listenForBoardEvents();

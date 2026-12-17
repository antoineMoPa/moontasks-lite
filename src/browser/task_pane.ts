// A task's own pane: title, tags, notes (saved as you type), runs, files and reviews.

import type { BoardView, RunView, StartableAgent, TaskCardView } from "../board_types.js";
import { api } from "./api_client.js";
import { describeTagStyle } from "./board_view.js";
import { createElement, describeTrackerId, editTextInPlace, showError } from "./dom_helpers.js";
import { describeRunHover, readRunTabPlace, renderRunDot, type RunTabPlace } from "./run_activity.js";
import { renderHookMark } from "./hooks/hook_pills.js";
import { attachNotesFind } from "./notes_find.js";
import { renderFileLinker, renderFileRows, renderReviewRows } from "./task_pane_rows.js";

const NOTES_SAVE_DELAY_MS = 500;

export interface TaskPaneActions {
  openRunTerminal(task: TaskCardView, run: RunView, place?: RunTabPlace): void;
  startRunOnTask(task: TaskCardView, agent: StartableAgent): void;
  refreshBoard(): void;
}

export interface TaskPane {
  element: HTMLElement;
  updateTaskPane(board: BoardView): void;
}

export function createTaskPane(taskId: string, actions: TaskPaneActions): TaskPane {
  const head = createElement("div", { class: "pane-details" });
  const details = createElement("div", { class: "pane-details" });
  const notes = createElement("textarea", { class: "notes", placeholder: "notes.md - the task's description and shared notes" });
  const savedState = createElement("span", { class: "subtle" }, "");
  const element = createElement(
    "div",
    { class: "task-pane" },
    head,
    createElement("div", { class: "pane-section-title" }, "Notes ", savedState),
    ...attachNotesFind(notes),
    details,
  );

  let saveTimer: number | undefined;
  let lastSaved = "";
  notes.disabled = true;
  api.readNotes(taskId).then(({ notes: text }) => {
    notes.value = lastSaved = text;
    notes.disabled = false;
  }, showError);
  // Bumped on each keystroke: a read sent before it holds older text than the box.
  let notesEdits = 0;
  notes.addEventListener("input", () => {
    notesEdits += 1;
    savedState.textContent = "editing…";
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      const text = notes.value;
      api.writeNotes(taskId, text).then(() => {
        lastSaved = text;
        savedState.textContent = "saved";
      }, showError);
    }, NOTES_SAVE_DELAY_MS);
  });

  let lastBoard: BoardView | null = null;
  let headWaitsForRename = false;
  head.addEventListener("focusout", () => setTimeout(() => {
    if (!headWaitsForRename || head.contains(document.activeElement)) return;
    headWaitsForRename = false;
    if (lastBoard) updateTaskPane(lastBoard);
  }));
  const updateTaskPane = (board: BoardView) => {
    lastBoard = board;
    const task = board.tasks.find((candidate) => candidate.id === taskId);
    if (!task) {
      head.replaceChildren(createElement("p", { class: "subtle" }, "This task is not on the board anymore."));
      details.replaceChildren();
      return;
    }
    // The title, then the notes, then the rest: the notes are what a task is read for.
    const [title, ...rest] = renderTaskDetails(task, board, actions);
    // A title being renamed lives in the head: redraw it once the rename box lets go.
    if (head.contains(document.activeElement)) headWaitsForRename = true;
    else head.replaceChildren(...(title ? [title] : []));
    details.replaceChildren(...rest);
    // Someone else changed notes.md while this box holds no unsaved edits: show theirs.
    if (document.activeElement !== notes && notes.value === lastSaved) {
      const editsAtRead = notesEdits;
      api.readNotes(taskId).then(({ notes: text }) => {
        if (editsAtRead !== notesEdits || document.activeElement === notes || notes.value !== lastSaved) return;
        notes.value = lastSaved = text;
      }, () => undefined);
    }
  };
  return { element, updateTaskPane };
}

function renderTaskDetails(task: TaskCardView, board: BoardView, actions: TaskPaneActions): Node[] {
  const title = createElement("h2", { class: "pane-title", title: "double click to rename" }, task.title);
  title.addEventListener("dblclick", () =>
    editTextInPlace(title, task.title, (value) => api.renameTask(task.id, value).then(actions.refreshBoard, showError)),
  );
  const column = board.columns.find((candidate) => candidate.id === task.column);
  const starts = (["claude", "codex", "shell"] as const).map((agent) => {
    const button = createElement("button", { class: "button" }, `start ${agent}`);
    button.addEventListener("click", () => actions.startRunOnTask(task, agent));
    return button;
  });
  return [
    title,
    createElement(
      "div",
      { class: "pane-meta" },
      column?.label ?? task.column,
      task.trackerUrl ? createElement("a", { href: task.trackerUrl, target: "_blank" }, describeTrackerId(task.trackerUrl)) : null,
    ),
    renderTagEditor(task, board, actions),
    createElement("div", { class: "pane-actions" }, ...starts, renderFileLinker(task, actions.refreshBoard)),
    renderRunList(task, actions),
    renderFileRows(task, actions.refreshBoard),
    renderReviewRows(task, actions.refreshBoard),
  ].filter((node): node is HTMLElement => node !== null);
}

function renderRunList(task: TaskCardView, actions: TaskPaneActions): HTMLElement | null {
  // A hook's ended run leaves the task for its hook's past sessions, as in moon.
  const runs = task.runs.filter((run) => !(run.startedByHook && run.state === "ended"));
  if (!runs.length) return null;
  const rows = runs.map((run) => {
    const name = createElement("button", { class: `run-name ${run.state}`, title: describeRunHover(run, "open its terminal") }, renderRunDot(run), ` ${run.name}`);
    name.disabled = run.state !== "running_here";
    name.addEventListener("click", (event) => actions.openRunTerminal(task, run, readRunTabPlace(event)));
    const when = createElement("span", { class: "subtle" }, new Date(run.startedAtUnix * 1000).toLocaleString());
    const hookMark = renderHookMark(run, null);
    const buttons: HTMLElement[] = [];
    if (run.state === "running_here" && run.terminalId) {
      const stop = createElement("button", { class: "link-button" }, "stop");
      stop.addEventListener("click", () => api.stopTerminal(run.terminalId!).then(actions.refreshBoard, showError));
      buttons.push(stop);
    }
    if (run.state === "running_elsewhere") buttons.push(createElement("span", { class: "subtle" }, "running in another moon"));
    if (run.canResume) {
      const resume = createElement("button", { class: "link-button" }, run.state === "running_elsewhere" ? "resume here" : "resume");
      if (run.state === "running_elsewhere") resume.title = "End it in the other moon and resume it here";
      resume.addEventListener("click", (event) => {
        const place = readRunTabPlace(event);
        api.resumeRun(task.id, run.id).then(({ terminalId }) => {
          actions.refreshBoard();
          actions.openRunTerminal(task, { ...run, state: "running_here", terminalId }, place);
        }, showError);
      });
      buttons.push(resume);
    }
    return createElement("div", { class: "pane-row" }, name, hookMark, createElement("span", { class: "spacer" }), when, ...buttons);
  });
  return createElement("div", {}, createElement("div", { class: "pane-section-title" }, "Runs"), ...rows);
}

/** The board's tags this card lacks, most used first: moon offers them to press on. */
function listSuggestedTags(task: TaskCardView, board: BoardView, typed: string): string[] {
  const counts = new Map<string, number>();
  for (const card of board.tasks) for (const tag of card.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  const needle = typed.trim().toLowerCase();
  return [...counts.entries()]
    .filter(([tag]) => !task.tags.includes(tag) && tag.includes(needle))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 12)
    .map(([tag]) => tag);
}

/** The task whose tag box keeps the keyboard across the re-render a saved tag brings. */
let tagInputKeepsFocusFor: string | null = null;

function renderTagEditor(task: TaskCardView, board: BoardView, actions: TaskPaneActions): HTMLElement {
  // Tags saved but not yet back from the board: several typed in a row all land.
  let tags = [...task.tags];
  const saveTags = (next: string[]) => {
    tags = next;
    tagInputKeepsFocusFor = task.id;
    return api.setTaskTags(task.id, next).then(actions.refreshBoard, showError);
  };
  const pills = task.tags.map((tag) => {
    const remove = createElement("button", { class: "pill-remove", title: "remove tag" }, "×");
    remove.addEventListener("click", () => saveTags(tags.filter((other) => other !== tag)));
    return createElement("span", { class: "tag", style: describeTagStyle(tag) }, tag, remove);
  });
  const input = createElement("input", { class: "tag-input", placeholder: "add tag" });
  input.addEventListener("keydown", (event) => {
    // Enter or space adds the tag typed and keeps the box open for the next, as in moon.
    if ((event.key === "Enter" || event.key === " ") && input.value.trim()) {
      event.preventDefault();
      saveTags([...tags, input.value]);
      input.value = "";
    }
    if (event.key === "Backspace" && !input.value && tags.length) saveTags(tags.slice(0, -1));
    if (event.key === "Escape") tagInputKeepsFocusFor = null;
  });
  // A blur that leaves the box in the page is the person leaving it; a re-render removing
  // the box also blurs it, and the box drawn in its place takes the keyboard back.
  input.addEventListener("blur", () => setTimeout(() => {
    if (input.isConnected) tagInputKeepsFocusFor = null;
  }));
  const suggestions = createElement("div", { class: "tag-suggestions" });
  const showSuggestions = () =>
    suggestions.replaceChildren(
      ...listSuggestedTags(task, board, input.value).map((tag) => {
        const pill = createElement("button", { class: "tag tag-suggestion", style: describeTagStyle(tag), title: "add this tag" }, tag);
        pill.addEventListener("click", () => saveTags([...tags, tag]));
        return pill;
      }),
    );
  input.addEventListener("input", showSuggestions);
  showSuggestions();
  if (tagInputKeepsFocusFor === task.id) requestAnimationFrame(() => input.isConnected && input.focus());
  return createElement("div", {}, createElement("div", { class: "tag-editor" }, ...pills, input), suggestions);
}

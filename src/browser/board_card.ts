// One card on the board: title, notes, runs, files, reviews, tags and its offers, and the menu
// a right click opens on it.

import type { BoardView, TaskCardView } from "../board_types.js";
import { api, describeReviewUrl, describeTaskFileUrl } from "./api_client.js";
import { openReviewFromClick } from "./review_pane.js";
import type { BoardActions, BoardViewState } from "./board_view.js";
import { openTaskFileFromClick } from "./files/file_opening.js";
import { openTaskHtmlFromClick } from "./web_pane.js";
import { describeRunHover, renderRunDot } from "./run_activity.js";
import { createElement, describeTrackerId, editTextInPlace, showError, showMenu } from "./dom_helpers.js";
import { renderHookMark, renderHooksStoppedNote } from "./hooks/hook_pills.js";
import { renderCloseMark, renderConfirmingCloseMark } from "./card_close_marks.js";

/** The column a card's menu finishes it in, by id as in moon (`MENU_FINISHES_IN`). */
const FINISHED_COLUMN_ID = "done";
const CARD_FILES_SHOWN = 3;
/** How long the pane gets to come up before a field in it stops waiting for the focus. */
const PANE_FOCUS_WAIT_MS = 2000;

export function renderCard(board: BoardView, task: TaskCardView, state: BoardViewState, actions: BoardActions): HTMLElement {
  const title = createElement("div", { class: "card-title", title: "double click to rename" }, task.title);
  title.addEventListener("dblclick", (event) => {
    event.stopPropagation();
    editTextInPlace(title, task.title, (value) => api.renameTask(task.id, value).then(actions.refreshBoard, showError));
  });
  const openPaneAt = (field: PaneField) => (event: Event) => {
    event.stopPropagation();
    actions.openTaskPane(task.id);
    focusTaskPaneField(field);
  };
  const notes = task.notesPreview
    ? createElement("div", { class: "card-notes", title: "click to write in the notes" }, task.notesPreview)
    : createElement("button", { class: "card-action card-add-notes" }, "[add notes]");
  notes.addEventListener("click", openPaneAt(".notes"));
  const runs = task.runs.filter((run) => run.state !== "ended").map((run) => {
    const row = createElement(
      "button",
      { class: `card-run ${run.state}`, title: describeRunHover(run, "open its terminal") },
      renderRunDot(run),
      ` ${run.name}`,
      renderHookMark(run, null),
    );
    row.addEventListener("click", (event) => {
      event.stopPropagation();
      if (run.state === "running_here") actions.openRunTerminal(task, run);
    });
    return createElement("div", { class: "card-row" }, row, renderRunCloseMark(task, run, actions));
  });
  const tagsAction = createElement("button", { class: "card-action" }, "[tags]");
  tagsAction.addEventListener("click", openPaneAt(".tag-input"));
  const pills = task.tags.map((tag) => {
    const pill = createElement("button", { class: "tag", style: describeTagStyle(tag), title: "edit this card's tags" }, tag);
    pill.addEventListener("click", openPaneAt(".tag-input"));
    return pill;
  });
  const card = createElement(
    "article",
    { class: `card${task.id === state.selectedTaskId ? " selected" : ""}`, draggable: "true" },
    createElement("div", { class: "card-head" }, title, renderConfirmingCloseMark(
      "Delete this task",
      "delete",
      "this stops the task's shells and agents, and moves its folder to .moontasks/.deleted",
      () => api.deleteTask(task.id).then(actions.refreshBoard, showError),
    )),
    notes,
    task.trackerUrl ? createElement("a", { class: "card-tracker", href: task.trackerUrl, target: "_blank" }, describeTrackerId(task.trackerUrl)) : null,
    ...runs,
    renderHooksStoppedNote(task),
    renderCardFiles(task, actions),
    renderCardReviews(task, actions),
    createElement("div", { class: "card-footer" }, ...pills, createElement("span", { class: "spacer" }), tagsAction, renderStartButton(task, actions)),
  );
  card.dataset.taskId = task.id;
  card.addEventListener("click", () => actions.openTaskPane(task.id));
  card.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    showCardMenu(board, task, event, actions);
  });
  attachCardDrag(card, task, state);
  return card;
}

function renderStartButton(task: TaskCardView, actions: BoardActions): HTMLElement {
  const start = createElement("button", { class: "card-action" }, "[start]");
  start.addEventListener("click", (event) => {
    event.stopPropagation();
    showMenu(start, [
      ["claude", () => actions.startRunOnTask(task, "claude")],
      ["codex", () => actions.startRunOnTask(task, "codex")],
      ["shell", () => actions.startRunOnTask(task, "shell")],
    ]);
  });
  return start;
}

/** What is carried ends up marked, as in moon: the mark shows where it landed. */
function attachCardDrag(card: HTMLElement, task: TaskCardView, state: BoardViewState): void {
  card.addEventListener("dragstart", (event) => {
    state.draggingTaskId = task.id;
    state.selectedTaskId = task.id;
    document.querySelectorAll(".card.selected").forEach((other) => other.classList.remove("selected"));
    card.classList.add("selected");
    event.dataTransfer?.setData("text/x-moontasks-task", task.id);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
    requestAnimationFrame(() => card.classList.add("dragging"));
  });
  card.addEventListener("dragend", () => {
    state.draggingTaskId = null;
    card.classList.remove("dragging");
    document.querySelector(".drop-marker")?.remove();
  });
}

/** moon's card menu: the folder's path, a move to DONE, and delete (into `.moontasks/.deleted`). */
function showCardMenu(board: BoardView, task: TaskCardView, event: MouseEvent, actions: BoardActions): void {
  const folder = `${board.repoPath}/.moontasks/${task.id}`;
  const finished = board.columns.find((column) => column.id === FINISHED_COLUMN_ID && column.id !== task.column);
  const items: Array<[string, () => void]> = [
    ["copy task path", () => void navigator.clipboard.writeText(folder).catch(showError)],
  ];
  if (finished) {
    items.push([`move to ${finished.label}`, () => api.moveTask(task.id, finished.id, 0).then(actions.refreshBoard, showError)]);
  }
  items.push(["delete", () => {
    if (!confirm(`Delete "${task.title}"?\n\nThis stops the task's shells and agents, and moves its folder to .moontasks/.deleted`)) return;
    api.deleteTask(task.id).then(actions.refreshBoard, showError);
  }]);
  showMenuAtPointer(event, items);
}

export function showMenuAtPointer(event: MouseEvent, items: Array<[string, () => void]>): void {
  showMenu(event.currentTarget as HTMLElement, items);
  const menu = document.querySelector<HTMLElement>(".menu");
  if (!menu) return;
  menu.style.left = `${Math.min(event.clientX, window.innerWidth - menu.offsetWidth - 8)}px`;
  menu.style.top = `${Math.min(event.clientY, window.innerHeight - menu.offsetHeight - 8)}px`;
}

type PaneField = ".notes" | ".tag-input";

/** Put the keyboard in a field of the task pane once the pane is up and its notes are loaded. */
export function focusTaskPaneField(field: PaneField): void {
  const deadline = performance.now() + PANE_FOCUS_WAIT_MS;
  const tryFocus = () => {
    const element = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(`.task-pane ${field}`);
    if (element && !element.disabled) {
      element.focus();
      if (field === ".notes") element.setSelectionRange(element.value.length, element.value.length);
      return;
    }
    if (performance.now() < deadline) requestAnimationFrame(tryFocus);
  };
  requestAnimationFrame(tryFocus);
}

/** Each review as a row - status, PR, subject - that opens the review page in a frame tab. */
function renderCardReviews(task: TaskCardView, actions: BoardActions): HTMLElement | null {
  if (!task.reviews.length) return null;
  const rows = task.reviews.map((review) => {
    const link = createElement(
      "a",
      { class: "card-review", href: describeReviewUrl(task.id, review.status, review.fileName), target: "_blank", title: review.subject },
      createElement("span", { class: `review-status ${review.status}` }, review.status),
      review.pr ? createElement("span", { class: "subtle" }, `PR ${review.pr}`) : null,
      createElement("span", { class: "card-review-subject" }, review.subject),
    );
    link.addEventListener("click", (event) => {
      event.stopPropagation();
      openReviewFromClick(event, link.getAttribute("href")!, `review - ${task.title}`);
    });
    const dismiss = renderCloseMark(`Dismiss this review - deletes .moontasks/reviews/${review.status}/${review.fileName}`, () =>
      api.dismissReview(review.status, review.fileName).then(actions.refreshBoard, showError));
    return createElement("div", { class: "card-row" }, link, dismiss);
  });
  return createElement("div", { class: "card-reviews" }, ...rows);
}

/** The card's files as links that open in a new tab; past a few, a count opens the pane. */
function renderCardFiles(task: TaskCardView, actions: BoardActions): HTMLElement | null {
  // moon: "a card lists the documents, and no more" - the folder's own files are the pane's.
  const listed = task.files.filter((file) => file.source !== "folder");
  if (!listed.length) return null;
  const links = listed.slice(0, CARD_FILES_SHOWN).map((file) => {
    const link = createElement("a", { class: "card-file", href: describeTaskFileUrl(task.id, file.key), target: "_blank", title: file.name }, file.name);
    link.addEventListener("click", (event) => {
      event.stopPropagation();
      openTaskHtmlFromClick(event, task.id, file);
      openTaskFileFromClick(event, file);
    });
    const takeOff = renderCloseMark("Take this file off the task, and leave the file where it is", () =>
      api.unlinkTaskFile(task.id, file.key).then(actions.refreshBoard, showError));
    return createElement("div", { class: "card-row" }, link, takeOff);
  });
  const more = listed.length - CARD_FILES_SHOWN;
  return createElement("div", { class: "card-files" }, ...links, more > 0 ? createElement("span", { class: "subtle" }, `+${more} more`) : null);
}

/** The same tag gets the same color on every card, as in moon. */
export function hueOfTag(tag: string): number {
  let hash = 0;
  for (const character of tag) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  return hash % 360;
}

/** Tags moon always draws on a background of their own: `bug` reads as broken from afar. */
const FIXED_TAG_STYLES: Record<string, string> = {
  bug: "--tag-bg:rgb(255 90 80 / 38%);--tag-fg:#ffc9c4",
};

/** A tag pill's inline style: its fixed colors, or a hue its letters settle on. */
export function describeTagStyle(tag: string): string {
  return FIXED_TAG_STYLES[tag] ?? `--tag-hue:${hueOfTag(tag)}`;
}

/** moon's × on a run row: a running one asks first, since ending it stops the agent. */
function renderRunCloseMark(task: TaskCardView, run: TaskCardView["runs"][number], actions: BoardActions): HTMLElement {
  const removeRun = () => api.removeRunOfTask(task.id, run.id).then(actions.refreshBoard, showError);
  if (run.state === "running_elsewhere") {
    return renderCloseMark("Take this run off the task, where it goes on going", removeRun);
  }
  const isShell = run.kind === "shell";
  return renderConfirmingCloseMark(
    isShell ? "Close this shell" : "End this run and take it off the task",
    isShell ? "close" : "end",
    isShell ? "this ends the shell and what runs in it" : "this stops the agent and takes the run off the task",
    removeRun,
  );
}

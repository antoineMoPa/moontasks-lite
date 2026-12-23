// The editor a hook's pill opens, under the pill, as moon's native/board/hook_editor.rs: what
// it starts, its prompt, and for a schedule its title and time; [save], [remove], [run now],
// and the hook's past sessions. It stands over the board until saved, removed, or let go of
// with Escape or a click elsewhere; letting go of unsaved edits asks first.

import {
  SCHEDULE_EVERY,
  WEEKDAYS,
  type BoardView,
  type HookStart,
  type RunHookNowRequest,
  type RunView,
  type SaveHookRequest,
  type ScheduleEvery,
  type Weekday,
} from "../../board_types.js";
import { carryTimeOver, describeBadTime, findTimeAsked, formatHhMm, parseTimeFor, writeTimeFor } from "../../hooks/hook_words.js";
import { canLimitDays, canLimitHours, doesHourlyEverRun, formatDaysLimit, normalizeDays, parseTypedHours } from "../../hooks/schedule_limits.js";
import { api } from "../api_client.js";
import type { BoardActions } from "../board_view.js";
import { createElement, showError } from "../dom_helpers.js";
import { renderPastSessions, collectRunsOfHook } from "./past_hook_runs.js";

export type HookEditorTarget = { kind: "column"; column: string } | { kind: "schedule"; name: string | null };

/** What lite can start: moon offers the agents installed, then a shell. */
const OFFERED_STARTS: HookStart[] = ["claude", "codex", "shell"];
const GAP_PX = 6;
const WIDTH_PX = 340;

interface HookFields {
  name: string;
  every: ScheduleEvery;
  at: string;
  /** The hours it keeps to, as typed: both blank for the whole day. */
  from: string;
  to: string;
  /** In the week's order; all seven for every day. Replaced, never changed in place. */
  days: Weekday[];
  start: HookStart;
  harness: string | null;
  prompt: string;
}

interface HookEditor {
  target: HookEditorTarget;
  fields: HookFields;
  openedWith: HookFields;
  savedBefore: boolean;
  askingToDiscard: boolean;
  error: string | null;
  anchor: DOMRect;
  element: HTMLElement;
  board: BoardView;
  actions: BoardActions;
}

let editor: HookEditor | null = null;

export function isHookEditorOpenOn(target: HookEditorTarget): boolean {
  return !!editor && isSameTarget(editor.target, target);
}

function isSameTarget(a: HookEditorTarget, b: HookEditorTarget): boolean {
  return a.kind === "column" ? b.kind === "column" && a.column === b.column : b.kind === "schedule" && a.name === b.name;
}

function hasUnsavedEdits(open: HookEditor): boolean {
  return JSON.stringify(open.fields) !== JSON.stringify(open.openedWith);
}

/** Open a hook's editor under its pill, or put it away if it is the one open. Unsaved edits ask. */
export function openHookEditor(target: HookEditorTarget, anchor: HTMLElement, board: BoardView, actions: BoardActions): void {
  if (editor && hasUnsavedEdits(editor)) {
    editor.askingToDiscard = true;
    return renderHookEditor();
  }
  if (editor && isSameTarget(editor.target, target)) return closeHookEditor();
  closeHookEditor();
  const fields: HookFields = { name: "", every: "day", at: "09:00", from: "", to: "", days: [...WEEKDAYS], start: "claude", harness: null, prompt: "" };
  let savedBefore = false;
  if (target.kind === "column") {
    const hook = board.hooks.columns.find((candidate) => candidate.column === target.column);
    if (hook) Object.assign(fields, { start: hook.start, harness: hook.harness, prompt: hook.prompt });
    savedBefore = !!hook;
  } else if (target.name !== null) {
    const schedule = board.hooks.schedules.find((candidate) => candidate.name === target.name);
    if (schedule) {
      Object.assign(fields, { name: schedule.name, every: schedule.every, at: writeTimeFor(schedule.at, schedule.every),
        from: schedule.hours ? formatHhMm(schedule.hours.from) : "", to: schedule.hours ? formatHhMm(schedule.hours.to) : "",
        days: schedule.days ?? [...WEEKDAYS], start: schedule.start, harness: schedule.harness, prompt: schedule.prompt });
    }
    savedBefore = !!schedule;
  }
  const element = createElement("div", { class: "hook-editor" });
  editor = { target, fields, openedWith: { ...fields }, savedBefore, askingToDiscard: false, error: null,
    anchor: anchor.getBoundingClientRect(), element, board, actions };
  anchor.classList.add("editing");
  document.body.append(element);
  renderHookEditor();
  const focus = target.kind === "schedule" && target.name === null ? ".hook-title" : ".hook-prompt";
  element.querySelector<HTMLElement>(focus)?.focus();
}

export function closeHookEditor(): void {
  if (!editor) return;
  editor.element.remove();
  const { actions } = editor;
  editor = null;
  document.querySelectorAll(".hook-pill.editing").forEach((pill) => pill.classList.remove("editing"));
  actions.refreshBoard();
}

/** A fresh board: the past sessions follow it; what is being typed stays. */
export function updateHookEditor(board: BoardView, actions: BoardActions): void {
  if (!editor) return;
  editor.board = board;
  editor.actions = actions;
  editor.element.querySelector(".hook-past")?.replaceWith(renderPastRunsSection(editor));
}

/** Let go with Escape or a click elsewhere: closes, or asks about unsaved edits. */
function letGoOfHookEditor(escaped: boolean): void {
  if (!editor) return;
  if (!hasUnsavedEdits(editor)) return closeHookEditor();
  // Escape answers the question it asked: the edits are kept.
  editor.askingToDiscard = !(escaped && editor.askingToDiscard);
  renderHookEditor();
}

document.addEventListener("mousedown", (event) => {
  const target = event.target as Element | null;
  if (!editor || !target || editor.element.contains(target) || target.closest(".hook-pill, .menu")) return;
  letGoOfHookEditor(false);
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && editor) letGoOfHookEditor(true);
});

function renderHookEditor(): void {
  if (!editor) return;
  const open = editor;
  const { element, anchor, target } = open;
  element.style.width = `${WIDTH_PX}px`;
  element.style.top = `${anchor.bottom + GAP_PX}px`;
  // Under a column's pill, its right edge on the pill's; under `board`, its left edge.
  const left = target.kind === "column" ? anchor.right - WIDTH_PX - 26 : anchor.left;
  element.style.left = `${Math.max(8, Math.min(left, window.innerWidth - WIDTH_PX - 34))}px`;
  const focused = document.activeElement;
  const focusClass = focused instanceof HTMLElement && element.contains(focused) ? focused.className : null;
  const parts: Array<HTMLElement | null> = [
    ...(target.kind === "schedule" ? renderScheduleFields(open) : [renderColumnTitle(open)]),
    renderStartRow(open),
    renderPromptBox(open),
    open.error ? createElement("div", { class: "hook-error" }, open.error) : null,
    renderButtons(open),
    open.savedBefore ? renderPastRunsSection(open) : null,
  ];
  element.replaceChildren(...parts.filter((part): part is HTMLElement => part !== null));
  if (focusClass) element.querySelector<HTMLElement>(`.${focusClass.split(" ")[0]}`)?.focus();
}

function describeColumnLabel(open: HookEditor, column: string): string {
  return open.board.columns.find((known) => known.id === column)?.label ?? column;
}

function renderColumnTitle(open: HookEditor): HTMLElement {
  const column = open.target.kind === "column" ? open.target.column : "";
  return createElement("div", { class: "hook-heading" }, `When a card arrives in ${describeColumnLabel(open, column)}`);
}

function renderScheduleFields(open: HookEditor): HTMLElement[] {
  const title = createElement("input", { class: "hook-title", placeholder: "Title" });
  title.value = open.fields.name;
  title.addEventListener("input", () => (open.fields.name = title.value));
  const choices = SCHEDULE_EVERY.map((every) => renderChoice(every, open.fields.every === every, "", () => {
    if (open.fields.every === every) return;
    open.fields.at = carryTimeOver(open.fields.at, open.fields.every, every);
    open.fields.every = every;
    renderHookEditor();
  }));
  const asked = findTimeAsked(open.fields.every);
  let at: HTMLElement[] = [];
  if (asked !== "nothing") {
    const input = createElement("input", { class: `hook-at ${asked}`, placeholder: asked === "minute_past" ? ":00" : "08:30" });
    input.value = open.fields.at;
    input.addEventListener("input", () => (open.fields.at = input.value));
    at = [createElement("span", { class: "hook-muted" }, "at"), input];
  }
  return [
    title,
    createElement("div", { class: "hook-row" }, createElement("span", { class: "hook-muted" }, "every"), ...choices, ...at),
    ...(canLimitHours(open.fields.every) ? [renderHoursRow(open)] : []),
    ...(canLimitDays(open.fields.every) ? [renderDaysRow(open)] : []),
  ];
}

function renderHoursRow(open: HookEditor): HTMLElement {
  const renderEnd = (end: "from" | "to", placeholder: string) => {
    const input = createElement("input", { class: `hook-${end} hook-at`, placeholder, title: "Both ends are included. Blank for the whole day" });
    input.value = open.fields[end];
    input.addEventListener("input", () => (open.fields[end] = input.value));
    return input;
  };
  return createElement("div", { class: "hook-row" },
    createElement("span", { class: "hook-muted" }, "from"), renderEnd("from", "00:00"),
    createElement("span", { class: "hook-muted" }, "to"), renderEnd("to", "23:59"));
}

function renderDaysRow(open: HookEditor): HTMLElement {
  const choices = WEEKDAYS.map((day) => {
    const picked = open.fields.days.includes(day);
    return renderChoice(day, picked, picked ? `Do not run on ${day}` : `Run on ${day} too`, () => {
      open.fields.days = WEEKDAYS.filter((known) => (known === day ? !picked : open.fields.days.includes(known)));
      renderHookEditor();
    });
  });
  return createElement("div", { class: "hook-row" }, createElement("span", { class: "hook-muted" }, "on"), ...choices);
}

function renderChoice(label: string, picked: boolean, hover: string, onPick: () => void): HTMLElement {
  const choice = createElement("button", { class: `hook-choice${picked ? " picked" : ""}`, title: hover }, label);
  choice.addEventListener("click", onPick);
  return choice;
}

function renderStartRow(open: HookEditor): HTMLElement {
  // What the hook starts is offered whether or not lite can start it: it is what the file says.
  const starts = OFFERED_STARTS.includes(open.fields.start) ? OFFERED_STARTS : [open.fields.start, ...OFFERED_STARTS];
  const choices = starts.map((start) => renderChoice(start, !open.fields.harness && open.fields.start === start, "", () => {
    open.fields.start = start;
    open.fields.harness = null;
    renderHookEditor();
  }));
  // A harness the file names stays offered, so opening the editor does not change what it starts.
  const harness = open.openedWith.harness;
  if (harness) {
    choices.push(renderChoice(harness, open.fields.harness === harness, "A harness of yours: moon starts it, lite does not", () => {
      open.fields.start = "shell";
      open.fields.harness = harness;
      renderHookEditor();
    }));
  }
  return createElement("div", { class: "hook-row wrap" }, createElement("span", { class: "hook-muted" }, "start"), ...choices);
}

function renderPromptBox(open: HookEditor): HTMLElement {
  const hint = open.fields.harness ? "Prompt - what its command reads as {prompt}" : open.fields.start === "shell" ? "Commands" : "Prompt";
  const placeholders = open.target.kind === "schedule"
    ? "{date} is filled in with today's date"
    : "{title} {notes} {from} {folder} {id} are filled in from the card";
  const prompt = createElement("textarea", { class: "hook-prompt", placeholder: hint, rows: "5", title: placeholders });
  prompt.value = open.fields.prompt;
  prompt.addEventListener("input", () => (open.fields.prompt = prompt.value));
  return prompt;
}

function renderQuietButton(label: string, ink: string, hover: string, onClick: () => void, disabled = false): HTMLButtonElement {
  const button = createElement("button", { class: `hook-button ${ink}`, title: hover }, label);
  button.disabled = disabled;
  button.addEventListener("click", onClick);
  return button;
}

function renderButtons(open: HookEditor): HTMLElement {
  // Edits typed back to what was saved leave nothing to ask about.
  open.askingToDiscard &&= hasUnsavedEdits(open);
  const save = renderQuietButton("[save]", "accent", "", () => saveOpenHook(open));
  if (open.askingToDiscard) {
    return createElement("div", { class: "hook-buttons" },
      createElement("span", { class: "hook-muted" }, "unsaved changes"),
      createElement("span", { class: "spacer" }),
      renderQuietButton("[discard]", "warn", "Close without saving", closeHookEditor),
      renderQuietButton("[keep editing]", "plain", "", () => {
        open.askingToDiscard = false;
        renderHookEditor();
      }),
      save);
  }
  const runNow = open.savedBefore ? renderRunNowButton(open) : null;
  const remove = open.savedBefore
    ? renderQuietButton("[remove]", "muted", "Take this hook off the board, and its file with it", () => removeOpenHook(open))
    : null;
  return createElement("div", { class: "hook-buttons" }, createElement("span", { class: "spacer" }), runNow, remove, save);
}

/** The save the fields make, or what is wrong with them. */
function buildSaveRequest(open: HookEditor): SaveHookRequest | string {
  const { fields, target } = open;
  if (target.kind === "column") {
    return { kind: "column", hook: { column: target.column, start: fields.start, harness: fields.harness, prompt: fields.prompt } };
  }
  if (!fields.name.trim()) return "A schedule needs a title";
  const at = parseTimeFor(fields.every, fields.at);
  if (!at) return describeBadTime(fields.every, fields.at);
  const hours = canLimitHours(fields.every) ? parseTypedHours(fields.from, fields.to) : null;
  if (hours && "error" in hours) return hours.error;
  if (fields.every === "hour" && !doesHourlyEverRun(hours, at.minute)) return `${fields.at} never comes between those hours`;
  const days = canLimitDays(fields.every) ? normalizeDays(fields.days) : null;
  if (days && !days.length) return "Pick a day for it to run on";
  // Moon reads `weekdays`, and not `days:`.
  const isWeekdays = fields.every === "day" && days !== null && formatDaysLimit(days) === "mon-fri";
  return {
    kind: "schedule",
    schedule: { name: fields.name.trim(), every: isWeekdays ? "weekdays" : fields.every, at, hours, days: isWeekdays ? null : days, start: fields.start, harness: fields.harness, prompt: fields.prompt },
    renamedFrom: target.name,
  };
}

function showEditorError(open: HookEditor, error: unknown): void {
  open.error = error instanceof Error ? error.message : String(error);
  if (editor === open) renderHookEditor();
}

function saveOpenHook(open: HookEditor): void {
  const request = buildSaveRequest(open);
  if (typeof request === "string") return showEditorError(open, request);
  api.saveHook(request).then(() => {
    if (editor === open) closeHookEditor();
  }, (error: unknown) => showEditorError(open, error));
}

function removeOpenHook(open: HookEditor): void {
  const { target } = open;
  const request = target.kind === "column" ? { kind: "column" as const, column: target.column } : { kind: "schedule" as const, name: target.name ?? "" };
  closeHookEditor();
  api.removeHook(request).then(open.actions.refreshBoard, showError);
}

/** The card `[run now]` runs a column's hook on: its top card. A schedule runs on the board. */
function findRunNowCard(open: HookEditor): { id: string; title: string } | null {
  if (open.target.kind !== "column") return null;
  const column = open.target.column;
  return open.board.tasks.find((task) => task.column === column) ?? null;
}

/** `[run now]`: fire the saved hook as typed, once, without saving the edits. */
function renderRunNowButton(open: HookEditor): HTMLButtonElement {
  const card = findRunNowCard(open);
  if (open.target.kind === "column" && !card) {
    return renderQuietButton("[run now]", "muted", "There is no card in this column to run it on", () => undefined, true);
  }
  const hover = card ? `Run it now on ${JSON.stringify(card.title)}, as typed` : "Run it now on the board, as typed";
  return renderQuietButton("[run now]", "accent-2", hover, () => {
    const saved = buildSaveRequest(open);
    if (typeof saved === "string") return showEditorError(open, saved);
    const request: RunHookNowRequest = saved.kind === "column"
      ? { kind: "column", hook: saved.hook, task: card?.id ?? null }
      : { kind: "schedule", schedule: saved.schedule };
    api.runHookNow(request).then(({ taskId, runId, terminalId }) => {
      // The editor stays open, with what was typed, for another try.
      open.error = null;
      if (editor === open) renderHookEditor();
      const title = card?.title ?? open.board.boardTask?.title ?? "board";
      const start = saved.kind === "column" ? saved.hook.start : saved.schedule.start;
      const run: RunView = {
        id: runId, kind: start === "shell" ? "shell" : "agent", agent: start === "shell" ? "none" : start === "codex" ? "codex" : "claude",
        name: start, state: "running_here", terminalId, startedAtUnix: Date.now() / 1000, canResume: false, quietForSecs: null,
        startedByHook: null,
      };
      open.actions.openRunTerminal({ id: taskId, title }, run);
      open.actions.refreshBoard();
    }, (error: unknown) => showEditorError(open, error));
  });
}

/** Under the buttons: the hook's runs, newest first. A schedule not saved has run nothing. */
function renderPastRunsSection(open: HookEditor): HTMLElement {
  const { target } = open;
  const label = target.kind === "column" ? describeColumnLabel(open, target.column) : target.name;
  const runs = label ? collectRunsOfHook(open.board, label) : [];
  return renderPastSessions(runs, open.actions, (error) => showEditorError(open, error), () => {
    // The editor would stand over the tab. One holding edits stays.
    if (editor === open && !hasUnsavedEdits(open)) closeHookEditor();
  });
}

// The page's copy of the project: the repo's targets and this window's color, refetched when the
// window gains focus (the file may have been edited by hand or by moon). Runs a target's command
// in the Build terminal, and keeps moon's chords for the target run last.

import { PROJECT_COMMANDS, type BuildTarget, type ProjectCommand, type ProjectSettingsView, type WorkspaceColor } from "../../board_types.js";
import { api } from "../api_client.js";
import { showError } from "../dom_helpers.js";
import { isControlKeyTypedInTerminal } from "../terminal_chords.js";
import { paintWorkspaceColor } from "./workspace_paint.js";

/** main.ts opens or focuses the Build terminal's tab on this event, `detail.terminalId`. */
export const OPEN_BUILD_TERMINAL_EVENT = "moontasks:open-build-terminal";
/** The pane opener listens for this one. */
export const OPEN_PROJECT_SETTINGS_EVENT = "moontasks:open-project-settings";
const RESTART_RUN_COMMAND = "@restart";

let project: ProjectSettingsView = { targets: [], workspaceColor: "plain", fileProblem: null };
let lastRunTarget: string | null = null;
const listeners = new Set<() => void>();

export function readProject(): ProjectSettingsView {
  return project;
}

/** Calls `listener` each time the project changes; returns the unsubscribe. */
export function watchProject(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function takeProject(next: ProjectSettingsView): void {
  const changed = JSON.stringify(next) !== JSON.stringify(project);
  project = next;
  paintWorkspaceColor(project.workspaceColor);
  if (changed) for (const listener of listeners) listener();
}

export async function refreshProject(): Promise<void> {
  try {
    takeProject(await api.fetchProject());
  } catch {
    // An older server without /api/project: no Project menu targets, plain color.
  }
}

export async function saveProjectTargets(targets: BuildTarget[]): Promise<void> {
  takeProject(await api.saveProjectTargets(targets));
}

export function setWorkspaceColor(color: WorkspaceColor): void {
  api.setWorkspaceColor(color).then(takeProject, showError);
}

/** Whether the menu offers `which` for `target` (moon's BuildTarget::line is some). */
export function canTargetRunCommand(target: BuildTarget, which: ProjectCommand): boolean {
  if (which === "build") return !!target.build;
  if (which === "run") return !!target.run && target.run !== RESTART_RUN_COMMAND;
  return !!target.build && !!target.run;
}

export function describeProjectCommand(which: ProjectCommand): string {
  return which === "build" ? "Build" : which === "run" ? "Run" : "Build and Run";
}

export function runProjectCommand(target: string, which: ProjectCommand): void {
  lastRunTarget = target;
  api.runProjectCommand(target, which).then(({ terminalId }) => {
    document.dispatchEvent(new CustomEvent(OPEN_BUILD_TERMINAL_EVENT, { detail: { terminalId } }));
  }, showError);
}

/** The target moon's chords run: the one run last while it is still there, else the first. */
export function findTargetToRepeat(): BuildTarget | null {
  return project.targets.find((target) => target.name === lastRunTarget) ?? project.targets[0] ?? null;
}

/** moon's macOS chords: ⌘⇧B build, ⌘R run, ⌘⌥B build and run, of the target to repeat. */
export function readProjectChord(event: KeyboardEvent): ProjectCommand | null {
  const modifier = navigator.platform.toLowerCase().includes("mac") ? event.metaKey : event.ctrlKey;
  if (!modifier) return null;
  if (event.code === "KeyB" && event.shiftKey && !event.altKey) return "build";
  if (event.code === "KeyB" && event.altKey && !event.shiftKey) return "build-and-run";
  if (event.code === "KeyR" && !event.shiftKey && !event.altKey) return "run";
  return null;
}

/** The chord a command's menu item shows, on the target to repeat. */
export function describeProjectChord(which: ProjectCommand): string {
  return which === "build" ? "⇧⌘B" : which === "run" ? "⌘R" : "⌥⌘B";
}

export function installProjectState(): void {
  void refreshProject();
  window.addEventListener("focus", () => void refreshProject());
  window.addEventListener("keydown", (event) => {
    const which = readProjectChord(event);
    if (!which || isControlKeyTypedInTerminal(event)) return;
    const target = findTargetToRepeat();
    // With nothing to run, ⌘R stays the browser's reload.
    if (!target || !canTargetRunCommand(target, which)) return;
    event.preventDefault();
    event.stopPropagation();
    runProjectCommand(target.name, which);
  }, true);
}

export { PROJECT_COMMANDS };

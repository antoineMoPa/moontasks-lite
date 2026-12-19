// The menus of classic moon's bar (src/native/menu/linux.rs), with what lite has: File, View,
// Project (a submenu per target, then Project Settings…), Tools and Window.

import { PROJECT_COMMANDS } from "../../board_types.js";
import { requestShellAtRepo } from "../api_client.js";
import { openPaletteInMode } from "../command_palette.js";
import { openProjectSettings } from "../project/project_pane.js";
import { openProjectScreen, openSwitchProjectScreen } from "../project/project_switch.js";
import { buildRecentProjectEntries, refreshRecentProjects } from "../project/project_recent_windows.js";
import { restartBoardServer } from "../server_restart.js";
import { isInDesktopWindow, openNewBoardWindow } from "../desktop_window.js";
import {
  canTargetRunCommand,
  describeProjectChord,
  describeProjectCommand,
  findTargetToRepeat,
  readProject,
  runProjectCommand,
} from "../project/project_state.js";
import { openRepoReviewPane, openSubmodulesPane } from "../review_pane.js";
import { openWireTab } from "../wire/wire_tab.js";
import { openWorkLogAtNewEntry } from "../files/work_log_opening.js";
import { createMenuBar, type MenuDefinition, type MenuEntry } from "./menu_bar.js";

export interface AppMenuActions {
  focusFilter(): void;
  closeActiveTab(): void;
  startNewTask(): void;
}

const IS_MAC = navigator.platform.toLowerCase().includes("mac");
const MOD = IS_MAC ? "⌘" : "Ctrl+";

function buildProjectEntries(): MenuEntry[] {
  const project = readProject();
  const repeat = findTargetToRepeat();
  refreshRecentProjects();
  const targets: MenuEntry[] = project.targets.map((target) => ({
    kind: "submenu",
    label: target.name,
    entries: () => PROJECT_COMMANDS.filter((which) => canTargetRunCommand(target, which)).map((which): MenuEntry => ({
      kind: "item",
      label: describeProjectCommand(which),
      // moon's chords run the target run last: its items carry them.
      ...(IS_MAC && target === repeat ? { shortcut: describeProjectChord(which) } : {}),
      run: () => runProjectCommand(target.name, which),
    })),
  }));
  if (!targets.length) targets.push({ kind: "note", label: project.fileProblem ? ".moontasks.json does not read" : "no targets yet" });
  // classic's order: Switch Project…, a line, the targets, a line, Project Settings…. Lite adds
  // Open Project… (any folder, in another window) and Open in New Window (the recent ones).
  return [
    { kind: "item", label: "Switch Project…", run: openSwitchProjectScreen },
    { kind: "item", label: "Open Project…", run: openProjectScreen },
    { kind: "submenu", label: "Open in New Window", entries: buildRecentProjectEntries },
    { kind: "separator" },
    ...targets,
    { kind: "separator" },
    { kind: "item", label: "Project Settings…", run: openProjectSettings },
  ];
}

export function createAppMenuBar(actions: AppMenuActions): HTMLElement {
  const menus: MenuDefinition[] = [
    { title: "File", entries: () => [
      { kind: "item", label: "New Task", run: actions.startNewTask },
      { kind: "separator" },
      { kind: "item", label: "Find File…", shortcut: `${MOD}P`, run: () => openPaletteInMode("files") },
      { kind: "item", label: "Search Contents…", run: () => openPaletteInMode("contents") },
    ] },
    { title: "View", entries: () => [
      { kind: "item", label: "Command Palette", shortcut: `${MOD}K`, run: () => openPaletteInMode("all") },
      { kind: "item", label: "Filter Cards", shortcut: `${MOD}F`, run: actions.focusFilter },
    ] },
    { title: "Project", entries: buildProjectEntries },
    { title: "Tools", entries: () => [
      { kind: "item", label: "Review", run: () => openRepoReviewPane(".", "review") },
      { kind: "item", label: "Work Log", run: openWorkLogAtNewEntry },
      { kind: "item", label: "Wire", run: openWireTab },
      { kind: "item", label: "Submodule Status", run: openSubmodulesPane },
    ] },
    { title: "Window", entries: () => [
      { kind: "item", label: "New Window", ...(IS_MAC && isInDesktopWindow() ? { shortcut: "⌘N" } : {}), run: openNewBoardWindow },
      { kind: "item", label: "New Shell", shortcut: `${MOD}T`, run: () => requestShellAtRepo(".") },
      { kind: "item", label: "Close Tab", shortcut: `${MOD}W`, run: actions.closeActiveTab },
      { kind: "separator" },
      { kind: "item", label: "Reload", run: () => location.reload() },
      // classic's Restart: the server starts again on the code installed now.
      { kind: "item", label: "Restart", run: () => void restartBoardServer() },
    ] },
  ];
  return createMenuBar(menus);
}

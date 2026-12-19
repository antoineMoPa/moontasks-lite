// Project › Open in New Window: moon's recent projects, each opening its board in another
// window while this one stays. Menus build their entries at once, so the list comes from the
// last fetch: the Project menu refetches it each time it opens, before its submenu shows.

import type { RecentProject } from "../../board_types.js";
import type { MenuEntry } from "../menu/menu_bar.js";
import { openNewBoardWindow } from "../desktop_window.js";
import { showError, showNote } from "../dom_helpers.js";
import { openFolderInNewWindow } from "./project_new_window.js";
import { elidePath, requestSwitchJson } from "./project_switch_requests.js";

/** Shorter than the launch screen's: it sits beside the name in a menu row. */
const PARENT_CHARS = 32;

let recentProjects: RecentProject[] | null = null;

export function refreshRecentProjects(): void {
  void requestSwitchJson<{ projects: RecentProject[] }>("GET", "/api/projects/recent")
    .then(({ projects }) => {
      recentProjects = projects;
    })
    .catch(() => undefined);
}

/** The submenu's rows: every recent project still on disk, this board's too (a second window). */
export function buildRecentProjectEntries(): MenuEntry[] {
  if (!recentProjects) return [{ kind: "note", label: "loading…" }];
  const projects = recentProjects.filter((project) => !project.missing);
  if (!projects.length) return [{ kind: "note", label: "no recent projects" }];
  return projects.map((project): MenuEntry => ({
    kind: "item",
    label: project.current ? `${project.name} (this board)` : project.name,
    shortcut: elidePath(project.parent, PARENT_CHARS),
    run: () => void openProjectInNewWindow(project),
  }));
}

async function openProjectInNewWindow(project: RecentProject): Promise<void> {
  if (project.current) return openNewBoardWindow();
  showNote(`opening ${project.name} in a new window…`);
  await openFolderInNewWindow(project.path, false).catch(showError);
}

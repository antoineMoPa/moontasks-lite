// Switch Project…'s API: the recent projects, folder suggestions for the path box, and the URL
// of the board the window goes to (a new folder with a git repo first, for New project…).

import type { RecentProject } from "../board_types.js";
import type { ApiHandler } from "../server/review_routes.js";
import { UserError } from "../store/board_file.js";
import { openBoardWindow } from "../server/desktop_shell.js";
import {
  askServerOfRepoToOpenWindow,
  checkOpenableFolder,
  createProjectFolder,
  findBoardUrlOfRepo,
  isSameRepo,
  listRecentProjects,
  resolveTypedFolder,
  suggestFolders,
} from "./project_switch.js";
import { pickFolder } from "./folder_picker.js";

export interface SwitchAnswer {
  /** Where the window goes; null when the folder is the board already open. */
  url: string | null;
  /** An older lite server on that repo opened a window of its own. */
  openedWindow?: boolean;
}

export interface NewWindowAnswer {
  /** For a browser to open in a tab; null when a window opened already, or for this board itself. */
  url: string | null;
  /** The folder is the board this server serves: the page opens its own new window. */
  same?: boolean;
}

/**
 * Project › Open Project… and Open in New Window: the board of `path` (made first with `create`)
 * in another window, this one staying. A desktop page asks the server serving that repo to open
 * the window, so it lives with that server.
 */
async function openRepoInNewWindow(repoPath: string, body: Record<string, unknown>): Promise<NewWindowAnswer> {
  if (typeof body.path !== "string") throw new UserError("path must be a string");
  const folder = resolveTypedFolder(body.path);
  if (body.create === true) createProjectFolder(folder);
  else checkOpenableFolder(folder);
  if (isSameRepo(folder, repoPath)) return { url: null, same: true };
  const reached = await findBoardUrlOfRepo(folder);
  if (!("url" in reached)) return { url: null };
  if (body.desktop !== true) return { url: reached.url };
  if (!(await askServerOfRepoToOpenWindow(folder))) await openBoardWindow(reached.url, { forceBrowser: false, onShellExit: () => undefined });
  return { url: null };
}

export function buildProjectSwitchRoutes(repoPath: string): Array<[string, RegExp, ApiHandler]> {
  return [
    ["GET", /^\/api\/projects\/recent$/, (): { repoPath: string; projects: RecentProject[] } =>
      ({ repoPath, projects: listRecentProjects(repoPath) })],
    ["GET", /^\/api\/projects\/folders$/, (_, __, url) => ({ folders: suggestFolders(url.searchParams.get("q") ?? "") })],
    ["POST", /^\/api\/projects\/switch$/, async (_, body): Promise<SwitchAnswer> => {
      if (typeof body.path !== "string") throw new UserError("path must be a string");
      const folder = resolveTypedFolder(body.path);
      if (body.create === true) createProjectFolder(folder);
      else checkOpenableFolder(folder);
      if (isSameRepo(folder, repoPath)) return { url: null };
      const reached = await findBoardUrlOfRepo(folder);
      return "url" in reached ? { url: reached.url } : { url: null, openedWindow: true };
    }],
    ["POST", /^\/api\/projects\/open-window$/, (_, body) => openRepoInNewWindow(repoPath, body)],
    ["POST", /^\/api\/projects\/pick$/, async (_, body) => {
      const purpose = body.purpose === "new" ? "new" : "open";
      const from = typeof body.from === "string" && body.from.trim() ? resolveTypedFolder(body.from) : "";
      return { path: await pickFolder(purpose, from) };
    }],
  ];
}

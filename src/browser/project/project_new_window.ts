// A project's board in another window, this one staying: Project › Open Project… and
// Project › Open in New Window.

import { isInDesktopWindow, openNewBoardWindow } from "../desktop_window.js";
import { requestSwitchJson } from "./project_switch_requests.js";

interface NewWindowAnswer {
  url: string | null;
  same?: boolean;
}

/** Open the board of `path` in another window; `create` makes the folder and its git repo first. */
export async function openFolderInNewWindow(path: string, create: boolean): Promise<void> {
  const desktop = isInDesktopWindow();
  // A browser opens the tab now, while the click still allows popups, and fills it in later.
  const tab = desktop ? null : window.open("about:blank", "_blank");
  // Nothing was opened or made yet, so a second click can try again. The system picker can stay
  // open longer than a click allows popups for.
  if (!desktop && !tab) throw new Error(`the browser blocked the new tab: ${create ? "allow popups for this page, then try again" : "allow popups for this page, then open it again"}`);
  try {
    const answer = await requestSwitchJson<NewWindowAnswer>("POST", "/api/projects/open-window", { path, create, desktop });
    if (answer.url && tab) {
      tab.location.href = answer.url;
      return;
    }
    tab?.close();
    if (answer.same) openNewBoardWindow();
  } catch (failure) {
    tab?.close();
    throw failure;
  }
}

// File tabs in the frames workspace (moon's tab_on_file): a file already open is brought
// forward, not opened twice; a new one joins the frame the other file tabs are in, else the
// side frame. A tab with unsaved edits takes two presses to close, as in moon.

import { showError } from "../dom_helpers.js";
import type { FramesLayout, Id } from "../frames/frames_layout.js";
import type { FramePane, FramesView } from "../frames/frames_view.js";
import { FILE_TABS_CHANGED_EVENT, OPEN_FILE_EVENT, openFileInTab, type OpenFileRequest } from "./file_opening.js";
import { FileView } from "./file_view.js";
import "./files.css";

export interface FileTabsHost {
  layout: FramesLayout<FramePane>;
  frames: FramesView;
  openSidePane(payload: FramePane): Id;
}

interface FileTab {
  path: string;
  paneId: Id;
  view: FileView;
}

export function installFileTabs(host: FileTabsHost): void {
  const tabs: FileTab[] = [];
  const announceFileTabs = () => {
    document.dispatchEvent(new CustomEvent<string[]>(FILE_TABS_CHANGED_EVENT, { detail: tabs.map((tab) => tab.path) }));
  };

  const retitleFileTab = (tab: FileTab) => {
    const payload = host.layout.panes.get(tab.paneId);
    if (!payload) return;
    const marker = tab.view.isDirty();
    const hover = tab.view.absolutePath;
    if (payload.marker === marker && payload.hover === hover) return;
    payload.marker = marker;
    payload.hover = hover;
    // Redrawing the strips moves the pane elements, which drops the caret: put it back.
    const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    host.frames.renderWorkspace();
    if (focused?.isConnected && document.activeElement !== focused) focused.focus({ preventScroll: true });
  };

  const openFileTab = (path: string, line?: number, workLogStamp?: string, editing = false) => {
    const open = tabs.find((tab) => tab.path === path);
    if (open && host.layout.panes.has(open.paneId)) {
      if (line) open.view.revealLine(line);
      if (workLogStamp) open.view.addWorkLogEntry(workLogStamp);
      if (editing) open.view.openForEditing();
      return host.frames.focusFramePane(open.paneId);
    }
    const tab: FileTab = { path, paneId: 0, view: null as unknown as FileView };
    tab.view = new FileView(path, {
      openFileInTab: (target) => openFileInTab(target),
      onTabLooksChanged: () => retitleFileTab(tab),
    });
    const payload: FramePane = {
      title: tab.view.readTabTitle(),
      hover: path,
      element: tab.view.element,
      closable: true,
      setPaneVisible: (visible) => tab.view.setFileVisible(visible),
      confirmPaneClose: () => confirmFileTabClose(tab),
      onPaneClosed: () => {
        tab.view.disposeFileView();
        tabs.splice(tabs.indexOf(tab), 1);
        announceFileTabs();
      },
    };
    // Beside the other file tabs when there are some, else where side panes open.
    const sibling = [...tabs].reverse().find((other) => host.layout.findFrameOfPane(other.paneId) !== null);
    const frame = sibling ? host.layout.findFrameOfPane(sibling.paneId) : null;
    if (frame !== null && frame !== host.layout.findPrimaryFrame()) {
      tab.paneId = host.layout.addPane(frame, payload);
      host.frames.focusFramePane(tab.paneId);
    } else tab.paneId = host.openSidePane(payload);
    tabs.push(tab);
    announceFileTabs();
    if (line) tab.view.revealLine(line);
    if (workLogStamp) tab.view.addWorkLogEntry(workLogStamp);
    if (editing) tab.view.openForEditing();
  };

  /** moon's close_would_lose_edits: the first press says so, the second discards. */
  const confirmFileTabClose = (tab: FileTab): boolean => {
    if (!tab.view.isDirty() || tab.view.closeConfirmed) return true;
    tab.view.closeConfirmed = true;
    showError(new Error(`${tab.path} has unsaved edits - close again to discard them`));
    return false;
  };

  document.addEventListener(OPEN_FILE_EVENT, (event) => {
    const { path, line, workLogStamp, absolute, editing } = (event as CustomEvent<OpenFileRequest>).detail;
    if (path) openFileTab(absolute ? path : path.replace(/^\.?\/+/, ""), line, workLogStamp, editing);
  });
  window.addEventListener("beforeunload", (event) => {
    if (tabs.some((tab) => tab.view.isDirty())) event.preventDefault();
  });
  // `/?file=path`: a file asked for from another page (the review's ⌘-click).
  const asked = new URLSearchParams(location.search).get("file");
  if (asked) {
    history.replaceState(null, "", location.pathname);
    openFileTab(asked);
  }
}

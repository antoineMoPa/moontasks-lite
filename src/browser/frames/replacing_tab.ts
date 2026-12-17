// One tab for pages of a kind: the next page takes the place of the one shown, where its tab
// is, so reviews and web pages do not pile up in the strip.

import type { FramesLayout, Id } from "./frames_layout.js";
import type { FramePane, FramesView } from "./frames_view.js";

export interface ReplacingTabHost {
  layout: FramesLayout<FramePane>;
  frames: FramesView;
  openSidePane(payload: FramePane): Id;
}

/** Returns what opens a page in the tab: the page already shown just comes forward. */
export function createReplacingTabOpener(host: ReplacingTabHost): (url: string, makePane: () => FramePane) => void {
  let shown: { url: string; paneId: Id } | null = null;
  return (url, makePane) => {
    const paneId = shown && host.layout.panes.has(shown.paneId) ? shown.paneId : null;
    if (paneId !== null && shown?.url === url) return host.frames.focusFramePane(paneId);
    if (paneId !== null) host.frames.replaceFramePane(paneId, makePane());
    shown = { url, paneId: paneId ?? host.openSidePane(makePane()) };
  };
}

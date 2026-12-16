// `edit --wait` (moon's `wait_until_closed`): the shell asks `still_open` until the tab it
// opened is closed. The pages report their open file tabs; a tab not reported yet counts as
// open for a short while, since the page opens it a moment after the ask is answered.

/** How long a tab asked for may take to show up in a page's report before the wait gives up. */
export const TAB_SHOW_UP_MS = 10_000;

interface EditWait {
  tabPath: string;
  askedAtMs: number;
  seenOpen: boolean;
}

export class EditWaits {
  private readonly waits = new Map<string, EditWait>();

  constructor(private readonly nowMs: () => number = Date.now) {}

  /** `asked` is the path the shell named; `tabPath` the path the page's tab is opened by. */
  startWaitingForTab(asked: string, tabPath: string): void {
    this.waits.set(asked, { tabPath, askedAtMs: this.nowMs(), seenOpen: false });
  }

  /** Whether the tab of a wait on `asked` is still open; a closed one ends the wait. */
  isWaitedTabStillOpen(asked: string, isFileTabOpen: (tabPath: string) => boolean): boolean {
    const wait = this.waits.get(asked);
    if (!wait) return false;
    if (isFileTabOpen(wait.tabPath)) {
      wait.seenOpen = true;
      return true;
    }
    if (!wait.seenOpen && this.nowMs() - wait.askedAtMs < TAB_SHOW_UP_MS) return true;
    this.waits.delete(asked);
    return false;
  }
}

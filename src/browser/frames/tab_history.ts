// The tabs that were in front, so that closing one lands on the one seen before it. No DOM.

import type { Id } from "./frames_layout.js";

export const TAB_HISTORY_LIMIT = 32;

/** Each tab is listed once, at its last visit. */
export class TabHistory {
  /** Oldest visit first. */
  private visited: Id[] = [];

  recordVisit(pane: Id): void {
    this.forgetPane(pane);
    this.visited.push(pane);
    if (this.visited.length > TAB_HISTORY_LIMIT) this.visited.shift();
  }

  forgetPane(pane: Id): void {
    this.visited = this.visited.filter((candidate) => candidate !== pane);
  }

  /** The last visited of these panes; null when the history has none of them. */
  findLastVisited(among: Iterable<Id>): Id | null {
    const candidates = new Set(among);
    for (let at = this.visited.length - 1; at >= 0; at--) if (candidates.has(this.visited[at]!)) return this.visited[at]!;
    return null;
  }
}

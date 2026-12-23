// The tabs that were in front, so that closing one lands on the one seen before it. No DOM.
export const TAB_HISTORY_LIMIT = 32;
/** Each tab is listed once, at its last visit. */
export class TabHistory {
    /** Oldest visit first. */
    visited = [];
    recordVisit(pane) {
        this.forgetPane(pane);
        this.visited.push(pane);
        if (this.visited.length > TAB_HISTORY_LIMIT)
            this.visited.shift();
    }
    forgetPane(pane) {
        this.visited = this.visited.filter((candidate) => candidate !== pane);
    }
    /** The last visited of these panes; null when the history has none of them. */
    findLastVisited(among) {
        const candidates = new Set(among);
        for (let at = this.visited.length - 1; at >= 0; at--)
            if (candidates.has(this.visited[at]))
                return this.visited[at];
        return null;
    }
}

// Watch `.moontasks/` and call back once a burst of changes settles. moon, agents and hand
// edits all write there, so the browser refetches on every settled change.
import { existsSync, watch } from "node:fs";
import { findTasksRoot } from "../store/board_file.js";
const SETTLE_MS = 150;
/** Also check every few seconds: recursive fs.watch can miss events on some file systems. */
const SAFETY_POLL_MS = 5000;
export function watchBoardFolder(repoPath, onBoardChanged) {
    const root = findTasksRoot(repoPath);
    let settleTimer = null;
    let watcher = null;
    const scheduleBoardChanged = (fileName) => {
        // Our own atomic-write temporaries settle into the real file right after.
        if (fileName?.endsWith(".tmp"))
            return;
        if (settleTimer)
            clearTimeout(settleTimer);
        settleTimer = setTimeout(() => {
            settleTimer = null;
            onBoardChanged();
        }, SETTLE_MS);
    };
    const startWatchingWhenFolderExists = () => {
        if (watcher || !existsSync(root))
            return;
        try {
            watcher = watch(root, { recursive: true }, (_event, fileName) => scheduleBoardChanged(fileName?.toString()));
            watcher.on("error", () => {
                watcher?.close();
                watcher = null;
            });
        }
        catch {
            watcher = null;
        }
    };
    startWatchingWhenFolderExists();
    const poll = setInterval(() => {
        startWatchingWhenFolderExists();
        scheduleBoardChanged();
    }, SAFETY_POLL_MS);
    return {
        stop() {
            clearInterval(poll);
            if (settleTimer)
                clearTimeout(settleTimer);
            watcher?.close();
        },
    };
}

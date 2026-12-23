// /api/commit*: moon's commit pane for the repo a review page shows. What is staged and where a
// push goes, "stage all", the messages of the reviews waiting on it, and the runs.
import { collectPendingReviews, chooseRequestedMessage, describeReviewMessage } from "../commit/commit_reviews.js";
import { CommitRuns } from "../commit/commit_runs.js";
import { readCommitState, setFileStaging, stageEveryChange } from "../commit/commit_state.js";
import { discardFileChanges } from "../commit/discard_file.js";
import { findReviewRepoPath } from "../review/review_diff.js";
import { UserError } from "../store/board_file.js";
import { findReviewOfBody, readEveryReviewDiffOfBody } from "./review_routes.js";
/** Routes are built per request; the runs live as long as the server's PTYs. */
const commitRunsOfPtys = new WeakMap();
const RUN_KINDS = ["commit", "push", "pr"];
export function buildCommitRoutes(boardRepo, ptys) {
    let runs = commitRunsOfPtys.get(ptys);
    if (!runs)
        commitRunsOfPtys.set(ptys, (runs = new CommitRuns(ptys)));
    const commitRuns = runs;
    return [
        ["GET", /^\/api\/commit$/, (_, __, url) => readCommitPanelData(boardRepo, commitRuns, readRefOfQuery(url))],
        ["POST", /^\/api\/commit\/stage-all$/, async (_, body) => {
                stageEveryChange(await findCommitRepoPath(boardRepo, body));
                return { ok: true };
            }],
        ["POST", /^\/api\/commit\/stage-file$/, async (_, body) => {
                const paths = Array.isArray(body.paths) ? body.paths.filter((path) => typeof path === "string" && path.length > 0) : [];
                if (!paths.length)
                    throw new UserError("paths must name the files to stage");
                if (typeof body.stage !== "boolean")
                    throw new UserError("stage must be true or false");
                setFileStaging(await findCommitRepoPath(boardRepo, body), paths, body.stage);
                return { ok: true };
            }],
        ["POST", /^\/api\/commit\/discard-file$/, async (_, body) => {
                if (typeof body.path !== "string" || !body.path)
                    throw new UserError("path must name the file to discard");
                if (await readEveryReviewDiffOfBody(boardRepo, body))
                    throw new UserError("open the file's own review to discard it");
                const { review } = await findReviewOfBody(boardRepo, body);
                if (review?.commit)
                    throw new UserError("this review shows a commit: there are no local changes to discard");
                await discardFileChanges(findReviewRepoPath(boardRepo, review), body.path, typeof body.version === "string" ? body.version : null);
                return { ok: true };
            }],
        ["POST", /^\/api\/commit\/runs$/, async (_, body) => {
                const kind = RUN_KINDS.find((candidate) => candidate === body.kind);
                if (!kind)
                    throw new UserError("kind must be commit, push or pr");
                const message = typeof body.message === "string" ? body.message : null;
                if (kind === "commit" && message === null)
                    throw new UserError("a commit needs a message");
                return commitRuns.startCommitRun(boardRepo, await findCommitRepoPath(boardRepo, body), { kind, message, pushesFirst: body.pushesFirst === true }, readShownReviewKey(body));
            }],
        ["GET", /^\/api\/commit\/runs\/([^/]+)$/, ([runId]) => commitRuns.readCommitRun(runId)],
    ];
}
function readRefOfQuery(url) {
    return { task: url.searchParams.get("task"), review: url.searchParams.get("review"), repo: url.searchParams.get("repo") };
}
function readShownReviewKey(body) {
    return typeof body.task === "string" && typeof body.review === "string" ? body.review : null;
}
async function findCommitRepoPath(boardRepo, body) {
    return findReviewRepoPath(boardRepo, (await findReviewOfBody(boardRepo, body)).review);
}
async function readCommitPanelData(boardRepo, runs, ref) {
    const repoPath = await findCommitRepoPath(boardRepo, ref);
    const state = readCommitState(repoPath);
    const pending = collectPendingReviews(boardRepo, repoPath, state.branchName);
    return {
        repoPath,
        state,
        requestedMessage: chooseRequestedMessage(pending, readShownReviewKey(ref)),
        pendingReviews: pending.map(describeReviewMessage),
        run: runs.findLastRunOfRepo(repoPath),
    };
}

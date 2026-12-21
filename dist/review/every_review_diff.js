// Every review of a task on one page: each review's change (its commit, or its repo's local
// changes) read in turn and stacked into one diff, a section per change, so the whole of the
// task's work scrolls past at once - pull requests' commits included.
import { fillCommitOfDoneReview, findPullRequestUrl } from "./review_links.js";
import { findReviewRepoPath, readReviewDiff } from "./review_diff.js";
/** The task's reviews in the order they name (`order:`), the unnumbered last, then by file name. */
export function sortReviewsByOrder(reviews) {
    const placeOf = (review) => review.order ?? Number.POSITIVE_INFINITY;
    return [...reviews].sort((a, b) => placeOf(a) - placeOf(b) || a.fileName.localeCompare(b.fileName));
}
/** What the page shows of a review: no task id nor commit body, and its pull request as a link. */
function describeReviewView(boardRepo, { task: _task, body: _body, ...view }) {
    const prUrl = findPullRequestUrl(boardRepo, view);
    return prUrl ? { ...view, prUrl } : view;
}
/**
 * One section per change: reviews that show the same one (local changes of one repo, or one
 * commit) share it. A file's `section` says where it belongs; a file's stage is dropped, since
 * staging and committing belong to the page of one review.
 */
export function readEveryReviewDiff(boardRepo, reviews) {
    const sections = [];
    const sectionOfChange = new Map();
    const files = [];
    for (const stored of sortReviewsByOrder(reviews)) {
        const review = fillCommitOfDoneReview(boardRepo, stored);
        const repoLabel = review.repo ?? ".";
        let repoPath;
        try {
            repoPath = findReviewRepoPath(boardRepo, review);
        }
        catch (error) {
            sections.push({ reviews: [describeReviewView(boardRepo, review)], repoLabel, repoPath: repoLabel, commit: review.commit ?? null, error: describeError(error) });
            continue;
        }
        const changeKey = `${repoPath}@${review.commit ?? ""}`;
        const shared = sectionOfChange.get(changeKey);
        if (shared) {
            shared.reviews.push(describeReviewView(boardRepo, review));
            continue;
        }
        const section = { reviews: [describeReviewView(boardRepo, review)], repoLabel, repoPath, commit: review.commit ?? null };
        sectionOfChange.set(changeKey, section);
        sections.push(section);
        const index = sections.length - 1;
        try {
            for (const file of readReviewDiff(boardRepo, review).files) {
                delete file.stage;
                files.push({ ...file, section: index });
            }
        }
        catch (error) {
            section.error = describeError(error);
        }
    }
    return { diff: { repoLabel: ".", repoPath: boardRepo, commit: null, files }, sections };
}
/** The repo a comment's hunk is in, on a page of every review; the first section's when its hunk is gone. */
export function findRepoOfHunk(every, hunkId) {
    const file = every.diff.files.find((candidate) => candidate.hunks.some((hunk) => hunk.id === hunkId));
    const section = every.sections[file?.section ?? 0];
    return section?.repoPath ?? every.diff.repoPath;
}
function describeError(error) {
    return error instanceof Error && error.message ? error.message : "its diff could not be read";
}

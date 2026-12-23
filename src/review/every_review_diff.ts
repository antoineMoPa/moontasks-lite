// Every review of a task on one page: each review's change (its commit, or its repo's local
// changes) read a few at a time and stacked into one diff, a section per change, so the whole of the
// task's work scrolls past at once - pull requests' commits included.

import type { DiffFile, ReviewDiff, ReviewSection, ReviewView } from "../board_types.js";
import { readFewAtOnce } from "../repo/git_background.js";
import type { StoredReview } from "../store/reviews.js";
import { fillCommitOfDoneReview, findPullRequestUrl } from "./review_links.js";
import { findReviewRepoPath, readReviewDiff } from "./review_diff.js";

export interface EveryReviewDiff {
  diff: ReviewDiff;
  sections: ReviewSection[];
}

/** The task's reviews in the order they name (`order:`), the unnumbered last, then by file name. */
export function sortReviewsByOrder<T extends Pick<StoredReview, "order" | "fileName">>(reviews: T[]): T[] {
  const placeOf = (review: T) => review.order ?? Number.POSITIVE_INFINITY;
  return [...reviews].sort((a, b) => placeOf(a) - placeOf(b) || a.fileName.localeCompare(b.fileName));
}

/** What the page shows of a review: no task id nor commit body, and its pull request as a link. */
function describeReviewView(boardRepo: string, { task: _task, body: _body, ...view }: StoredReview): ReviewView {
  const prUrl = findPullRequestUrl(boardRepo, view);
  return prUrl ? { ...view, prUrl } : view;
}

/**
 * One section per change: reviews that show the same one (local changes of one repo, or one
 * commit) share it. A file's `section` says where it belongs; a file's stage is dropped, since
 * staging and committing belong to the page of one review.
 */
export async function readEveryReviewDiff(boardRepo: string, reviews: StoredReview[]): Promise<EveryReviewDiff> {
  const sections: ReviewSection[] = [];
  const sectionOfChange = new Map<string, ReviewSection>();
  const changes: Array<{ section: number; review: StoredReview }> = [];
  for (const review of await readFewAtOnce(sortReviewsByOrder(reviews), (stored) => fillCommitOfDoneReview(boardRepo, stored))) {
    const repoLabel = review.repo ?? ".";
    let repoPath: string;
    try {
      repoPath = findReviewRepoPath(boardRepo, review);
    } catch (error) {
      sections.push({ reviews: [describeReviewView(boardRepo, review)], repoLabel, repoPath: repoLabel, commit: review.commit ?? null, error: describeError(error) });
      continue;
    }
    const changeKey = `${repoPath}@${review.commit ?? ""}`;
    const shared = sectionOfChange.get(changeKey);
    if (shared) {
      shared.reviews.push(describeReviewView(boardRepo, review));
      continue;
    }
    const section: ReviewSection = { reviews: [describeReviewView(boardRepo, review)], repoLabel, repoPath, commit: review.commit ?? null };
    sectionOfChange.set(changeKey, section);
    sections.push(section);
    changes.push({ section: sections.length - 1, review });
  }
  const filesOfChanges = await readFewAtOnce(changes, async ({ section, review }): Promise<DiffFile[]> => {
    try {
      const { files } = await readReviewDiff(boardRepo, review);
      return files.map(({ stage: _stage, ...file }) => ({ ...file, section }));
    } catch (error) {
      sections[section]!.error = describeError(error);
      return [];
    }
  });
  const files = filesOfChanges.flat();
  return { diff: { repoLabel: ".", repoPath: boardRepo, commit: null, files }, sections };
}

/** The repo a comment's hunk is in, on a page of every review; the first section's when its hunk is gone. */
export function findRepoOfHunk(every: EveryReviewDiff, hunkId: string): string {
  const file = every.diff.files.find((candidate) => candidate.hunks.some((hunk) => hunk.id === hunkId));
  const section = every.sections[file?.section ?? 0];
  return section?.repoPath ?? every.diff.repoPath;
}

function describeError(error: unknown): string {
  return error instanceof Error && error.message ? error.message : "its diff could not be read";
}

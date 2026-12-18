// A comment being typed, kept for the session: the board's review tab shows one review at a
// time, and a frame reloads when its tab moves, so the page goes while the text must not.

import type { ReviewPageData } from "../../board_types.js";
import type { DiffViewState, LineSelection } from "./review_diff_view.js";

const storageKey = `comment-draft:${location.search}`;

interface CommentDraft {
  selection: LineSelection;
  text: string;
}

export function saveCommentDraft({ selection, composerOpen, composerText }: DiffViewState): void {
  if (!selection || !composerOpen || !composerText.trim()) return sessionStorage.removeItem(storageKey);
  const draft: CommentDraft = { selection, text: composerText };
  sessionStorage.setItem(storageKey, JSON.stringify(draft));
}

/** The comment box as it was left; closed when there was none, or when its lines are gone. */
export function readCommentDraft(data: ReviewPageData): Pick<DiffViewState, "selection" | "composerOpen" | "composerText"> {
  const stored = sessionStorage.getItem(storageKey);
  const draft = stored ? (JSON.parse(stored) as CommentDraft) : null;
  const hunk = data.diff.files
    .filter((file) => file.path === draft?.selection.path)
    .flatMap((file) => file.hunks)
    .find((candidate) => candidate.id === draft?.selection.hunkId);
  if (!draft || !hunk || draft.selection.last >= hunk.lines.length) return { selection: null, composerOpen: false, composerText: "" };
  return { selection: draft.selection, composerOpen: true, composerText: draft.text };
}

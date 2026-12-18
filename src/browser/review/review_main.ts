// The review page: /review?task=<id>[&review=<status>/<file>], or /review[?repo=<submodule>]
// for the local changes of the repo or a submodule, with no task (moon's "review" command and
// its submodule reviews). Header, file list, diff and minimap, as moon's review window lays them out.

import "./review.css";
import type { CommentTarget, DiffFile, ReviewComment, ReviewPageData } from "../../board_types.js";
import { api, type ReviewRef, requestShellAtRepo } from "../api_client.js";
import { OPEN_FILE_EVENT, type OpenFileRequest } from "../files/file_opening.js";
import { createElement, showError, showNote as showNotice } from "../dom_helpers.js";
import { drawReviewMinimap } from "./review_minimap.js";
import { readCommentDraft, saveCommentDraft } from "./comment_draft.js";
import { createCommitPanel, type CommitPanel } from "./commit_panel.js";
import { installDesktopWindow } from "../desktop_window.js";
import { paintReviewWorkspaceColor } from "../project/workspace_paint.js";
import { runWhenPointerIsUp } from "../pointer_hold.js";
import { describeTarget, fillHunkOfId, renderDiffView, setHunkFilledListener, type DiffViewActions, type DiffViewState, type LineSelection } from "./review_diff_view.js";
import { installReviewFind } from "./review_find.js";

// The review wears its window's workspace color, as everything in a moon window does.
api.fetchProject().then((project) => paintReviewWorkspaceColor(project.workspaceColor), () => undefined);

const params = new URLSearchParams(location.search);
const taskId = params.get("task");
const reviewKey = params.get("review");
const reviewRef: ReviewRef = { task: taskId, review: reviewKey, repo: params.get("repo") };

const header = document.getElementById("review-header")!;
const sidebar = document.getElementById("review-sidebar")!;
const diff = document.getElementById("diff")!;
const minimap = document.getElementById("minimap")!;
const minimapLayer = document.getElementById("minimap-layer")!;
const minimapSlider = document.getElementById("minimap-slider")!;

let state: DiffViewState | null = null;
let commitPanel: CommitPanel | null = null;
const reviewFind = installReviewFind({
  diff,
  readShownFiles: () => state?.data.diff.files.filter((file) => !file.binary && !state?.collapsedFiles.has(file.path)) ?? [],
  fillHunk: (hunkId) => fillHunkOfId(diff, hunkId),
});
setHunkFilledListener(() => reviewFind.refreshFindMarks());

const actions: DiffViewActions = {
  selectLines(selection: LineSelection | null, openComposer: boolean) {
    if (!state) return;
    const sameLines = JSON.stringify(selection) === JSON.stringify(state.selection);
    if (!sameLines) state.composerText = "";
    state.selection = selection;
    state.composerOpen = openComposer || (sameLines && state.composerOpen);
    saveCommentDraft(state);
    renderReviewPage();
  },
  setComposerText(text) {
    if (!state) return;
    state.composerText = text;
    saveCommentDraft(state);
  },
  chooseTarget(target) {
    if (!state) return;
    state.target = target;
    renderReviewPage();
  },
  submitComment(send) {
    if (!state?.selection || !state.composerText.trim()) return;
    const { selection, composerText, target } = state;
    api.addComment(reviewRef, { path: selection.path, hunkId: selection.hunkId, firstLine: selection.first, lastLine: selection.last, text: composerText })
      .then(async (comment) => {
        if (state) {
          state.selection = null;
          state.composerOpen = false;
          state.composerText = "";
          saveCommentDraft(state);
        }
        if (send) await api.sendComments(reviewRef, [comment.id], target);
        await reloadReview();
      })
      .catch(async (error: unknown) => {
        showError(error);
        await reloadReview();
      });
  },
  cancelComposer() {
    if (!state) return;
    state.composerOpen = false;
    state.composerText = "";
    saveCommentDraft(state);
    renderReviewPage();
  },
  resolveComment(comment: ReviewComment) {
    api.resolveComment(reviewRef, comment.id, !comment.resolved).then(reloadReview, showError);
  },
  deleteComment(comment: ReviewComment) {
    api.deleteComment(reviewRef, comment.id).then(reloadReview, showError);
  },
  toggleFile(path) {
    if (!state) return;
    if (state.collapsedFiles.has(path)) state.collapsedFiles.delete(path);
    else state.collapsedFiles.add(path);
    renderReviewPage();
  },
  openFile(file) {
    if (state) openReviewFile(file, state.data);
  },
};

/** The file in a tab of its own. A deleted file is not there to open. */
function openReviewFile(file: DiffFile, data: ReviewPageData): void {
  if (file.status === "deleted") return showError(new Error(`${file.path} was deleted`));
  const repo = data.diff.repoLabel.replace(/^\.\/?/, "").replace(/\/$/, "");
  const path = repo ? `${repo}/${file.path}` : file.path;
  // In a frame tab of the board: the board opens the file in a tab beside it.
  if (window.parent !== window) {
    window.parent.document.dispatchEvent(new CustomEvent<OpenFileRequest>(OPEN_FILE_EVENT, { detail: { path } }));
    return;
  }
  // A board page opened on the file's tab: the review is a window of its own.
  window.open(`/?file=${encodeURIComponent(path)}`, "_blank");
}

/** moon: clicking the repo name opens a shell at the repo root - here on the review's task. */
/** moon: the repo name opens a shell at that repo's root, in the board's frames. */
function startShellFromRepoName(): void {
  if (window.parent === window) {
    showNotice("Open this review from the board to get a shell beside it.");
    return;
  }
  requestShellAtRepo(reviewRef.repo ?? ".");
}

async function reloadReview(): Promise<void> {
  try {
    const data = await api.readReview(reviewRef);
    state = state
      ? { ...state, data, target: keepTargetIfRunning(state.target, data) }
      : { data, ...readCommentDraft(data), target: chooseDefaultTarget(data), collapsedFiles: new Set() };
    // The press that focused the window may still be held: rebuilding its button now would eat the click.
    runWhenPointerIsUp(renderReviewPage);
  } catch (error) {
    diff.replaceChildren(createElement("div", { class: "empty-review" }, error instanceof Error ? error.message : String(error)));
  }
}

/** moon's default: the first running agent of the task, else a new Claude run. */
function chooseDefaultTarget(data: ReviewPageData): CommentTarget {
  const running = data.runningAgents[0];
  return running ? { terminalId: running.terminalId } : { agent: "claude" };
}

function keepTargetIfRunning(target: CommentTarget, data: ReviewPageData): CommentTarget {
  if ("terminalId" in target && !data.runningAgents.some((agent) => agent.terminalId === target.terminalId)) return chooseDefaultTarget(data);
  return target;
}

function renderReviewPage(): void {
  if (!state) return;
  const scrollTop = diff.scrollTop;
  renderHeader(state);
  renderSidebar(state.data);
  renderDiffView(diff, state, actions);
  diff.scrollTop = scrollTop;
  reviewFind.refreshFindMarks();
  requestAnimationFrame(() => drawReviewMinimap(diff, minimap, minimapLayer, minimapSlider));
}

function renderHeader(current: DiffViewState): void {
  const { data } = current;
  const repoName = data.diff.repoPath.split("/").pop() ?? data.diff.repoLabel;
  document.title = `${data.review?.subject ?? data.task?.title ?? repoName} · review`;
  const held = data.comments.filter((comment) => !comment.resolved && comment.dispatch.state === "draft");
  const right = createElement("div", { class: "header__right" });
  if (held.length) {
    const batch = createElement("button", { class: "btn btn--batch" }, `send ${held.length} to ${describeTarget(current.target, data)}`);
    batch.addEventListener("click", () =>
      api.sendComments(reviewRef, held.map((comment) => comment.id), current.target).then(reloadReview, showError));
    right.append(batch);
  }
  // moon: the brackets tell it from the panel's own button - this one opens the panel. A
  // review of a commit already made has nothing to commit, but its branch still pushes.
  const [label, hint] = data.diff.commit
    ? ["[push]", "open the commit panel: push this branch, or open its pull request"]
    : ["[commit]", "commit what is staged, and push it"];
  const commitButton = createElement("button", { class: `btn-quiet${commitPanel ? " is-active" : ""}`, title: hint }, label);
  commitButton.addEventListener("click", toggleCommitPanel);
  right.append(commitButton);
  const repo = createElement("span", { class: "header__repo", title: `${data.diff.repoPath}\nclick to open a shell at the repo root` }, repoName);
  repo.addEventListener("click", startShellFromRepoName);
  header.replaceChildren(
    repo,
    data.review?.branch ? createElement("span", { class: "header__sep" }, "·") : "",
    data.review?.branch ? createElement("span", { class: "header__branch" }, data.review.branch) : "",
    createElement("span", { class: "header__sep" }, "·"),
    createElement("span", { class: "header__review", title: data.task?.title ?? "" }, data.review?.subject ?? "local changes"),
    right,
  );
}

function renderSidebar(data: ReviewPageData): void {
  const { files } = data.diff;
  const added = files.reduce((sum, file) => sum + file.additions, 0);
  const removed = files.reduce((sum, file) => sum + file.deletions, 0);
  const rows: Node[] = [
    createElement("div", { class: "section-head" }, createElement("span", {}, "files"),
      createElement("span", {}, createElement("span", { class: "count count--added" }, `+${added}`), createElement("span", { class: "count count--removed" }, `−${removed}`))),
  ];
  let lastDir: string | null = null;
  files.forEach((file, index) => {
    const slash = file.path.lastIndexOf("/");
    const dir = slash >= 0 ? file.path.slice(0, slash) : "";
    if (dir !== lastDir) {
      rows.push(createElement("div", { class: "dir" }, dir || "."));
      lastDir = dir;
    }
    rows.push(renderFileRow(file, index, data));
  });
  const commit = data.diff.commit;
  rows.push(
    createElement("div", { class: "divider" }),
    createElement("div", { class: "section-head" }, createElement("span", {}, "commits")),
    createElement("div", { class: "commit-row is-active" },
      createElement("div", { class: "commit-row__title" }, commit ? commit.slice(0, 7) : "local changes"),
      createElement("div", { class: "commit-row__sub" }, `${files.length} file${files.length === 1 ? "" : "s"}`)),
  );
  sidebar.replaceChildren(...rows);
}

function renderFileRow(file: DiffFile, index: number, data: ReviewPageData): HTMLElement {
  const { comments } = data;
  const moved = file.movedFrom ? `\nmoved from ${file.movedFrom}` : file.movedTo ? `\nmoved to ${file.movedTo}` : "";
  const hunkIds = new Set(file.hunks.map((hunk) => hunk.id));
  const notes = comments.filter((comment) => hunkIds.has(comment.hunkId) && !comment.resolved).length;
  const row = createElement(
    "div",
    { class: "file-row", title: `${data.diff.repoPath}/${file.path}${moved}\n⌘-click to open the file` },
    renderFileDot(file),
    createElement("span", { class: "file-row__name" }, file.path.slice(file.path.lastIndexOf("/") + 1)),
    createElement(
      "span",
      { class: "file-row__counts" },
      file.additions ? createElement("span", { class: "count count--added" }, `+${file.additions}`) : "",
      file.deletions ? createElement("span", { class: "count count--removed" }, `−${file.deletions}`) : "",
      notes ? createElement("span", { class: "file-row__staged" }, `${notes} note${notes === 1 ? "" : "s"}`) : "",
    ),
  );
  row.addEventListener("click", (event) => {
    if (event.metaKey || event.ctrlKey) openReviewFile(file, data);
    else document.getElementById(`file-${index}`)?.scrollIntoView({ block: "start" });
  });
  return row;
}

/** Local changes: the dot is the file's stage, and a click stages or unstages it whole. A commit's
 * files keep the old meaning - added, deleted, changed - and do nothing on click. */
function renderFileDot(file: DiffFile): HTMLElement {
  if (!file.stage) {
    const kindClass = file.status === "added" ? "dot--staged" : file.status === "deleted" ? "dot--unstaged" : "dot--partial";
    return createElement("span", { class: `dot ${kindClass}` });
  }
  const hint = file.stage === "staged" ? "staged - click to unstage" : file.stage === "partial" ? "partly staged - click to stage it all" : "not staged - click to stage";
  const dot = createElement("span", { class: `dot dot--clickable dot--${file.stage}`, title: hint });
  dot.addEventListener("click", (event) => {
    event.stopPropagation();
    toggleFileStage(file);
  });
  return dot;
}

/** moon's rule: staged goes back to unstaged; unstaged or half-staged is staged whole. The dot
 * wears the answer from the click on, until the reloaded diff says what git did. */
function toggleFileStage(file: DiffFile): void {
  const stage = file.stage !== "staged";
  const paths = file.status === "renamed" && file.movedFrom ? [file.path, file.movedFrom] : [file.path];
  file.stage = stage ? "staged" : "unstaged";
  renderReviewPage();
  api.setFileStaging(reviewRef, paths, stage)
    .catch(showError)
    .finally(() => {
      void reloadReview();
      commitPanel?.refreshCommitPanel();
    });
}

/** moon's commit pane, down the right so the review it commits stays on screen. */
function toggleCommitPanel(): void {
  if (commitPanel) {
    commitPanel.disposeCommitPanel();
    commitPanel.element.remove();
    commitPanel = null;
  } else {
    commitPanel = createCommitPanel(reviewRef, {
      followMovedReview(reviewKey) {
        if (!reviewRef.task) return;
        reviewRef.review = reviewKey;
        const url = new URL(location.href);
        url.searchParams.set("review", reviewKey);
        history.replaceState(null, "", url);
      },
      reloadReview: () => void reloadReview(),
      close: toggleCommitPanel,
    });
    document.querySelector(".body")!.append(commitPanel.element);
  }
  document.querySelector(".body")!.classList.toggle("body--committing", !!commitPanel);
  renderReviewPage();
}

// The repo changes outside this page: look again whenever the page comes back into view.
window.addEventListener("focus", () => void reloadReview());
installDesktopWindow();
window.addEventListener("resize", () => requestAnimationFrame(() => drawReviewMinimap(diff, minimap, minimapLayer, minimapSlider)));
void reloadReview();

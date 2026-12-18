// The task pane's file and review rows, as moon draws them on a card.

import type { ReviewView, TaskCardView, TaskFileView } from "../board_types.js";
import { api, describeReviewUrl, describeTaskFileUrl } from "./api_client.js";
import { openReviewFromClick } from "./review_pane.js";
import { createElement, showError } from "./dom_helpers.js";
import { openTaskFileFromClick } from "./files/file_opening.js";
import { openTaskHtmlFromClick } from "./web_pane.js";

/** How many characters of a file's path a row shows before its middle is cut (moon: 34). */
const FILE_PATH_CHARS = 34;

/** moon's elide_path: the end of a path tells files apart, so it keeps two thirds of the room. */
export function elidePathMiddle(path: string, maxChars: number): string {
  const chars = [...path];
  if (chars.length <= maxChars) return path;
  const keepEnd = Math.floor((maxChars * 2) / 3);
  const keepStart = Math.max(0, maxChars - keepEnd - 1);
  return `${chars.slice(0, keepStart).join("")}…${chars.slice(chars.length - keepEnd).join("")}`;
}

function renderDismissMark(hover: string, onPress: () => void): HTMLElement {
  const mark = createElement("button", { class: "row-dismiss", title: hover }, "×");
  mark.addEventListener("click", (event) => {
    event.stopPropagation();
    onPress();
  });
  return mark;
}

function renderFileRow(task: TaskCardView, file: TaskFileView, refreshBoard: () => void): HTMLElement {
  const link = createElement(
    "a",
    { class: "file-link mono", href: describeTaskFileUrl(task.id, file.key), target: "_blank", title: `Open ${file.absolutePath}` },
    elidePathMiddle(file.name, FILE_PATH_CHARS),
  );
  link.addEventListener("click", (event) => {
    openTaskHtmlFromClick(event, task.id, file);
    openTaskFileFromClick(event, file);
  });
  const unlinks = file.source === "linked" || file.source === "attached";
  return createElement(
    "div",
    { class: "pane-row" },
    link,
    createElement("span", { class: "spacer" }),
    createElement("span", { class: "subtle" }, file.source),
    unlinks
      ? renderDismissMark("Take this file off the task", () => api.unlinkTaskFile(task.id, file.key).then(refreshBoard, showError))
      : null,
  );
}

export function renderFileRows(task: TaskCardView, refreshBoard: () => void): HTMLElement | null {
  if (!task.files.length) return null;
  return createElement(
    "div",
    {},
    createElement("div", { class: "pane-section-title" }, "Files"),
    ...task.files.map((file) => renderFileRow(task, file, refreshBoard)),
  );
}

/** `submoduleA: review name`, from the folder name of the review's repo; only the name for the board's own repo. */
export function describeReviewWithSubmodule(review: ReviewView): string {
  const submoduleName = (review.repo ?? "").split("/").filter((part) => part && part !== ".").pop();
  return submoduleName ? `${submoduleName}: ${review.subject}` : review.subject;
}

/** A review opens its pull request when it names one, else lite's review page (its commit once committed). */
function describeReviewLink(task: TaskCardView, review: ReviewView): { href: string; hover: string } {
  const name = describeReviewWithSubmodule(review);
  if (review.prUrl) return { href: review.prUrl, hover: `${name}\nOpen ${review.prUrl}` };
  const opens = review.commit ? "Open this commit's review" : "Open these changes' review";
  return { href: describeReviewUrl(task.id, review.status, review.fileName), hover: `${name}\n${opens}` };
}

/** A link to a review page opens in a frame tab; a pull request's URL still opens in the browser. */
function createReviewLink(attributes: Record<string, string>, text: string, tabTitle: string): HTMLElement {
  const link = createElement("a", attributes, text);
  if (attributes.href?.startsWith("/review")) link.addEventListener("click", (event) => openReviewFromClick(event, attributes.href!, tabTitle));
  return link;
}

/** `PR 412` from a number or a pull request URL. */
export function describePullRequest(pr: string | undefined): string {
  if (!pr) return "";
  return `PR ${/(\d+)\/?$/.exec(pr)?.[1] ?? pr}`;
}

function renderReviewRow(task: TaskCardView, review: ReviewView, refreshBoard: () => void): HTMLElement {
  const { href, hover } = describeReviewLink(task, review);
  return createElement(
    "div",
    { class: "pane-row review-row" },
    createElement("span", { class: `review-status ${review.status}` }, review.status),
    review.pr ? createElement("span", { class: "review-pr" }, describePullRequest(review.pr)) : null,
    createReviewLink({ class: "review-subject", href, target: "_blank", title: hover }, review.subject, `review - ${task.title}`),
    createElement("span", { class: "spacer" }),
    renderDismissMark(`Dismiss this review - deletes reviews/${review.status}/${review.fileName}`, () =>
      api.dismissReview(review.status, review.fileName).then(refreshBoard, showError)),
  );
}

/** "N reviews" opens the task's review page; each review's row follows, with its ×. */
export function renderReviewRows(task: TaskCardView, refreshBoard: () => void): HTMLElement | null {
  if (!task.reviews.length) return null;
  const count = task.reviews.length === 1 ? "1 review" : `${task.reviews.length} reviews`;
  return createElement(
    "div",
    {},
    createElement(
      "div",
      { class: "pane-section-title" },
      createReviewLink({ href: describeReviewUrl(task.id), target: "_blank", title: "Open every review of the task in one page" }, count, `review - ${task.title}`),
    ),
    ...task.reviews.map((review) => renderReviewRow(task, review, refreshBoard)),
  );
}

/**
 * moon's `file…` beside the starts: a box that finds repo files as you type (the palette's
 * finder) and links the one picked to the card.
 */
export function renderFileLinker(task: TaskCardView, refreshBoard: () => void): HTMLElement {
  const button = createElement("button", { class: "button", title: "Link a repo file to this task" }, "file…");
  const input = createElement("input", { class: "file-linker-input hidden", placeholder: "find a repo file" });
  const results = createElement("div", { class: "file-linker-results" });
  let asked = 0;
  const close = () => {
    input.classList.add("hidden");
    input.value = "";
    results.replaceChildren();
  };
  const link = (path: string) => api.linkRepoFile(task.id, path).then(() => {
    close();
    refreshBoard();
  }, showError);
  button.addEventListener("click", () => {
    input.classList.remove("hidden");
    input.focus();
  });
  input.addEventListener("input", () => {
    const ask = ++asked;
    if (!input.value.trim()) return results.replaceChildren();
    api.findFiles(input.value).then(({ files }) => {
      if (ask !== asked) return;
      results.replaceChildren(...files.slice(0, 8).map((path, index) => {
        const row = createElement("button", { class: `file-linker-row mono${index === 0 ? " first" : ""}`, title: path }, elidePathMiddle(path, 60));
        row.addEventListener("click", () => link(path));
        return row;
      }));
    }, showError);
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape") close();
    if (event.key === "Enter") results.querySelector<HTMLElement>(".file-linker-row")?.click();
  });
  return createElement("span", { class: "file-linker" }, button, input, results);
}

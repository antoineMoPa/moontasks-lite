// moon's commit pane, down the right of the review page: the branch line, the message, the
// buttons that each name their whole chain (commit, commit & push, commit & push & open PR),
// the run's terminal (where gpg's pinentry asks for the passphrase), and what is staged.

import "@wterm/dom/css";
import type { CommitPanelData, CommitRunKind, CommitRunView, CommitState } from "../../board_types.js";
import { api, type ReviewRef } from "../api_client.js";
import { createElement, showError } from "../dom_helpers.js";
import { createTerminalTab, type TerminalTab } from "../terminal_tab.js";
import { runWhenPointerIsUp } from "../pointer_hold.js";

const STATE_POLL_MS = 1500;
const RUN_POLL_MS = 300;

/** How far this repo has got: a commit is what there is to push, a push what a PR opens on. */
type Reached = "nothing" | "committed" | "pushed";

const MAP_RUN_KIND_TO_WORDS: Record<CommitRunKind, { running: string; worked: string; failed: string }> = {
  commit: { running: "committing…", worked: "committed", failed: "git would not commit - see below" },
  push: { running: "pushing…", worked: "pushed", failed: "git would not push - see below" },
  pr: { running: "opening the pull request…", worked: "pull request opened in the browser", failed: "gh would not open a pull request - see below" },
};

export interface CommitPanelHooks {
  /** The run moved the page's review file (to committed/ or pushed/): the page follows it. */
  followMovedReview(reviewKey: string): void;
  /** The repo moved on: the diff beside the panel is out of date. */
  reloadReview(): void;
  close(): void;
}

export interface CommitPanel {
  element: HTMLElement;
  disposeCommitPanel(): void;
  /** Something outside the panel changed the index: show what is staged now. */
  refreshCommitPanel(): void;
}

/** Joins several reviews' messages: every subject first, one per line, then every paragraph. */
export function joinReviewMessagesSubjectsFirst(messages: Array<{ subject: string; paragraph: string }>): string {
  const subjects = messages.map((message) => message.subject.trim()).filter(Boolean);
  const paragraphs = messages.map((message) => message.paragraph.trim()).filter(Boolean);
  return paragraphs.length ? `${subjects.join("\n")}\n\n${paragraphs.join("\n\n")}` : subjects.join("\n");
}

export function createCommitPanel(ref: ReviewRef, hooks: CommitPanelHooks): CommitPanel {
  const storageKey = `moontasks-commit-message:${ref.repo ?? "."}:${ref.task ?? ""}`;
  const branchLine = createElement("div", { class: "commit-panel__branch" });
  const closeButton = createElement("button", { class: "btn-quiet", title: "close the commit panel" }, "×");
  const head = createElement("div", { class: "commit-panel__head" }, branchLine, closeButton);
  const errorLine = createElement("div", { class: "commit-panel__error" });
  const message = createElement("textarea", { class: "commit-panel__message", placeholder: "what this commit does", spellcheck: "false" });
  const buttons = createElement("div", { class: "commit-panel__buttons" });
  const note = createElement("div", { class: "commit-panel__note" });
  const terminalBox = createElement("div", { class: "commit-panel__terminal hidden" });
  const staged = createElement("div", { class: "commit-panel__staged" });
  const element = createElement("aside", { class: "commit-panel" }, head, errorLine, message, buttons, note, terminalBox, staged);

  let data: CommitPanelData | null = null;
  let run: CommitRunView | null = null;
  let reached: Reached = "nothing";
  let terminal: TerminalTab | null = null;
  /** The requested message last put in the box: each goes in once, never back into a box someone emptied. */
  let requestedPutIn: string | null = sessionStorage.getItem(`${storageKey}:put-in`);
  let startingRun = false;
  let disposed = false;

  message.value = sessionStorage.getItem(storageKey) ?? "";
  message.addEventListener("input", () => {
    sessionStorage.setItem(storageKey, message.value);
    renderButtons();
  });
  closeButton.addEventListener("click", hooks.close);

  const isRunning = () => startingRun || (run !== null && run.exitCode === null);

  async function refreshCommitPanel(): Promise<void> {
    try {
      const next = await api.readCommitPanel(ref);
      if (disposed) return;
      // A push that worked sent everything; commits made after it give the push back its job.
      if (reached === "pushed" && next.state.ahead > 0) reached = "committed";
      data = next;
      errorLine.textContent = "";
      fillInRequestedMessage(next.requestedMessage);
      if (!run && next.run && next.run.exitCode === null) followRun(next.run);
      // A poll landing mid-click would swap the pressed button out and eat the click.
      runWhenPointerIsUp(renderCommitPanel);
    } catch (error) {
      errorLine.textContent = error instanceof Error ? error.message : String(error);
    }
  }

  function fillInRequestedMessage(requested: string | null): void {
    if (!requested || requested === requestedPutIn || message.value.trim()) return;
    message.value = requested;
    requestedPutIn = requested;
    sessionStorage.setItem(storageKey, requested);
    sessionStorage.setItem(`${storageKey}:put-in`, requested);
  }

  function renderCommitPanel(): void {
    renderBranchLine();
    renderButtons();
    renderStagedFiles();
  }

  function renderBranchLine(): void {
    if (!data) return void branchLine.replaceChildren("reading the repo…");
    const { state, repoPath } = data;
    const parts: Node[] = [
      createElement("b", { title: repoPath }, repoPath.split("/").pop() ?? repoPath),
      createElement("span", { class: "header__sep" }, "·"),
      createElement("span", { class: "commit-panel__branch-name" }, state.branchName ?? "detached HEAD"),
    ];
    if (state.upstreamRef) {
      parts.push(createElement("span", { class: "commit-panel__muted" }, `→ ${state.upstreamRef}`));
      if (state.ahead) parts.push(createElement("span", { class: "commit-panel__ahead", title: "commits to push" }, `↑${state.ahead}`));
      if (state.behind) parts.push(createElement("span", { class: "commit-panel__behind", title: "commits to pull" }, `↓${state.behind}`));
    } else if (state.branchName) parts.push(createElement("span", { class: "commit-panel__muted" }, "not pushed yet"));
    branchLine.replaceChildren(...parts);
  }

  function renderButtons(): void {
    const state = data?.state ?? null;
    const running = isRunning();
    message.disabled = running;
    const text = message.value;
    const canCommit = !running && !!text.trim() && !!state?.stagedFiles.length;
    const ahead = state?.ahead ?? 0;
    const pushedItAll = reached === "pushed";
    const hasCommitsToPush = !pushedItAll && (ahead > 0 || reached === "committed");
    const commitMessage = canCommit ? text : null;
    const row: HTMLElement[] = [];

    const pending = data?.pendingReviews ?? [];
    if (pending.length > 1) {
      row.push(createButton(`concat reviews (${pending.length})`, !running,
        "put every waiting review's subject in the box, then every description, oldest first", () => {
          message.value = joinReviewMessagesSubjectsFirst(pending);
          sessionStorage.setItem(storageKey, message.value);
          renderButtons();
        }));
    }

    const unstaged = state?.unstagedCount ?? 0;
    row.push(createButton(`stage all (${unstaged})`, !running && unstaged > 0,
      unstaged ? "git add -A: the whole working tree goes in the commit" : "everything is staged already",
      () => api.stageEveryChange(ref).then(() => {
        hooks.reloadReview();
        return refreshCommitPanel();
      }, showError)));

    row.push(createButton("commit", canCommit, canCommit || running ? "git commit with this message" : "a commit takes a staged change and a message",
      () => startRun("commit", commitMessage, false)));

    const canPush = !running && (canCommit || hasCommitsToPush);
    row.push(createButton(canCommit ? "commit & push" : "push", canPush,
      canPush || running ? "commit what is staged with this message, then git push" : "nothing to commit or push",
      () => startRun("push", commitMessage, false)));

    const ghInstalled = !!state?.ghInstalled;
    const onDefaultBranch = !!state?.onDefaultBranch;
    const canOpenPr = !running && ghInstalled && !onDefaultBranch && (canCommit || hasCommitsToPush || pushedItAll);
    const prLabel = canCommit ? "commit & push & open PR" : hasCommitsToPush ? "push & open PR" : "open PR";
    const prHint = canOpenPr || running ? "commit, push, then gh pr create -w - fills the form in the browser"
      : !ghInstalled ? "needs gh installed"
      : onDefaultBranch ? "this is the default branch - a pull request needs another one"
      : "nothing to commit or push";
    row.push(createButton(prLabel, canOpenPr, prHint, () => startRun("pr", commitMessage, hasCommitsToPush)));
    buttons.replaceChildren(...row);

    const words = run ? MAP_RUN_KIND_TO_WORDS[run.kind] : null;
    note.className = "commit-panel__note";
    if (!run || !words) note.textContent = startingRun ? "starting…" : "";
    else if (run.exitCode === null) note.textContent = words.running;
    else if (run.exitCode === 0) {
      note.textContent = `✓ ${words.worked}`;
      note.classList.add("is-ok");
    } else {
      note.textContent = words.failed;
      note.classList.add("is-warn");
    }
  }

  function renderStagedFiles(): void {
    if (!data) return void staged.replaceChildren();
    const { state } = data;
    const rows: Node[] = [createElement("div", { class: "section-head" }, createElement("span", {}, "staged"), createElement("span", {}, String(state.stagedFiles.length)))];
    if (!state.stagedFiles.length) rows.push(createElement("div", { class: "commit-panel__muted" }, "nothing staged - stage all to commit the whole tree"));
    for (const file of state.stagedFiles) {
      rows.push(createElement("div", { class: "commit-panel__file", title: `${data.repoPath}/${file.path}` },
        createElement("span", { class: `dot ${describeKindDot(file.kind)}` }),
        createElement("span", { class: "commit-panel__file-path" }, file.path)));
    }
    if (state.unstagedCount) rows.push(createElement("div", { class: "commit-panel__muted" }, `${state.unstagedCount} not staged`));
    staged.replaceChildren(...rows);
  }

  function startRun(kind: CommitRunKind, commitMessage: string | null, pushesFirst: boolean): void {
    if (isRunning()) return;
    startingRun = true;
    renderButtons();
    api.startCommitRun(ref, kind, commitMessage, pushesFirst)
      .then((started) => followRun(started))
      .catch((error: unknown) => {
        showError(error);
        errorLine.textContent = error instanceof Error ? error.message : String(error);
      })
      .finally(() => {
        startingRun = false;
        renderButtons();
      });
  }

  /** Shows the run's terminal (it takes the keyboard, for pinentry) and asks how it went until it says. */
  function followRun(started: CommitRunView): void {
    run = started;
    terminal?.disposeTerminal();
    terminal = createTerminalTab(started.terminalId, () => {});
    terminalBox.replaceChildren(terminal.element);
    terminalBox.classList.remove("hidden");
    renderButtons();
    const poll = () => {
      if (disposed || run?.id !== started.id) return;
      api.readCommitRun(started.id).then((view) => {
        if (disposed || run?.id !== started.id) return;
        if (view.exitCode === null) return void setTimeout(poll, RUN_POLL_MS);
        endRun(view);
      }, () => endRun({ ...started, exitCode: -1 }));
    };
    setTimeout(poll, RUN_POLL_MS);
  }

  function endRun(view: CommitRunView): void {
    run = view;
    if (view.exitCode === 0) {
      if (view.commits) {
        message.value = "";
        sessionStorage.setItem(storageKey, "");
      }
      reached = view.kind === "commit" ? "committed" : "pushed";
      if (view.reviewKey) hooks.followMovedReview(view.reviewKey);
    }
    // Either way the repo moved on: a refused commit may still have run a hook that changed the tree.
    hooks.reloadReview();
    void refreshCommitPanel();
  }

  const statePoll = setInterval(() => {
    if (!document.hidden && !isRunning()) void refreshCommitPanel();
  }, STATE_POLL_MS);
  void refreshCommitPanel().then(() => {
    if (!message.disabled) message.focus();
  });
  renderCommitPanel();

  return {
    element,
    disposeCommitPanel() {
      disposed = true;
      clearInterval(statePoll);
      terminal?.disposeTerminal();
    },
    refreshCommitPanel: () => void refreshCommitPanel(),
  };
}

function createButton(label: string, enabled: boolean, hint: string, onClick: () => void): HTMLButtonElement {
  const button = createElement("button", { class: "btn", title: hint }, label);
  button.disabled = !enabled;
  button.addEventListener("click", onClick);
  return button;
}

function describeKindDot(kind: CommitState["stagedFiles"][number]["kind"]): string {
  return kind === "added" ? "dot--staged" : kind === "deleted" ? "dot--unstaged" : "dot--partial";
}

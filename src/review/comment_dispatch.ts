// Hand review comments to an agent, as moon does: pasted into a running agent's terminal and
// entered, or given to a new run of an agent as its first prompt.

import type { CommentTarget, ReviewComment } from "../board_types.js";
import type { AgentRuns } from "../agents/agent_runs.js";
import { UserError } from "../store/board_file.js";
import { nowUnix } from "../store/task_metadata.js";
import { updateReviewComment, type CommentHome } from "./review_comments.js";

/** moon's text for one comment (crates/moon_core/src/comments/to_running_agent.rs). */
export function describeCommentMessage(repoPath: string, comment: ReviewComment): string {
  return `Review comment on ${repoPath}\n${comment.patchExcerpt}\n\n${comment.text}`;
}

/** moon's first prompt for a new run (crates/moon_core/src/agent.rs build_agent_prompt). Comments
 * on several repos, from a page of every review of a task, each name their own. */
export function describeFreshAgentPrompt(findRepoOfComment: (comment: ReviewComment) => string, comments: ReviewComment[]): string {
  const [only] = comments;
  if (comments.length === 1 && only) {
    return `Moon Review note\n=================\nPlease fix this code issue.\n\nRepository: ${findRepoOfComment(only)}\nFile: ${only.path}\nHunk: ${only.header}\n\nSelected code:\n${only.selection}\n\nIssue:\n${only.text}\n`;
  }
  const repos = new Set(comments.map(findRepoOfComment));
  const repoLine = (comment: ReviewComment) => (repos.size > 1 ? `Repository: ${findRepoOfComment(comment)}\n` : "");
  const items = comments
    .map((comment, index) => `${index + 1}. ${repoLine(comment)}File: ${comment.path}\nHunk: ${comment.header}\nSelected code:\n${comment.selection}\n\nIssue:\n${comment.text}\n\n`)
    .join("");
  const header = repos.size > 1 ? "" : `Repository: ${[...repos][0]}\n\n`;
  return `Moon Review batch\n=================\nPlease address all of the following code review comments in one pass.\n\n${header}Comments:\n\n${items}`;
}

export function sendCommentsToAgent(
  boardRepo: string,
  findRepoOfComment: (comment: ReviewComment) => string,
  home: CommentHome,
  comments: ReviewComment[],
  target: CommentTarget,
  runs: AgentRuns,
): { terminalId: string } {
  if (!comments.length) throw new UserError("no comments to send");
  // Held comments go in one paste, blocks joined by a blank line, as moon does.
  const pasted = comments.map((comment) => describeCommentMessage(findRepoOfComment(comment), comment)).join("\n\n");
  let terminalId: string;
  let to: string;
  try {
    const taskId = "taskId" in home ? home.taskId : null;
    if ("terminalId" in target) {
      runs.pasteIntoTerminal(target.terminalId, pasted);
      terminalId = target.terminalId;
      to = taskId ? runs.describeTerminalName(taskId, target.terminalId) : target.terminalId;
    } else {
      // A review with no task starts the agent in its repo, on no task, as moon's comment agents.
      const prompt = describeFreshAgentPrompt(findRepoOfComment, comments);
      terminalId = taskId
        ? runs.startRunOnTask(taskId, target.agent, prompt).terminalId
        : runs.startRepoAgent(target.agent, prompt, findRepoOfComment(comments[0]!)).terminalId;
      to = `new ${target.agent}`;
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    for (const comment of comments) updateReviewComment(boardRepo, home, comment.id, { dispatch: { state: "failed", reason } });
    throw error;
  }
  for (const comment of comments) {
    updateReviewComment(boardRepo, home, comment.id, { dispatch: { state: "sent", to, atUnix: nowUnix() } });
  }
  return { terminalId };
}

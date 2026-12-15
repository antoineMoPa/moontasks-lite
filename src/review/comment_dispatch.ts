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

/** moon's first prompt for a new run (crates/moon_core/src/agent.rs build_agent_prompt). */
export function describeFreshAgentPrompt(repoPath: string, comments: ReviewComment[]): string {
  const [only] = comments;
  if (comments.length === 1 && only) {
    return `Moon Review note\n=================\nPlease fix this code issue.\n\nRepository: ${repoPath}\nFile: ${only.path}\nHunk: ${only.header}\n\nSelected code:\n${only.selection}\n\nIssue:\n${only.text}\n`;
  }
  const items = comments
    .map((comment, index) => `${index + 1}. File: ${comment.path}\nHunk: ${comment.header}\nSelected code:\n${comment.selection}\n\nIssue:\n${comment.text}\n\n`)
    .join("");
  return `Moon Review batch\n=================\nPlease address all of the following code review comments in one pass.\n\nRepository: ${repoPath}\n\nComments:\n\n${items}`;
}

export function sendCommentsToAgent(
  boardRepo: string,
  reviewRepo: string,
  home: CommentHome,
  comments: ReviewComment[],
  target: CommentTarget,
  runs: AgentRuns,
): { terminalId: string } {
  if (!comments.length) throw new UserError("no comments to send");
  // Held comments go in one paste, blocks joined by a blank line, as moon does.
  const pasted = comments.map((comment) => describeCommentMessage(reviewRepo, comment)).join("\n\n");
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
      const prompt = describeFreshAgentPrompt(reviewRepo, comments);
      terminalId = taskId
        ? runs.startRunOnTask(taskId, target.agent, prompt).terminalId
        : runs.startRepoAgent(target.agent, prompt, reviewRepo).terminalId;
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

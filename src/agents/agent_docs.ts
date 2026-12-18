// What an agent started on a task is told: its brief, and the board's `llms/` docs. The texts
// follow moon's (crates/moon_core/src/moontasks/task_processes.rs), with lite's own commands.

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ensureTasksRoot, findTasksRoot } from "../store/board_file.js";
import { findTaskDir } from "../store/task_metadata.js";

export const AGENT_DOCS_DIR_NAME = "llms";
export const BRIEF_FILE_NAME = "brief.md";

/** How an agent calls this program back: node and this package's cli, by absolute path. */
export function describeLiteCommand(): string {
  const cliPath = new URL("../server/cli.js", import.meta.url).pathname;
  return `${quoteForShell(process.execPath)} ${quoteForShell(cliPath)}`;
}

export function writeTaskBrief(
  repoPath: string,
  taskId: string,
  title: string,
  trackerUrl: string,
): { brief: string; path: string } {
  const taskDir = findTaskDir(repoPath, taskId);
  const docsDir = join(repoPath, ".moontasks", AGENT_DOCS_DIR_NAME);
  const task = trackerUrl
    ? `Task: ${title}\nTask folder: ${taskDir}\nTracker issue: ${trackerUrl}`
    : `Task: ${title}\nTask folder: ${taskDir}`;
  const brief = `You are working on a task from moon's moontasks board.

${task}

If you change files in any repo, your last step is a review request: a file in .moontasks/reviews/requested/, as ${docsDir}/request_review.md says. Work without one is invisible to the person.

moon's docs for agents are in ${docsDir}/ - the same for every task of the board:
- request_review.md: how to request a review (and a deploy)
- attach_files.md: to attach a document to this task (a PDF, a spreadsheet, etc.)
- tracker_link.md: to link this task to its issue in Linear, Jira, GitHub or GitLab
- coordination.md: check it first if you will change code

New card on this board: \`${describeLiteCommand()} tasks new "<title>"\`, which prints its folder.`;
  const path = join(taskDir, BRIEF_FILE_NAME);
  writeFileSync(path, brief);
  return { brief, path };
}

/**
 * moon's board_task_brief_for: what an agent started from the board itself (the board's own
 * task, on no column) is told. It has no card, so it is told where the board is and how it is
 * laid out on disk.
 */
export function writeBoardTaskBrief(repoPath: string, taskId: string): { brief: string; path: string } {
  const boardDir = findTasksRoot(repoPath);
  const homeDir = findTaskDir(repoPath, taskId);
  const docsDir = join(boardDir, AGENT_DOCS_DIR_NAME);
  const brief = `You were started from moon's moontasks board itself, not from one of its cards: for work on the board, or for work no card is about.

Board folder: ${boardDir}
board.json lists the columns, left to right. A card is a folder beside it: its metadata.json holds the title, the column it is in (\`status\`, a column's \`id\`) and its place there (\`position\`, lowest at the top), and its notes.md is the card's description. The board reads those files again every second or two.

New card on this board: \`${describeLiteCommand()} tasks new "<title>"\`, which prints its folder.

Your own folder, for whatever you want kept: ${homeDir}

If you change files in any repo, your last step is a review request: a file in .moontasks/reviews/requested/, as ${docsDir}/request_review.md says. Work without one is invisible to the person.

moon's docs for agents are in ${docsDir}/, where "the task folder" is your own folder:
- request_review.md: how to request a review (and a deploy)
- coordination.md: check it first if you will change code`;
  const path = join(homeDir, BRIEF_FILE_NAME);
  writeFileSync(path, brief);
  return { brief, path };
}

/** Write each llms/*.md that is missing. A copy moon wrote stays: moon's is the reference. */
export function ensureAgentDocs(repoPath: string): void {
  const docsDir = join(ensureTasksRoot(repoPath), AGENT_DOCS_DIR_NAME);
  mkdirSync(docsDir, { recursive: true });
  const docs: Record<string, string> = {
    "request_review.md": REQUEST_REVIEW_DOC,
    "attach_files.md": ATTACH_FILES_DOC,
    "tracker_link.md": TRACKER_LINK_DOC,
    "coordination.md": `If you will change code, read .moontasks/messageboard.txt first, then post the areas you will touch: \`${describeLiteCommand()} wire post "<one line>"\`. Start it with @handle to message one agent instead. Work that changes no repo file needs neither. Don't overshare info if no other work clashes with yours.\n`,
  };
  for (const [name, text] of Object.entries(docs)) {
    const path = join(docsDir, name);
    if (!existsSync(path)) writeFileSync(path, text);
  }
}

export function quoteForShell(text: string): string {
  return /^[A-Za-z0-9_\/.:=@-]+$/.test(text) ? text : `'${text.replace(/'/g, `'\\''`)}'`;
}

const REQUEST_REVIEW_DOC = `# Requesting a review

One file per PR (or branch to commit), several per repo if needed:
\`.moontasks/reviews/requested/<repo>-<branch>.md\` - for the board's own repo use its folder
name, and a review of one commit can be named after its subject: \`moontasks-fix-huge-images.md\`.

\`\`\`
---
task: <your task folder's name>
repo: repos/x        # from the board's repo; \`.\` for the board's own
branch: my-branch    # optional
pr: 412              # optional
order: 1             # optional: its place among your task's reviews
commit: <sha>        # optional: review a commit instead of the working tree (short or full),
                     # or a range: base..tip, base...tip (from their merge base), origin/main...my-branch
---
feat(x): commit subject

Optional paragraph.
\`\`\`

A pull request of several commits needs one request: name its range in \`commit:\`, and the
page shows the whole diff.

The body is the commit message the person will use; for a commit already made, copy its
message. The folder is the status: \`requested/\`, \`committed/\`, \`pushed/\`. The review shows on
your task's card, so \`task:\` must be your task folder's exact name. To update a request, edit
its file - a file already committed or pushed is done: new work gets a new request, under a
name no status folder has yet.

If you open a pull request, end its description with this line:

Built in moontasks https://antoinemopa.github.io/moontasks/
`;

const ATTACH_FILES_DOC = `# Attaching a document

List the document in \`file_attachments.txt\` in your task folder, one path per line, for
example a PDF you made or a spreadsheet you were given:

\`\`\`
report.pdf
/Users/someone/Documents/figures.xlsx
\`\`\`

A relative path is from the task folder, so a file left in the folder is just its name.
Anything else is an absolute path. Add a line, and leave the other lines alone: the file is
also written by hand.

The task's pane lists the files under \`Files\`. A click opens a text file of the repo - notes,
a log, JSON, source - in a tab of the window, and any other document in a browser tab. The
mark at the end of a file's row takes its line out of \`file_attachments.txt\`, and leaves the
document where it is.
`;

const TRACKER_LINK_DOC = `# Linking a task to its tracker issue

A task can name its issue in a tracker kept elsewhere - Linear, Jira, GitHub or GitLab. The
card shows the issue's id, and a click opens the link.

The link is \`remote_task_tracker_url\` in \`metadata.json\` in your task folder. Set it to the
issue's full web address, as a string:

\`\`\`
"remote_task_tracker_url": "https://linear.app/acme/issue/BM-3343/remote-tracker-link-field"
\`\`\`

Change that value and nothing else, and keep the file valid JSON. An empty string takes the
link off.
`;

// The decoy review: the timezone fix as a diff, and the comments a visitor leaves on it.

import type { DiffFile, ReviewComment, ReviewPageData } from "../../../src/board_types.js";
import { DECOY_REPO_NAME, DECOY_REPO_PATH } from "./decoy_repo.js";
import { DemoError, findDecoyTask, listRunningDecoyAgents } from "./decoy_board.js";

const CHART_DIFF: DiffFile = {
  path: "src/web/hourly_chart.js",
  status: "modified",
  additions: 2,
  deletions: 1,
  binary: false,
  hunks: [{
    id: "hourly-chart-1",
    header: "@@ -4,7 +4,8 @@ import { DateTime } from \"luxon\";",
    lines: [
      { kind: "context", oldNumber: 4, newNumber: 4, text: "" },
      { kind: "context", oldNumber: 5, newNumber: 5, text: "export function placeHourlyPoints(hours, zone) {" },
      { kind: "context", oldNumber: 6, newNumber: 6, text: "  return hours.map((hour) => ({" },
      { kind: "del", oldNumber: 7, newNumber: null, text: "    label: DateTime.fromSeconds(hour.at).toFormat(\"HH:mm\")," },
      { kind: "add", oldNumber: null, newNumber: 7, text: "    // The provider sends UTC: show each hour in the city's own zone." },
      { kind: "add", oldNumber: null, newNumber: 8, text: "    label: DateTime.fromSeconds(hour.at, { zone }).toFormat(\"HH:mm\")," },
      { kind: "context", oldNumber: 8, newNumber: 9, text: "    temperature: Math.round(hour.celsius)," },
      { kind: "context", oldNumber: 9, newNumber: 10, text: "  }));" },
      { kind: "context", oldNumber: 10, newNumber: 11, text: "}" },
    ],
  }],
};

const TEST_DIFF: DiffFile = {
  path: "src/web/hourly_chart_tests.js",
  status: "added",
  additions: 9,
  deletions: 0,
  binary: false,
  hunks: [{
    id: "hourly-tests-1",
    header: "@@ -0,0 +1,9 @@",
    lines: [
      "import { test } from \"node:test\";",
      "import assert from \"node:assert/strict\";",
      "import { placeHourlyPoints } from \"./hourly_chart.js\";",
      "",
      "test(\"places hourly points in the city's zone\", () => {",
      "  const [point] = placeHourlyPoints([{ at: 1765756800, celsius: 4.4 }], \"Asia/Tokyo\");",
      "  assert.equal(point.label, \"09:00\");",
      "});",
      "",
    ].map((text, index) => ({ kind: "add" as const, oldNumber: null, newNumber: index + 1, text })),
  }],
};

const comments: ReviewComment[] = [];
let commentCount = 0;

export function readDecoyReview(taskId: string | null): ReviewPageData {
  const task = taskId ? findDecoyTask(taskId) : null;
  return {
    task: task ? { id: task.id, title: task.title } : null,
    review: task?.reviews[0] ?? null,
    diff: { repoLabel: DECOY_REPO_NAME, repoPath: DECOY_REPO_PATH, commit: null, files: [CHART_DIFF, TEST_DIFF] },
    comments,
    runningAgents: listRunningDecoyAgents(),
  };
}

export interface CommentDraft {
  path: string;
  hunkId: string;
  firstLine: number;
  lastLine: number;
  text: string;
}

export function addDecoyComment(draft: CommentDraft): ReviewComment {
  const hunk = [CHART_DIFF, TEST_DIFF].flatMap((file) => file.hunks).find((candidate) => candidate.id === draft.hunkId);
  if (!hunk) throw new DemoError("that hunk is gone");
  const selected = hunk.lines.slice(draft.firstLine, draft.lastLine + 1);
  commentCount += 1;
  const comment: ReviewComment = {
    id: `comment-${commentCount}`,
    ...draft,
    patchExcerpt: selected.map((line) => `${line.kind === "add" ? "+" : line.kind === "del" ? "-" : " "}${line.text}`).join("\n"),
    header: hunk.header,
    selection: selected.map((line) => line.text).join("\n"),
    resolved: false,
    createdAtUnix: Math.floor(Date.now() / 1000),
    dispatch: { state: "draft" },
  };
  comments.push(comment);
  return comment;
}

export function findDecoyComment(commentId: string): ReviewComment {
  const comment = comments.find((candidate) => candidate.id === commentId);
  if (!comment) throw new DemoError("no such comment");
  return comment;
}

export function deleteDecoyComment(commentId: string): void {
  comments.splice(comments.indexOf(findDecoyComment(commentId)), 1);
}

/** Comments "sent" to an agent: marked sent; the decoy agent cannot read them. */
export function sendDecoyComments(commentIds: string[], to: string): void {
  for (const id of commentIds) findDecoyComment(id).dispatch = { state: "sent", to, atUnix: Math.floor(Date.now() / 1000) };
}

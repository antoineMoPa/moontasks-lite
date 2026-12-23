// Types shared by the server and the browser. The on-disk shapes follow moon's own
// (crates/moon_core/src/moontasks/store/folder.rs), so both apps read each other's files.

export type ColumnEnd = "top" | "bottom";

/** The order a column keeps by itself, as moon writes it in board.json. */
export type ColumnSort = "alphabetical" | "numerical" | "newest_first" | "oldest_first";

export interface BoardColumn {
  id: string;
  label: string;
  arrivals?: ColumnEnd;
  sort?: ColumnSort;
  [unknownField: string]: unknown;
}

/** A swimlane: a row across the columns. A card names its lane in its metadata's `lane`. */
export interface BoardLane {
  id: string;
  label: string;
  [unknownField: string]: unknown;
}

export interface BoardConfig {
  columns: BoardColumn[];
  /** Swimlanes, top to bottom. Absent: the one default lane (src/lanes.ts). */
  lanes?: BoardLane[];
  [unknownField: string]: unknown;
}

export type AgentKind = "none" | "claude" | "codex" | "opencode" | "pi" | "minerve";
export type ResourceKind = "shell" | "agent" | "file" | "visualization";

/** One entry of `resources` in a task's metadata.json. */
export interface TaskResource {
  id: string;
  kind: ResourceKind;
  agent?: AgentKind;
  file_path?: string;
  terminal_id?: string | null;
  terminal_owner?: number;
  agent_session_id?: string | null;
  name?: string;
  started_at_unix: number;
  /** When it was last resumed, if ever: a hook keeps its most recently used runs. */
  last_resumed_at_unix?: number;
  /** The column heading or schedule name of the hook that started it, as moon writes it. */
  started_by_hook?: string;
  [unknownField: string]: unknown;
}

/** A task's metadata.json. Unknown fields are kept on every write. */
export interface TaskMetadata {
  title: string;
  status?: string;
  created_at_unix: number;
  entered_column_at_unix?: number;
  position?: number;
  tags?: string[];
  /** The id of the swimlane the card sits in; absent: the board's default lane. */
  lane?: string;
  remote_task_tracker_url?: string;
  resources?: TaskResource[];
  appears_on?: string;
  /** Runs hooks started on the card since a person last moved it (moon's loop guard). */
  hook_runs_in_a_row?: number;
  [unknownField: string]: unknown;
}

export type ReviewStatus = string;

export interface ReviewView {
  fileName: string;
  status: ReviewStatus;
  subject: string;
  repo?: string;
  branch?: string;
  pr?: string;
  /** The pull request's web page: `pr` when it is a URL, else its number on the repo's origin. */
  prUrl?: string;
  commit?: string;
}

/** Where a run's shell is: in this server, in another moon on the machine, or gone. */
export type RunState = "running_here" | "running_elsewhere" | "ended";

export interface RunView {
  id: string;
  kind: ResourceKind;
  agent: AgentKind;
  name: string;
  state: RunState;
  terminalId: string | null;
  startedAtUnix: number;
  canResume: boolean;
  /** Seconds since a running agent last printed; amber once it reaches AGENT_QUIET_SECS. */
  quietForSecs: number | null;
  /** The hook that started it: a column's heading or a schedule's name. */
  startedByHook: string | null;
}

/** moon's amber dot: an agent this long without output waits on the person. */
export const AGENT_QUIET_SECS = 10;

/** A file on a card. `key` names it to the server; the server resolves it to a path. */
export interface TaskFileView {
  key: string;
  name: string;
  source: "linked" | "attached" | "folder";
  /** Where it is on disk: the row's hover. */
  absolutePath: string;
}

export interface TaskCardView {
  id: string;
  title: string;
  column: string;
  /** The swimlane it sits in, always one of the board's. */
  lane: string;
  position: number;
  tags: string[];
  notesPreview: string;
  enteredColumnAtUnix: number | null;
  runs: RunView[];
  files: TaskFileView[];
  reviews: ReviewView[];
  trackerUrl: string;
  /** Hooks have started HOOK_RUNS_IN_A_ROW_CAP runs in a row on it, and stopped. */
  hooksStopped: boolean;
}

/** The board's own task (moon's `board-task`): on no column, listed above the columns. */
export interface BoardTaskView {
  id: string;
  title: string;
  runs: RunView[];
}

export interface BoardView {
  repoName: string;
  repoPath: string;
  /** The repo's home page on its host (its origin remote), null without one. */
  repoWebUrl: string | null;
  columns: BoardColumn[];
  /** The board's swimlanes, top to bottom: at least the default lane. */
  lanes: BoardLane[];
  tasks: TaskCardView[];
  boardTask: BoardTaskView | null;
  hooks: BoardHooks;
}

// ---- Hooks: moon's column hooks and schedules (crates/moon_core/src/moontasks/hooks.rs) ----

/** How many runs hooks start on one card before they stop for it, until a person moves it. */
export const HOOK_RUNS_IN_A_ROW_CAP = 5;

/** The words a hook's `start:` may say, as moon's HOOK_STARTS. `shell` types the prompt as commands. */
export const HOOK_STARTS = ["claude", "codex", "opencode", "pi", "minerve", "shell"] as const;
export type HookStart = (typeof HOOK_STARTS)[number];

export interface ColumnHook {
  column: string;
  start: HookStart;
  /** A harness of the person's, named instead of one of moon's agents. Lite cannot start one. */
  harness: string | null;
  prompt: string;
}

export const SCHEDULE_EVERY = ["minute", "hour", "day", "weekdays"] as const;
export type ScheduleEvery = (typeof SCHEDULE_EVERY)[number];

export interface TimeOfDay {
  hour: number;
  minute: number;
}

export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/** Both ends are in; a `to` before its `from` goes over midnight. */
export interface HoursLimit {
  from: TimeOfDay;
  to: TimeOfDay;
}

export interface Schedule {
  /** Its file's name: lower case words joined by dashes. */
  name: string;
  every: ScheduleEvery;
  at: TimeOfDay;
  /** The hours an hourly or every-minute schedule keeps to; null for the whole day. */
  hours: HoursLimit | null;
  /** The days it runs on, in the week's order; null for every day (or what `weekdays` says). */
  days: Weekday[] | null;
  start: HookStart;
  harness: string | null;
  prompt: string;
}

/** A hook's shell, which no card records, kept with what it printed. */
export interface KeptHookRun {
  id: string;
  task_id: string;
  task_title: string;
  name: string;
  hook_label: string;
  started_at_unix: number;
}

export interface BoardHooks {
  columns: ColumnHook[];
  /** In the order of their names. */
  schedules: Schedule[];
  /** A line per hook file that could not be read: a hook that does not fire. */
  unreadable: string[];
  keptRuns: KeptHookRun[];
}

export type SaveHookRequest =
  | { kind: "column"; hook: ColumnHook }
  | { kind: "schedule"; schedule: Schedule; renamedFrom: string | null };

export type RemoveHookRequest = { kind: "column"; column: string } | { kind: "schedule"; name: string };

/** `[run now]`: a column's hook on `task` (else its top card), or a schedule on the board. */
export type RunHookNowRequest =
  | { kind: "column"; hook: ColumnHook; task: string | null }
  | { kind: "schedule"; schedule: Schedule };

export interface HookRunStarted {
  taskId: string;
  runId: string;
  terminalId: string;
}

export type StartableAgent = "claude" | "codex" | "shell";

/** Which folder a task's shell comes up in (moon's StartFolder). An agent always starts in the repo. */
export type StartFolder = "repo" | "task_folder";

export interface StartedRun {
  runId: string;
  terminalId: string;
}

/** Messages the browser sends on /pty/:id. */
export type TerminalClientMessage =
  | { type: "input"; data: string }
  | { type: "resize"; cols: number; rows: number };

/** Messages the server sends on /pty/:id, as JSON text frames. */
export type TerminalServerMessage =
  | { type: "output"; data: string }
  | { type: "exit"; exitCode: number };

/** Messages the server sends on /events. */
/** `browser_rebuilt` is only sent by `npm run dev`, after the browser bundle changes. */
export type BoardEventMessage =
  | { type: "board_changed" }
  | { type: "terminals_changed" }
  | { type: "browser_rebuilt" }
  /** `moontasks-lite edit` / `moon edit`: open this repo file (forward slashes) in a file tab. */
  | { type: "open_file"; path: string; line: number | null; editing: boolean };

/** What a page tells the server on /events: the paths of its open file tabs (`edit --wait`). */
export type BoardPageMessage = { type: "file_tabs"; paths: string[] };

// ---- Review: a task's change as a diff, and comments on its lines ----

export type DiffLineKind = "add" | "del" | "context";

export interface DiffLine {
  kind: DiffLineKind;
  oldNumber: number | null;
  newNumber: number | null;
  text: string;
}

export interface DiffHunk {
  /** Stable while the hunk's file and header stay the same. */
  id: string;
  header: string;
  lines: DiffLine[];
}

/** Where a changed file stands against the index: all of it staged, none, or some. */
export type FileStage = "staged" | "unstaged" | "partial";

export interface DiffFile {
  path: string;
  status: "added" | "deleted" | "modified" | "renamed";
  /** Local changes only: a commit's files have no index to stand against. */
  stage?: FileStage;
  additions: number;
  deletions: number;
  binary: boolean;
  hunks: DiffHunk[];
  /** Changes when the file's content does: git's blob ids, or a new file's mtime and size. */
  version?: string;
  /** A move: where the file came from, or, on the deleted side, where it went. */
  movedFrom?: string;
  movedTo?: string;
  /** On a page of every review of a task: the index of the review section it belongs to. */
  section?: number;
}

export interface ReviewDiff {
  repoLabel: string;
  repoPath: string;
  commit: string | null;
  files: DiffFile[];
}

/** Where a comment went: nowhere yet, pasted into a running agent, or a fresh run's prompt. */
export type CommentDispatch =
  | { state: "draft" }
  | { state: "sent"; to: string; atUnix: number }
  | { state: "failed"; reason: string };

export interface ReviewComment {
  id: string;
  path: string;
  hunkId: string;
  /** Inclusive indexes into the hunk's lines. */
  firstLine: number;
  lastLine: number;
  /** The commented lines as a small patch, kept so the comment survives the diff changing. */
  patchExcerpt: string;
  /** The hunk's `@@` line, and the selected lines' text: what a fresh agent is told. */
  header: string;
  selection: string;
  text: string;
  resolved: boolean;
  createdAtUnix: number;
  dispatch: CommentDispatch;
}

/** One row of moon's submodule hub: the repo (path `.`) or a submodule, by its path under the repo. */
export interface SubmoduleView {
  name: string;
  path: string;
  changedFiles: number;
  unpushedCommits: number;
}

/** One change on a page of every review of a task: the review files that show it, and where it is. */
export interface ReviewSection {
  reviews: ReviewView[];
  repoLabel: string;
  repoPath: string;
  commit: string | null;
  /** Why its diff could not be read: a commit gone, a worktree removed. */
  error?: string;
}

export interface ReviewPageData {
  task: { id: string; title: string } | null;
  review: ReviewView | null;
  diff: ReviewDiff;
  /** Set when the page shows every review of the task at once; `diff` then holds all their files. */
  sections?: ReviewSection[];
  comments: ReviewComment[];
  runningAgents: Array<{ terminalId: string; name: string }>;
}

/** Where to send comments: a running agent's terminal, or a new run of an agent. */
export type CommentTarget = { terminalId: string } | { agent: "claude" | "codex" };

/**
 * moon's palette history (palette_history.rs): one thing run from the palette, known by what
 * it runs. Kept per project, oldest first, in ~/.moontasks-lite/palette-history.json.
 */
export type HistoryThing =
  | { kind: "command"; action: string; title: string; description: string }
  | { kind: "file"; repo_path: string; file_path: string }
  | { kind: "line"; repo_path: string; file_path: string; line_number: number; text: string }
  | { kind: "shell"; line: string }
  | { kind: "quick_task"; task_id: string; title: string; agent: "claude" | "codex" };

export interface HistoryEntry {
  thing: HistoryThing;
  ran_at_unix: number;
}

/** What the page adds: the entry just run, and the things it found gone, dropped with it. */
export interface HistoryRecord {
  entry: HistoryEntry;
  gone: HistoryThing[];
}

/** A line of shell run from the palette with `!`: what it printed so far, `err` lines in red. */
export interface ShellRunView {
  id: string;
  line: string;
  busy: boolean;
  lines: Array<{ text: string; err: boolean }>;
}

/** How many entries a project keeps: running a 101st drops the oldest. */
export const HISTORY_KEPT = 100;

/** Whether the two run the same thing, which makes them one entry. */
export function isSameHistoryThing(a: HistoryThing, b: HistoryThing): boolean {
  switch (a.kind) {
    case "command": return b.kind === "command" && a.action === b.action;
    case "file": return b.kind === "file" && a.repo_path === b.repo_path && a.file_path === b.file_path;
    case "line":
      return b.kind === "line" && a.repo_path === b.repo_path && a.file_path === b.file_path && a.line_number === b.line_number;
    case "shell": return b.kind === "shell" && a.line === b.line;
    case "quick_task": return b.kind === "quick_task" && a.task_id === b.task_id;
  }
}

/**
 * Add `record` to `history`, oldest first: the entry goes to the end, any earlier entry of the
 * same thing and every gone thing come out, and the oldest past HISTORY_KEPT go.
 */
export function addRecordToHistory(history: HistoryEntry[], record: HistoryRecord): HistoryEntry[] {
  const kept = history.filter(
    (entry) => !isSameHistoryThing(entry.thing, record.entry.thing) && !record.gone.some((thing) => isSameHistoryThing(thing, entry.thing)),
  );
  kept.push(record.entry);
  return kept.slice(Math.max(0, kept.length - HISTORY_KEPT));
}

// ---- Commit: moon's commit pane, committing and pushing what a review shows ----

/** What the commit panel needs to know about a repo (moon's committing.rs CommitState). */
export interface CommitState {
  /** null on a detached HEAD, which neither push nor pull request works from. */
  branchName: string | null;
  /** A pull request is never opened from the default branch: it has nothing to compare against. */
  onDefaultBranch: boolean;
  upstreamRef: string | null;
  /** Where a plain `git push` would go; null with no upstream, or one named unlike the branch. */
  pushRef: string | null;
  ahead: number;
  behind: number;
  stagedFiles: Array<{ path: string; kind: "added" | "deleted" | "modified" }>;
  /** Files with changes not staged, untracked ones included: what "stage all" takes in. */
  unstagedCount: number;
  ghInstalled: boolean;
}

export type CommitRunKind = "commit" | "push" | "pr";

/** One commit, push or pull request, run in a shell of its own so gpg's pinentry can ask there. */
export interface CommitRunView {
  id: string;
  kind: CommitRunKind;
  terminalId: string;
  command: string;
  /** Whether the run makes a commit on the way, which empties the message once it worked. */
  commits: boolean;
  /** null while it goes; -1 when its shell went away before it said how it went. */
  exitCode: number | null;
  /** The review's `status/file` after the run moved it (committed/, pushed/), when it did. */
  reviewKey: string | null;
}

export interface CommitPanelData {
  repoPath: string;
  state: CommitState;
  /** The message the review request wrote: what moon puts in the box. */
  requestedMessage: string | null;
  /** Every review waiting on this repo's tree, oldest first: what "concat reviews" joins. */
  pendingReviews: Array<{ key: string; subject: string; paragraph: string }>;
  /** The repo's last run, kept so a reloaded page finds its terminal again. */
  run: CommitRunView | null;
}

/** A color a moon window is marked with, so one instance tells from another (moon's WorkspaceColor). */
export const WORKSPACE_COLORS = ["plain", "ember", "amber", "moss", "teal", "ocean", "indigo", "plum", "rose"] as const;
export type WorkspaceColor = (typeof WORKSPACE_COLORS)[number];

/** What the Project menu runs of a target: moon's ProjectCommand. */
export const PROJECT_COMMANDS = ["build", "run", "build-and-run"] as const;
export type ProjectCommand = (typeof PROJECT_COMMANDS)[number];

/** One thing a project builds and runs, as `<repo>/.moontasks.json` lists it. */
export interface BuildTarget {
  name: string;
  build?: string;
  run?: string;
}

/** The Project menu and the Project Settings pane: the repo's targets and this window's color. */
/** A row of the launch screen's recent projects (moon's `recent_projects`). */
export interface RecentProject {
  path: string;
  /** The project's own folder name, and the folder it sits in. */
  name: string;
  parent: string;
  /** The repo this board serves. */
  current: boolean;
  /** The folder is gone. */
  missing: boolean;
}

export interface ProjectSettingsView {
  targets: BuildTarget[];
  workspaceColor: WorkspaceColor;
  /** Why `.moontasks.json` was not read, when it is there but is not moon's format. */
  fileProblem: string | null;
}

/** A file or folder that completes a path typed in the file finder. */
export type CompletedPath = {
  /** The path as typed, completed: from `~` when it was typed from there; a folder ends in `/`. */
  line: string;
  /** Whether the finder's own search lists it (a folder: something in it). */
  listed: boolean;
} & (
  | { kind: "folder" }
  /** `path` is from the repo root, or absolute for a file a tab has to be granted. */
  | { kind: "file"; path: string }
);

export interface PathCompletion {
  entries: CompletedPath[];
  /** How many more there are than `entries` holds. */
  more: number;
  /** The typed folder is outside the repo, where the search finds nothing. */
  outsideRepo: boolean;
}

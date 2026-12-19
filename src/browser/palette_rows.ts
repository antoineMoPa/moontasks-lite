// The palette's rows, as moon lists them: commands, the quick task made of what is typed,
// then the files and the lines the searches found, each section under its header.

import { PROJECT_COMMANDS } from "../board_types.js";
import { openProjectSettings } from "./project/project_pane.js";
import { openMessagesTab } from "./messages/message_pane.js";
import { openProjectScreen, openSwitchProjectScreen } from "./project/project_switch.js";
import { restartBoardServer } from "./server_restart.js";
import { canTargetRunCommand, describeProjectCommand, readProject, runProjectCommand } from "./project/project_state.js";
import type { BoardView, HistoryThing, RunView, StartableAgent, TaskCardView } from "../board_types.js";
import { api, describeReviewUrl, requestShellAtRepo } from "./api_client.js";
import { openRepoReviewPane, openReviewPane, openSubmoduleReview, openSubmodulesPane, readKnownSubmodules } from "./review_pane.js";
import { openFileForEditing, openFileInTab, openPickedFileInTab } from "./files/file_opening.js";
import { showError } from "./dom_helpers.js";
import { filesApi } from "./files/files_api.js";
import { sharedFileTree } from "./files/file_tree.js";
import { recordInPaletteHistory } from "./palette_history.js";
import { openWireTab } from "./wire/wire_tab.js";
import { openWorkLogAtNewEntry } from "./files/work_log_opening.js";

export interface PaletteContext {
  readBoard(): BoardView | null;
  readSelectedTask(): TaskCardView | null;
  openTaskPane(taskId: string): void;
  /** Bring a running agent's terminal forward: a quick task's history entry does. */
  openRunTerminal?(task: TaskCardView, run: RunView): void;
  startRunOnTask(task: TaskCardView, agent: StartableAgent): void;
  refreshBoard(): void;
  focusFilter(): void;
  showNewColumnInput(): void;
}

/** "all" is moon's command list; the two searches are a list of their own each. */
export type PaletteMode = "all" | "files" | "contents";

export type SectionKind = "commands" | "tasks" | "task" | "files" | "contents";

export interface PaletteRow {
  title: string;
  description: string;
  /** The end of the title written in a colour of its own: the agent a quick task starts. */
  inked?: { text: string; color: string };
  /** Chips at the end of the row, one per agent; a click runs that chip's own start. */
  chips?: PaletteChip[];
  /** Said when the pointer rests on the row: a file's path on disk. */
  hover?: string;
  /** A dot before the title, in this colour: a quick task's agent, in the history. */
  dot?: string;
  /** Written before the title, muted or in its colour: a line's number, a shell line's `$`. */
  prefix?: { text: string; color?: string };
  /** The title in the monospace font: a line of shell. */
  mono?: boolean;
  /** Small words at the row's end: an entry's kind (boxed), its age, its agent's state. */
  asides?: PaletteAside[];
  /** What the palette's history keeps when this row is run. */
  history?: HistoryThing;
  /** Stays open once run: a line of shell runs under the palette. */
  staysOpen?: boolean;
  run(): void;
}

export interface PaletteAside {
  text: string;
  color?: string;
  boxed?: boolean;
}

export interface PaletteChip {
  label: string;
  color: string;
  picked: boolean;
  run(): void;
}

export interface PaletteSection {
  kind: SectionKind;
  /** None for the plain list of commands, before anything is typed. */
  header: { label: string; count: string; more?: string } | null;
  rows: PaletteRow[];
  /** Whether a row's second line keeps its end when it is cut: a path is read from its end. */
  keepsEnd: boolean;
}

export type ClosePalette = (restoreFocus?: boolean) => void;

export type QuickTaskAgent = "claude" | "codex";

/** The agents a quick task can start, in moon's order, with the colour each is written in. */
export const QUICK_TASK_AGENTS = [
  { agent: "claude", color: "#d97757" },
  { agent: "codex", color: "#7fc8f8" },
] as const satisfies ReadonlyArray<{ agent: QuickTaskAgent; color: string }>;
const QUICK_TASK_AGENT_KEY = "moontasks.quickTaskAgent";
const QUICK_TASK_ROW_TITLE_CHARS = 20;
/** How many tasks and commands the typed list shows. */
const COMMAND_ROWS_SHOWN = 16;

export function buildCommandRows(context: PaletteContext, closePalette: ClosePalette): Array<PaletteRow & { kind: SectionKind }> {
  const task = context.readSelectedTask();
  const board = context.readBoard();
  const rows: Array<PaletteRow & { kind: SectionKind }> = [];
  // `action` is how the history knows a command, as moon knows one by its CommandAction.
  const command = (action: string, title: string, description: string, run: () => void): PaletteRow & { kind: SectionKind } => ({
    kind: "commands",
    title,
    description,
    history: { kind: "command", action, title, description },
    run: () => {
      closePalette(false);
      run();
    },
  });
  if (task) {
    for (const agent of ["claude", "codex", "shell"] as const) {
      rows.push(command(`StartRun(${agent}, ${task.id})`, agent, `Start ${agent} on "${task.title}"`, () => context.startRunOnTask(task, agent)));
    }
    const review = task.reviews[0];
    if (review) {
      rows.push(command(`OpenReview(${task.id})`, "review", `Open the review of "${task.title}"`, () =>
        review.prUrl
          ? window.open(review.prUrl, "_blank")
          : openReviewPane(describeReviewUrl(task.id, review.status, review.fileName), `review - ${task.title}`)));
    }
  }
  // moon's "review": the review the window was launched on, named after its repo, as the
  // submodule reviews further down are named after theirs.
  const repoName = board?.repoPath.split("/").filter(Boolean).pop() ?? "repo";
  rows.push(command("OpenPane(Review)", "review", `Open the ${repoName} review`, () => openRepoReviewPane(".", "review")));
  // classic moon titles it "terminal": that word stays in the description, so both find it.
  rows.push(command("NewShellTab", "shell", "Open a new terminal at the repo root", () => requestShellAtRepo(".")));
  rows.push(command("FocusFilter", "filter", "Filter the board's cards", context.focusFilter));
  rows.push(command("AddColumn", "add column", "Add a column at the right end of the board", context.showNewColumnInput));
  for (const target of readProject().targets) {
    for (const which of PROJECT_COMMANDS.filter((candidate) => canTargetRunCommand(target, candidate))) {
      const label = describeProjectCommand(which).toLowerCase();
      rows.push(command(`RunProject(${target.name}, ${which})`, `${label} ${target.name}`, `Run ${target.name}'s ${label} command in the Build terminal`,
        () => runProjectCommand(target.name, which)));
    }
  }
  rows.push(command("RestartWindow", "restart", "Start this board's server again on the code installed now (ends its shells)", () => void restartBoardServer()));
  rows.push(command("SwitchProject", "switch project", "Open another project's board in this window", openSwitchProjectScreen));
  rows.push(command("OpenProjectInNewWindow", "open project", "Open another project's board in a new window, keeping this one", openProjectScreen));
  rows.push(command("OpenProject", "project settings", "Set the targets the Project menu builds and runs, and this window's color", openProjectSettings));
  // moon's work_log_commands: `wl` is the short name the palette is typed with.
  rows.push(command("OpenWorkLog", "work log", "Open work log", openWorkLogAtNewEntry));
  rows.push(command("OpenWorkLog", "wl", "Open work log", openWorkLogAtNewEntry));
  rows.push(command("OpenPane(Messages)", "messages", "Open every message this window has posted", openMessagesTab));
  rows.push(command("OpenWire", "wire", "Open what the board's agents have posted to each other", openWireTab));
  rows.push(command("OpenPane(Submodules)", "submodules", "Open the submodules of this repo, and the reviews of the changed ones", openSubmodulesPane));
  // Changed submodules are further reviews the user can open beside this one.
  for (const submodule of readKnownSubmodules().filter((candidate) => candidate.path !== "." && candidate.changedFiles > 0)) {
    rows.push(command(`OpenPane(ReviewRepo(${submodule.path}))`, submodule.name, `Review the changed submodule at ${submodule.path}`, () => openSubmoduleReview(submodule)));
  }
  for (const card of board?.tasks ?? []) {
    const column = board?.columns.find((candidate) => candidate.id === card.column)?.label ?? card.column;
    rows.push({ ...command(`OpenTask(${card.id})`, card.title, `Task in ${column}`, () => context.openTaskPane(card.id)), kind: "tasks" });
  }
  return rows;
}

/** The commands and tasks matching `query`, in their sections; the bare commands when nothing is typed. */
export function buildCommandSections(context: PaletteContext, query: string, closePalette: ClosePalette): PaletteSection[] {
  const rows = buildCommandRows(context, closePalette);
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) {
    return [{ kind: "commands", header: null, rows: rows.filter((row) => row.kind === "commands"), keepsEnd: false }];
  }
  const matched = filterRows(rows, terms).slice(0, COMMAND_ROWS_SHOWN);
  return (["commands", "tasks"] as const).flatMap((kind) => {
    const kept = matched.filter((row) => row.kind === kind);
    if (!kept.length) return [];
    return [{ kind, header: { label: kind === "commands" ? "Commands" : "Tasks", count: String(kept.length) }, rows: kept, keepsEnd: false }];
  });
}

/** moon's matching: every typed term must appear in the title or the description. */
function filterRows<T extends PaletteRow>(rows: T[], terms: string[]): T[] {
  return rows
    .filter((row) => terms.every((term) => `${row.title} ${row.description}`.toLowerCase().includes(term)))
    .sort((a, b) => Number(!a.title.toLowerCase().startsWith(terms[0]!)) - Number(!b.title.toLowerCase().startsWith(terms[0]!)));
}

/** A found file's row: its name over its path (`shown`: as it was typed), the path on disk on hover. */
export function buildFileRow(path: string, shown: string, repoPath: string, closePalette: ClosePalette): PaletteRow {
  return {
    title: path.slice(path.lastIndexOf("/") + 1),
    description: shown,
    hover: path.startsWith("/") ? path : `${repoPath}/${path}`,
    history: { kind: "file", repo_path: repoPath, file_path: path },
    run: () => {
      closePalette();
      openPickedFileInTab(path);
    },
  };
}

/** A folder that completes the typed path: going into it puts it on the line. */
export function buildFolderRow(line: string, goIntoFolder: (line: string) => void): PaletteRow {
  return { title: `${line.split("/").at(-2) ?? ""}/`, description: line, staysOpen: true, run: () => goIntoFolder(line) };
}

/**
 * The finder's last row when the typed path names nothing: it creates the file and opens it, or
 * creates the folder and goes into it.
 */
export function buildCreatePathRow(
  target: { path: string; kind: "file" | "folder" },
  repoPath: string,
  goIntoFolder: (line: string) => void,
  closePalette: ClosePalette,
): PaletteRow {
  return {
    title: `Create ${target.kind} ${target.path}`,
    description: target.kind === "folder" ? "and its missing parent folders" : "empty, with its missing folders",
    hover: `${repoPath}/${target.path}`,
    prefix: { text: "+" },
    staysOpen: target.kind === "folder",
    run: () => {
      void filesApi.createPath(target.path).then((made) => {
        sharedFileTree.forgetFileList();
        sharedFileTree.refreshFileListIfStale();
        if (made.kind === "folder") return goIntoFolder(made.path);
        closePalette();
        // An empty file is opened to be written.
        if (made.created) openFileForEditing(made.path);
        else openFileInTab(made.path);
      }, showError);
    },
  };
}

/** A matching line's row: the line over where it is. */
export function buildContentRow(
  match: { path: string; line: number; text: string },
  repoPath: string,
  includeIgnored: boolean,
  closePalette: ClosePalette,
): PaletteRow {
  return {
    title: match.text || "(blank line)",
    description: `${match.path}:${match.line}`,
    hover: `${repoPath}/${match.path}`,
    history: { kind: "line", repo_path: repoPath, file_path: match.path, line_number: match.line, text: match.text },
    run: () => {
      closePalette();
      openFileInTab(match.path, match.line);
    },
  };
}

/** The agent the last quick task started, else the first one. */
function readQuickTaskAgent(): QuickTaskAgent {
  const remembered = localStorage.getItem(QUICK_TASK_AGENT_KEY);
  return QUICK_TASK_AGENTS.find(({ agent }) => agent === remembered)?.agent ?? QUICK_TASK_AGENTS[0].agent;
}

/**
 * moon's quick task: what is typed is one row, a card with an agent already on it. Enter
 * starts the picked agent, a chip its own.
 */
export function buildQuickTaskSection(context: PaletteContext, query: string, closePalette: ClosePalette): PaletteSection[] {
  const title = query.trim();
  if (!title || !context.readBoard()?.columns.length) return [];
  const picked = readQuickTaskAgent();
  const shown = [...title].length > QUICK_TASK_ROW_TITLE_CHARS ? `${[...title].slice(0, QUICK_TASK_ROW_TITLE_CHARS).join("")}…` : title;
  const startWith = (agent: QuickTaskAgent) => () => {
    closePalette();
    startQuickTask(context, title, agent);
  };
  const row: PaletteRow = {
    title: `"${shown}" → start with `,
    inked: { text: picked, color: QUICK_TASK_AGENTS.find(({ agent }) => agent === picked)!.color },
    description: "",
    chips: QUICK_TASK_AGENTS.map(({ agent, color }) => ({ label: agent, color, picked: agent === picked, run: startWith(agent) })),
    run: startWith(picked),
  };
  return [{ kind: "task", header: { label: "Task", count: "1" }, rows: [row], keepsEnd: false }];
}

/**
 * Make the card at the top of the first column, move it to in progress, and start the agent
 * with the title as its first message. Nothing opens: the card's agent dot says it started.
 * As in moon, the board's filter goes, so the new card is not hidden behind it.
 */
function startQuickTask(context: PaletteContext, title: string, agent: QuickTaskAgent): void {
  localStorage.setItem(QUICK_TASK_AGENT_KEY, agent);
  const columns = context.readBoard()?.columns ?? [];
  const first = columns[0];
  if (!first) return;
  const inProgress = columns.find((column) => column.id === "in_progress") ?? columns[1];
  clearBoardFilter();
  void (async () => {
    const { id } = await api.createTask(title, first.id, "top");
    // Kept once its card is made, as moon does: the entry is known by the card.
    recordInPaletteHistory({ kind: "quick_task", task_id: id, title, agent });
    if (inProgress && inProgress.id !== first.id) await api.moveTask(id, inProgress.id, 0);
    await api.startRun(id, agent, title);
    context.refreshBoard();
  })().catch((error: unknown) => {
    context.refreshBoard();
    showError(error);
  });
}

function clearBoardFilter(): void {
  const filter = document.getElementById("filter");
  if (!(filter instanceof HTMLInputElement) || !filter.value) return;
  filter.value = "";
  filter.dispatchEvent(new Event("input"));
}

// What a lite server answers on its socket, as a `moon serve` does (moon_core
// instances/server.rs): a wire line, `agent tell`, `agent view` and `agent start` for the shells
// it holds, and a file to open (`moontasks-lite edit [--wait]`, `moon edit`) in the pages it serves.
// The other asks that open something (a shell, the file picker) are refused.

import { resolve } from "node:path";
import { describeTabPathToOpen } from "../files/tab_paths.js";
import type { EditWaits } from "./edit_waits.js";
import type { AgentRuns } from "../agents/agent_runs.js";
import type { PtyRegistry } from "../agents/pty_sessions.js";
import { STILL_STARTING, type InstanceAnswer, type InstanceAsk } from "./instance_socket.js";
import { describeShownText, tellTerminalLine } from "./told_lines.js";
import { checkOneLine, describeLoggedLine, describeTypedLine } from "./wire_lines.js";

const HAS_NO_WINDOW = "this is a moontasks-lite server, which opens files and nothing else for a shell";

export interface InstanceAskContext {
  repoPath: string;
  runs: AgentRuns;
  ptys: PtyRegistry;
  /** A direct message typed into one of its shells, for the page to show (moon's Messages). */
  onWiredLine(logged: string): void;
  /** Open a file tab (by a repo path, or a granted absolute one) in every open page; how many were told. */
  openFileInPages(path: string, line: number | null, editing: boolean): number;
  /** Whether a page reports a file tab open on this tab path. */
  isFileTabOpen(tabPath: string): boolean;
  editWaits: EditWaits;
  /** Open one more window (or browser tab) on the board. */
  openBoardWindowAgain(): void;
  /** The board's URL with its token, or "" before the server listens. */
  describeBoardUrl(): string;
}

export async function answerInstanceAsk(context: InstanceAskContext, ask: InstanceAsk): Promise<InstanceAnswer> {
  switch (ask.ask) {
    case "wire": {
      const refused = findNotALineOfTheWire(ask.sender, ask.recipient, ask.message);
      if (refused) return { answer: "refused", reason: refused };
      tellTerminalLine(context.ptys, ask.terminal_id, describeTypedLine(ask.sender, ask.message));
      context.onWiredLine(describeLoggedLine(ask.sender, ask.recipient, ask.message));
      return { answer: "wired" };
    }
    case "tell":
      tellTerminalLine(context.ptys, ask.terminal_id, ask.line);
      return { answer: "told" };
    case "shown": {
      const session = context.ptys.findSession(ask.terminal_id);
      if (!session) throw new Error(`unknown terminal ${ask.terminal_id}`);
      return { answer: "shown", text: describeShownText(session, ask.wanted === "screen" ? null : ask.wanted.last_rows) };
    }
    case "start_agent": {
      if (resolve(ask.repo_path) !== resolve(context.repoPath)) {
        throw new Error(`this moontasks-lite serves the board of ${context.repoPath}, not ${ask.repo_path}`);
      }
      if (ask.agent !== "claude" && ask.agent !== "codex") throw new Error(`moontasks-lite starts claude and codex, not ${ask.agent}`);
      const prompt = ask.prompt?.trim() || undefined;
      const { terminalId } = context.runs.startRunOnTask(ask.task_id, ask.agent, prompt);
      const run = context.runs.describeTerminalName(ask.task_id, terminalId);
      return prompt ? { answer: "started", run, prompted: true } : { answer: "started", run };
    }
    case "open_file": {
      const path = describeTabPathToOpen(context.repoPath, ask.path);
      if (!context.openFileInPages(path, ask.line, ask.wait === true)) {
        return { answer: "refused", reason: `no page of the board of ${context.repoPath} is open to put ${path} in` };
      }
      if (ask.wait) context.editWaits.startWaitingForTab(ask.path, path);
      return { answer: "opened" };
    }
    case "open_window":
      context.openBoardWindowAgain();
      return { answer: "opened" };
    case "board_url": {
      const url = context.describeBoardUrl();
      return url ? { answer: "board_url", url } : { answer: "refused", reason: STILL_STARTING };
    }
    case "still_open":
      return context.editWaits.isWaitedTabStillOpen(ask.path, (tabPath) => context.isFileTabOpen(tabPath))
        ? { answer: "still_open" }
        : { answer: "closed" };
    default:
      return { answer: "refused", reason: HAS_NO_WINDOW };
  }
}

/** moon's `not_a_line_of_the_wire`: every part of what is typed and written down is one line. */
function findNotALineOfTheWire(...parts: string[]): string | null {
  for (const part of parts) {
    try {
      checkOneLine(part);
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }
  return null;
}

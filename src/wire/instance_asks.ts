// What a lite server answers on its socket, as a `moon serve` does (moon_core
// instances/server.rs): a wire line, `agent tell`, `agent view` and `agent start` for the shells
// it holds. Asks that open something are a window's, and are refused.

import { resolve } from "node:path";
import type { AgentRuns } from "../agents/agent_runs.js";
import type { PtyRegistry } from "../agents/pty_sessions.js";
import type { InstanceAnswer, InstanceAsk } from "./instance_socket.js";
import { describeShownText, tellTerminalLine } from "./told_lines.js";
import { checkOneLine, describeLoggedLine, describeTypedLine } from "./wire_lines.js";

const HAS_NO_WINDOW = "this is a moontasks-lite server, which opens nothing for a shell";

export interface InstanceAskContext {
  repoPath: string;
  runs: AgentRuns;
  ptys: PtyRegistry;
  /** A direct message typed into one of its shells, for the page to show (moon's Messages). */
  onWiredLine(logged: string): void;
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
      const { terminalId } = context.runs.startRunOnTask(ask.task_id, ask.agent);
      return { answer: "started", run: context.runs.describeTerminalName(ask.task_id, terminalId) };
    }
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

// Lines a shell is told: text typed into it and sent on somebody else's behalf, as moon_core
// terminal/told.rs types a wire line. A line waits while:
//
// - the agent is still coming up (no box to take it yet),
// - it is asking a person something (an Enter would take the highlighted choice) - an agent
//   that has only finished and waits at its box is not held,
// - somebody typed into it in the last 5 s.
//
// Held lines wait in order; what is still waiting when the shell ends goes with it.

import type { PtyRegistry, PtySession } from "../agents/pty_sessions.js";
import { stripTerminalCodes } from "../agents/pty_sessions.js";

const WAITS_AFTER_TYPING_MS = 5000;
const LOOKS_AGAIN_AFTER_MS = 200;
const ENTER_FOLLOWS_AFTER_MS = 100;
/** An agent that has not taken keys this long after starting is not waited on any more. */
const READS_KEYS_WITHIN_MS = 60_000;
const ENTER_WAITS_FOR_THE_LINE_AT_MOST_MS = 10_000;
/** Codex treats a Return right after a burst of text as a pasted newline. */
const ENTER_FOLLOWS_A_CODEX_LINE_AFTER_MS = 500;
const TYPE_AHEAD_QUIET_MS = 250;
const TYPE_AHEAD_DEADLINE_MS = 3000;
const ENTER = "\r";
/** How much of what the shell printed is searched for the typed line. */
const SHOWN_TAIL_CHARS = 64 * 1024;

/**
 * moon's WAITING_TO_BE_TYPED_AT: what each agent's notification ends with when it has only
 * finished its turn. Read for that agent alone: another's notification may quote anything.
 */
const WAITING_TO_BE_TYPED_AT: ReadonlyArray<[string, string]> = [
  ["claude", "Claude is waiting for your input"],
  ["opencode", "Session done"],
];

export function isWaitingToBeTypedAt(agent: string | null, notification: string): boolean {
  return WAITING_TO_BE_TYPED_AT.some(([saysIt, ending]) => saysIt === agent && notification.endsWith(ending));
}

interface ToldQueue {
  waiting: string[];
  beingTyped: boolean;
}

const queues = new WeakMap<PtySession, ToldQueue>();

/** moon's `TerminalRegistry::tell`: queue a line for the shell and answer at once. */
export function tellTerminalLine(ptys: PtyRegistry, terminalId: string, line: string): void {
  if (!line || /[\u0000-\u001f\u007f-\u009f]/u.test(line)) {
    throw new Error(`a shell is told one line of text, and ${JSON.stringify(line)} is not one`);
  }
  const session = ptys.findSession(terminalId);
  if (!session) throw new Error(`unknown terminal ${terminalId}`);
  if (!session.isRunning) throw new Error(`the program in ${terminalId} has ended`);
  const queue = queues.get(session) ?? { waiting: [], beingTyped: false };
  queues.set(session, queue);
  queue.waiting.push(line);
  if (!queue.beingTyped) {
    queue.beingTyped = true;
    void typeWhatItIsTold(session, queue);
  }
}

async function typeWhatItIsTold(session: PtySession, queue: ToldQueue): Promise<void> {
  for (;;) {
    if (!session.isRunning) queue.waiting.length = 0;
    const line = queue.waiting[0];
    if (line === undefined) {
      queue.beingTyped = false;
      return;
    }
    if (doesHoldBackWhatItIsTold(session)) {
      await sleep(LOOKS_AGAIN_AFTER_MS);
      continue;
    }
    queue.waiting.shift();
    await typeOneLine(session, line);
    await sleep(LOOKS_AGAIN_AFTER_MS);
  }
}

/** Whether the shell's agent is still drawing its interface (no box yet). */
function isStillComingUp(session: PtySession, now: number): boolean {
  if (!session.agentKind) return false;
  const started = session.startedAtMs;
  // Not spawned yet: waiting on its first terminal size.
  if (started === null) return true;
  if (now - started >= READS_KEYS_WITHIN_MS) return false;
  // moon waits for the pty to leave line mode; lite cannot read termios, so the first output
  // stands for it, then the same quiet-or-3 s the type-ahead waits for.
  if (session.lastOutputAtMs === null) return true;
  if (now - started >= TYPE_AHEAD_DEADLINE_MS) return false;
  return now - session.lastOutputAtMs < TYPE_AHEAD_QUIET_MS;
}

export function doesHoldBackWhatItIsTold(session: PtySession, now = Date.now()): boolean {
  if (isStillComingUp(session, now)) return true;
  const notification = session.lastNotification;
  const asking = notification !== null && !isWaitingToBeTypedAt(session.agentKind, notification);
  const typedJustNow = session.lastTypedIntoAtMs !== null && now - session.lastTypedIntoAtMs < WAITS_AFTER_TYPING_MS;
  return asking || typedJustNow;
}

async function typeOneLine(session: PtySession, line: string): Promise<void> {
  const shownBefore = session.readReplayOutput().length;
  if (!session.writeToldText(line)) return;
  await sleep(ENTER_FOLLOWS_AFTER_MS);
  await waitUntilShown(session, line, shownBefore);
  if (session.agentKind === "codex") await sleep(ENTER_FOLLOWS_A_CODEX_LINE_AFTER_MS);
  if (!session.writeToldText(ENTER)) return;
  // The agent waiting at its box was waiting for this: that wait is answered.
  const notification = session.lastNotification;
  if (notification !== null && isWaitingToBeTypedAt(session.agentKind, notification)) session.lastNotification = null;
}

/** The Enter waits until the line is drawn (whitespace aside), at most 10 s. */
async function waitUntilShown(session: PtySession, line: string, shownBefore: number): Promise<void> {
  const wanted = line.replace(/\s+/gu, "");
  const deadline = Date.now() + ENTER_WAITS_FOR_THE_LINE_AT_MOST_MS;
  while (Date.now() < deadline && session.isRunning) {
    const output = session.readReplayOutput();
    // The replay drops its oldest output past 256 KB, so an index from before can run past it.
    const since = output.length > shownBefore ? output.slice(shownBefore) : output.slice(-SHOWN_TAIL_CHARS);
    if (stripTerminalCodes(since).replace(/\s+/gu, "").includes(wanted)) return;
    await sleep(LOOKS_AGAIN_AFTER_MS);
  }
}

/** moon's `shown`: one line per row, blank rows at the end left off. Lite keeps no screen, so
 * the screen is the last rows of what it printed, codes stripped. */
export function describeShownText(session: PtySession, lastRows: number | null): string {
  const rows = session.readPlainOutput().split("\n").map((row) => row.replace(/\s+$/u, ""));
  while (rows.length && !rows[rows.length - 1]) rows.pop();
  const kept = rows.slice(Math.max(0, rows.length - (lastRows ?? SCREEN_ROWS)));
  return kept.length ? `${kept.join("\n")}\n` : "";
}

const SCREEN_ROWS = 40;

function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms).unref());
}

// Classic moon's message buffer (src/native/messages.rs), emacs's `*Messages*`: every message the
// window posts, oldest first, with the time it was said. A toast fades in 6 s; the status bar
// reads the last message for 20 s; this log keeps all of it (up to KEPT_MESSAGES).
// It imports nothing of the page, so dom_helpers' showError can post through it.

export type MessageKind = "info" | "error";

export interface PostedMessage {
  kind: MessageKind;
  text: string;
  /** Wall clock, read out as a time of day. */
  at: Date;
  /** Monotonic clock, what the status bar measures a message's standing against. */
  postedAt: number;
}

/** Beyond this the oldest goes: a window stays open for days. */
export const KEPT_MESSAGES = 500;
/** How long the status bar reads out the last message. */
export const STATUS_BAR_READS_A_MESSAGE_FOR_MS = 20_000;

type MessageListener = (message: PostedMessage | null) => void;

const posted: PostedMessage[] = [];
const listeners = new Set<MessageListener>();
let latestDismissed = false;

/** classic's MessageLog::record: writes one down, every time it is posted (a repeat is news to the log). */
export function recordMessage(kind: MessageKind, text: string): PostedMessage {
  const message: PostedMessage = { kind, text, at: new Date(), postedAt: performance.now() };
  if (posted.length === KEPT_MESSAGES) posted.shift();
  posted.push(message);
  latestDismissed = false;
  for (const listener of listeners) listener(message);
  return message;
}

export function listPostedMessages(): readonly PostedMessage[] {
  return posted;
}

/** The message the status bar reads at `now`: the latest, until it stood 20 s or was dismissed. */
export function findStandingMessage(now = performance.now()): PostedMessage | null {
  const latest = posted[posted.length - 1];
  if (!latest || latestDismissed) return null;
  return now - latest.postedAt < STATUS_BAR_READS_A_MESSAGE_FOR_MS ? latest : null;
}

/** Puts the last message away from the status bar; the log keeps it. */
export function dismissLatestMessage(): void {
  latestDismissed = true;
  for (const listener of listeners) listener(null);
}

/** Called with each new message, and with null when the latest is dismissed. */
export function watchPostedMessages(listener: MessageListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** `14:32:07`, in the person's own zone (classic shows UTC only for want of a zone database). */
export function describeClockTime(at: Date): string {
  return [at.getHours(), at.getMinutes(), at.getSeconds()].map((part) => String(part).padStart(2, "0")).join(":");
}

/** A message's lines on one: `$ pwd` and `/home` become `$ pwd # /home`, as classic's status bar. */
export function joinMessageLines(text: string): string {
  const breakAt = text.indexOf("\n");
  if (breakAt < 0) return text;
  return `${text.slice(0, breakAt)} # ${text.slice(breakAt + 1).replace(/\n/g, " ")}`;
}

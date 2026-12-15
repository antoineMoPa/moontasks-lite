// The wire's lines, as moon writes them (moon_core moontasks/wire.rs and wire/broadcasts.rs):
// one line of text, dated to the minute and signed with a handle in `.moontasks/messageboard.txt`.
//
//   2026-10-06 09:14 @fix-the-races: rewriting src/terminal.rs and its tests

/** The file the broadcasts are kept in, in the board's `.moontasks/`. */
export const WIRE_FILE_NAME = "messageboard.txt";
/** How many lines the file is cut back to as one is posted. */
export const KEPT_LINES = 30;
/** What a line from the person at the board is signed with. */
export const PERSON_HANDLE = "you";
/** What marks a word in front of a line as a tag: `@fix-the-races`. */
export const TAG_MARK = "@";

const STAMP_LENGTH = 16;
const STAMP_PUNCTUATION: ReadonlyArray<[number, string]> = [[4, "-"], [7, "-"], [10, " "], [13, ":"]];
/** Rust's `char::is_control`: the Cc characters. */
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f-\u009f]/u;

/** A refused line or ask: its message is what the poster is told, as moon words it. */
export class WireError extends Error {}

/**
 * moon's `one_line`: some text and nothing that is not text. A line break would make two lines
 * of one in the file, and typed into a shell it is the Enter that sends half a message.
 */
export function checkOneLine(text: string): string {
  if (!text.trim()) throw new WireError("the wire carries a line of text, and this one is empty");
  if (/[\n\r]/.test(text)) throw new WireError("the wire carries one line at a time, and this has a line break in it");
  const control = text.match(CONTROL_CHARACTER)?.[0];
  if (control !== undefined) {
    throw new WireError(`the wire carries text, and this has the control character ${describeRustChar(control)} in it`);
  }
  return text;
}

/** A character as Rust's `{:?}` writes it: `'\u{7}'`, `'\t'`. */
function describeRustChar(character: string): string {
  const named: Record<string, string> = { "\t": "\\t", "\0": "\\0" };
  const code = character.codePointAt(0) ?? 0;
  return `'${named[character] ?? `\\u{${code.toString(16)}}`}'`;
}

/** What is typed into an agent's shell for a direct message, before the Enter. */
export function describeTypedLine(sender: string, message: string): string {
  return `agent @${sender} sent this message: ${message}`;
}

/** What a window writes down for a direct message it typed into one of its shells. */
export function describeLoggedLine(sender: string, recipient: string, message: string): string {
  return `@${sender} → @${recipient}: ${message}`;
}

/** A moment as a line is dated: `2026-10-06 09:14`, in this machine's zone. */
export function formatWireStamp(at: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

export function isWireStamp(stamp: string): boolean {
  if (stamp.length !== STAMP_LENGTH) return false;
  for (let at = 0; at < STAMP_LENGTH; at += 1) {
    const punctuation = STAMP_PUNCTUATION.find(([place]) => place === at)?.[1];
    const character = stamp[at]!;
    if (punctuation !== undefined ? character !== punctuation : !/[0-9]/.test(character)) return false;
  }
  return true;
}

/** Whether this is a line as a post writes one: `2026-10-06 09:14 @handle: text`. */
export function isWireLine(line: string): boolean {
  // moon counts the stamp in bytes; a stamp is ASCII, so a wide character there fails either way.
  const stamp = line.slice(0, STAMP_LENGTH);
  if (Buffer.byteLength(stamp) !== STAMP_LENGTH || !isWireStamp(stamp)) return false;
  const signed = line.slice(STAMP_LENGTH);
  if (!signed.startsWith(" @")) return false;
  const rest = signed.slice(2);
  const colon = rest.indexOf(": ");
  if (colon < 0) return false;
  const handle = rest.slice(0, colon);
  const text = rest.slice(colon + 2);
  if (!handle || /\s/u.test(handle)) return false;
  try {
    checkOneLine(text);
    return true;
  } catch {
    return false;
  }
}

/** One line of the file as the Wire tab shows it. */
export interface ParsedWireLine {
  stamp: string;
  handle: string;
  text: string;
}

/** The parts of a line of the file, or null for one written by hand. */
export function parseWireLine(line: string): ParsedWireLine | null {
  if (!isWireLine(line)) return null;
  const rest = line.slice(STAMP_LENGTH + 2);
  const colon = rest.indexOf(": ");
  return { stamp: line.slice(0, STAMP_LENGTH), handle: rest.slice(0, colon), text: rest.slice(colon + 2) };
}

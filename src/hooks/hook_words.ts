// What a hook says, as text: its file's front matter, its times, its pill. Pure, so the
// server and the browser share it. Port of moon's hooks.rs and hooks/files.rs.

import {
  HOOK_STARTS,
  SCHEDULE_EVERY,
  type ColumnHook,
  type HookStart,
  type Schedule,
  type ScheduleEvery,
  type TimeOfDay,
} from "../board_types.js";
import { canLimitDays, canLimitHours, describeDays, formatDaysLimit, formatHoursLimit, normalizeDays, parseDaysLimit, parseHoursLimit } from "./schedule_limits.js";

const FENCE = "---";

/** The words a column hook's prompt is filled with as it fires. */
export const COLUMN_HOOK_PLACEHOLDERS = ["{title}", "{notes}", "{from}", "{folder}", "{id}"] as const;

/** How much of a time a schedule asks for: none, the minute past the hour, or a time of day. */
export type TimeAsked = "nothing" | "minute_past" | "time_of_day";

export function findTimeAsked(every: ScheduleEvery): TimeAsked {
  if (every === "minute") return "nothing";
  if (every === "hour") return "minute_past";
  return "time_of_day";
}

export function isScheduleEvery(word: string): word is ScheduleEvery {
  return (SCHEDULE_EVERY as readonly string[]).includes(word);
}

export function isHookStart(word: string): word is HookStart {
  return (HOOK_STARTS as readonly string[]).includes(word);
}

/** A harness name as moon's check_harness_name takes it: lower case letters, digits, dashes. */
export function isHarnessName(word: string): boolean {
  return /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(word);
}

const pad = (value: number) => String(value).padStart(2, "0");

/** `08:30`. */
export function formatHhMm(at: TimeOfDay): string {
  return `${pad(at.hour)}:${pad(at.minute)}`;
}

/** `8:30` or `08:30`, and nothing else. */
export function parseHhMm(text: string): TimeOfDay | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour < 24 && minute < 60 ? { hour, minute } : null;
}

/** `:30` or `30`: the minute past the hour an hourly schedule runs at. */
export function parseMinutePast(text: string): TimeOfDay | null {
  const minute = text.trim().replace(/^:+/, "");
  if (!/^\d{1,2}$/.test(minute)) return null;
  const value = Number(minute);
  return value < 60 ? { hour: 0, minute: value } : null;
}

/** The time as a schedule running `every` writes it: `08:30`, `:30`, or nothing. */
export function writeTimeFor(at: TimeOfDay, every: ScheduleEvery): string {
  const asked = findTimeAsked(every);
  if (asked === "nothing") return "";
  if (asked === "minute_past") return `:${pad(at.minute)}`;
  return formatHhMm(at);
}

/** What a schedule running `every` makes of `text`, or null for text that is not such a time. */
export function parseTimeFor(every: ScheduleEvery, text: string): TimeOfDay | null {
  const asked = findTimeAsked(every);
  if (asked === "nothing") return { hour: 0, minute: 0 };
  if (asked === "minute_past") return parseMinutePast(text);
  return parseHhMm(text);
}

/**
 * The time typed for one kind of schedule, kept as near as it goes when switched to another:
 * `08:30` becomes `:30` for every hour, and `:30` becomes `09:30`.
 */
export function carryTimeOver(typed: string, from: ScheduleEvery, to: ScheduleEvery): string {
  const parsed = parseTimeFor(from, typed) ?? { hour: 9, minute: 0 };
  const at = findTimeAsked(from) === "time_of_day" ? parsed : { hour: 9, minute: parsed.minute };
  return writeTimeFor(at, to);
}

/** The error a schedule's typed time gets in its editor. */
export function describeBadTime(every: ScheduleEvery, typed: string): string {
  return findTimeAsked(every) === "minute_past"
    ? `${JSON.stringify(typed)} is not a minute past the hour, such as :30`
    : `${JSON.stringify(typed)} is not a time such as 08:30`;
}

/** `Morning standup` is kept as `morning-standup`. */
export function makeScheduleName(typed: string): string {
  let name = "";
  let pendingDash = false;
  for (const character of typed) {
    if (/[\p{L}\p{N}]/u.test(character)) {
      if (pendingDash && name) name += "-";
      pendingDash = false;
      name += character.toLowerCase();
    } else {
      pendingDash = true;
    }
  }
  return name;
}

/** The word a hook's file and pill name what it starts: its harness, else its agent. */
export function describeStartWord(hook: { start: HookStart; harness: string | null }): string {
  return hook.harness ?? hook.start;
}

/** `standup · 08:30`, `triage · weekdays 23:00`, `sync · hourly :15 09:00-17:00 weekdays`, `ping · every minute`. */
export function describeSchedulePill(schedule: Schedule): string {
  const when =
    schedule.every === "minute" ? "every minute"
    : schedule.every === "hour" ? `hourly :${pad(schedule.at.minute)}`
    : schedule.every === "day" ? `${schedule.days ? `${describeDays(schedule.days)} ` : ""}${formatHhMm(schedule.at)}`
    : `weekdays ${formatHhMm(schedule.at)}`;
  const hours = schedule.hours ? ` ${formatHoursLimit(schedule.hours)}` : "";
  const days = schedule.days && schedule.every !== "day" ? ` ${describeDays(schedule.days)}` : "";
  return `${schedule.name} · ${when}${hours}${days}`;
}

/** A schedule's pill hover: `every day`, `every weekday`... */
export function describeScheduleEvery(every: ScheduleEvery): string {
  return every === "minute" ? "every minute" : every === "hour" ? "every hour" : every === "day" ? "every day" : "every weekday";
}

export class HookFileError extends Error {}

/**
 * The keys between the fences, and the prompt after them. Read loosely, as moon does: keys in
 * any order, `#` comments, a missing closing fence. A file with no fences is all prompt.
 */
export function splitFrontMatter(text: string): { keys: Map<string, string>; prompt: string } {
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== FENCE) return { keys: new Map(), prompt: text.trim() };
  const keys = new Map<string, string>();
  const promptLines: string[] = [];
  let inKeys = true;
  for (const line of lines.slice(1)) {
    if (!inKeys) {
      promptLines.push(line);
      continue;
    }
    const trimmed = line.trim();
    if (trimmed === FENCE) inKeys = false;
    else if (!trimmed || trimmed.startsWith("#")) continue;
    else {
      const colon = trimmed.indexOf(":");
      if (colon < 0) throw new HookFileError(`${JSON.stringify(trimmed)} is not a \`key: value\` line`);
      const value = trimmed.slice(colon + 1).split(" #")[0] ?? "";
      keys.set(trimmed.slice(0, colon).trim(), value.trim());
    }
  }
  return { keys, prompt: promptLines.join("\n").trim() };
}

function takeStart(keys: Map<string, string>): { start: HookStart; harness: string | null } {
  const word = keys.get("start") ?? "claude";
  keys.delete("start");
  if (isHookStart(word)) return { start: word, harness: null };
  if (isHarnessName(word)) return { start: "shell", harness: word };
  throw new HookFileError(`start: ${JSON.stringify(word)} is not one of ${HOOK_STARTS.join(", ")}, nor the name of a harness`);
}

function refuseLeftoverKeys(keys: Map<string, string>): void {
  const [key] = keys.keys();
  if (key !== undefined) throw new HookFileError(`\`${key}:\` is not something a hook says`);
}

export function parseColumnHook(column: string, text: string): ColumnHook {
  const { keys, prompt } = splitFrontMatter(text);
  const { start, harness } = takeStart(keys);
  refuseLeftoverKeys(keys);
  return { column, start, harness, prompt };
}

function takeLimits(keys: Map<string, string>, every: ScheduleEvery): Pick<Schedule, "hours" | "days"> {
  const typedHours = keys.get("hours");
  const typedDays = keys.get("days");
  keys.delete("hours");
  keys.delete("days");
  if (typedHours !== undefined && !canLimitHours(every)) throw new HookFileError("`hours:` goes with `every: hour` or `every: minute`");
  if (typedDays !== undefined && !canLimitDays(every)) throw new HookFileError("`days:` does not go with `every: weekdays`, which says its days");
  const hours = typedHours === undefined ? null : parseHoursLimit(typedHours);
  if (typedHours !== undefined && !hours) throw new HookFileError(`hours: ${JSON.stringify(typedHours)} is not hours such as 09:00-17:00`);
  const days = typedDays === undefined ? null : parseDaysLimit(typedDays);
  if (typedDays !== undefined && !days) throw new HookFileError(`days: ${JSON.stringify(typedDays)} is not days such as mon-fri or mon,wed`);
  return { hours, days: days && normalizeDays(days) };
}

export function parseSchedule(name: string, text: string): Schedule {
  const { keys, prompt } = splitFrontMatter(text);
  const everyWord = keys.get("every") ?? "day";
  keys.delete("every");
  if (!isScheduleEvery(everyWord)) {
    throw new HookFileError(`every: ${JSON.stringify(everyWord)} is not \`minute\`, \`hour\`, \`day\` or \`weekdays\``);
  }
  const every = everyWord;
  const typed = keys.get("at");
  keys.delete("at");
  let at: TimeOfDay;
  const asked = findTimeAsked(every);
  if (asked === "nothing" || (asked === "minute_past" && typed === undefined)) at = { hour: 0, minute: 0 };
  else if (typed === undefined) throw new HookFileError("no `at:` time, such as `at: 08:30`");
  else {
    const parsed = parseTimeFor(every, typed);
    if (!parsed) {
      throw new HookFileError(every === "hour"
        ? `at: ${JSON.stringify(typed)} is not a minute past the hour, such as :30`
        : `at: ${JSON.stringify(typed)} is not a time such as 08:30`);
    }
    at = parsed;
  }
  const limits = takeLimits(keys, every);
  const { start, harness } = takeStart(keys);
  refuseLeftoverKeys(keys);
  return { name, every, at, ...limits, start, harness, prompt };
}

/** A hook's file, written one way so one saved from the board reads as one written by hand. */
export function renderHookFile(keys: Array<[string, string]>, prompt: string): string {
  const lines = [FENCE, ...keys.filter(([, value]) => value !== "").map(([key, value]) => `${key}: ${value}`), FENCE];
  return `${lines.join("\n")}\n${prompt.trimEnd()}\n`;
}

export function renderColumnHookFile(hook: ColumnHook): string {
  return renderHookFile([["start", describeStartWord(hook)]], hook.prompt);
}

export function renderScheduleFile(schedule: Schedule): string {
  return renderHookFile(
    [
      ["every", schedule.every],
      ["at", writeTimeFor(schedule.at, schedule.every)],
      ["hours", schedule.hours ? formatHoursLimit(schedule.hours) : ""],
      ["days", schedule.days ? formatDaysLimit(schedule.days) : ""],
      ["start", describeStartWord(schedule)],
    ],
    schedule.prompt,
  );
}

/**
 * The prompt with each placeholder filled in, in one pass: a value holding a placeholder is
 * not filled in again. Values lose trailing whitespace, as in moon.
 */
export function fillPlaceholders(prompt: string, fillings: Record<string, string>): string {
  let filled = "";
  let rest = prompt;
  for (let open = rest.indexOf("{"); open >= 0; open = rest.indexOf("{")) {
    filled += rest.slice(0, open);
    const after = rest.slice(open);
    const placeholder = Object.keys(fillings).find((key) => after.startsWith(key));
    if (placeholder !== undefined) {
      filled += fillings[placeholder]!.trimEnd();
      rest = after.slice(placeholder.length);
    } else {
      filled += "{";
      rest = after.slice(1);
    }
  }
  return filled + rest;
}

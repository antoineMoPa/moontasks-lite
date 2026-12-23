// The hours and days a schedule keeps to: `hours: 09:00-17:00` and `days: mon-fri` in its file.
// Pure, so the server and the browser share it. Lite's own: moon does not read these keys yet.

import { WEEKDAYS, type HoursLimit, type Schedule, type ScheduleEvery, type TimeOfDay, type Weekday } from "../board_types.js";

const LAST_MINUTE_OF_DAY = 23 * 60 + 59;
const pad = (value: number) => String(value).padStart(2, "0");
const formatTime = (at: TimeOfDay) => `${pad(at.hour)}:${pad(at.minute)}`;
const countMinutes = (at: TimeOfDay) => at.hour * 60 + at.minute;

/** Only a schedule that runs many times a day keeps to hours: a daily one has its time. */
export function canLimitHours(every: ScheduleEvery): boolean {
  return every === "minute" || every === "hour";
}

/** `weekdays` already says its days. */
export function canLimitDays(every: ScheduleEvery): boolean {
  return every !== "weekdays";
}

/** `9`, `9:30` or `09:30`. */
export function parseHourOrTime(text: string): TimeOfDay | null {
  const match = /^(\d{1,2})(?::(\d{2}))?$/.exec(text.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2] ?? 0);
  return hour < 24 && minute < 60 ? { hour, minute } : null;
}

/** What `from` and `to` typed in the editor say: a blank end is the day's own. */
export function parseTypedHours(from: string, to: string): HoursLimit | null | { error: string } {
  if (!from.trim() && !to.trim()) return null;
  const start = from.trim() ? parseHourOrTime(from) : { hour: 0, minute: 0 };
  if (!start) return { error: `${JSON.stringify(from)} is not a time such as 09:00` };
  const end = to.trim() ? parseHourOrTime(to) : { hour: 23, minute: 59 };
  if (!end) return { error: `${JSON.stringify(to)} is not a time such as 17:00` };
  return { from: start, to: end };
}

/** `09:00-17:00` or `9-17`. */
export function parseHoursLimit(text: string): HoursLimit | null {
  const ends = text.split("-");
  if (ends.length !== 2) return null;
  const from = parseHourOrTime(ends[0]!);
  const to = parseHourOrTime(ends[1]!);
  return from && to ? { from, to } : null;
}

export function formatHoursLimit(hours: HoursLimit): string {
  return `${formatTime(hours.from)}-${formatTime(hours.to)}`;
}

/** Both ends are in. `22:00-06:00` goes over midnight. */
export function isWithinHours(hours: HoursLimit | null, minuteOfDay: number): boolean {
  if (!hours) return true;
  const from = countMinutes(hours.from);
  const to = countMinutes(hours.to);
  return from <= to ? minuteOfDay >= from && minuteOfDay <= to : minuteOfDay >= from || minuteOfDay <= to;
}

/** Whether an hourly schedule's minute ever falls in its hours: `:30` never does in `17:00-17:15`. */
export function doesHourlyEverRun(hours: HoursLimit | null, minutePast: number): boolean {
  for (let minute = minutePast; minute <= LAST_MINUTE_OF_DAY; minute += 60) if (isWithinHours(hours, minute)) return true;
  return false;
}

/** The days in the week's order, each once; null for all seven, which is no limit. */
export function normalizeDays(days: readonly Weekday[]): Weekday[] | null {
  const sorted = WEEKDAYS.filter((day) => days.includes(day));
  return sorted.length === WEEKDAYS.length ? null : sorted;
}

/** `mon-fri`, `mon,wed,fri` or `fri-mon`; null for text that names something else. */
export function parseDaysLimit(text: string): Weekday[] | null {
  const days: Weekday[] = [];
  for (const part of text.toLowerCase().split(",")) {
    const ends = part.split("-").map((word) => WEEKDAYS.indexOf(word.trim() as Weekday));
    if (ends.length > 2 || ends.includes(-1)) return null;
    const first = ends[0]!;
    const last = ends[1] ?? first;
    const count = ((last - first + WEEKDAYS.length) % WEEKDAYS.length) + 1;
    for (let step = 0; step < count; step += 1) days.push(WEEKDAYS[(first + step) % WEEKDAYS.length]!);
  }
  return days;
}

/** `mon-fri`, `mon,wed,fri`: three days or more in a row are written as a range. */
export function formatDaysLimit(days: readonly Weekday[]): string {
  const parts: string[] = [];
  for (let index = 0; index < WEEKDAYS.length; index += 1) {
    if (!days.includes(WEEKDAYS[index]!)) continue;
    const first = index;
    while (index + 1 < WEEKDAYS.length && days.includes(WEEKDAYS[index + 1]!)) index += 1;
    if (index - first >= 2) parts.push(`${WEEKDAYS[first]}-${WEEKDAYS[index]}`);
    else parts.push(...WEEKDAYS.slice(first, index + 1));
  }
  return parts.join(",");
}

/** The days as a pill says them: `weekdays` for `mon-fri`. */
export function describeDays(days: readonly Weekday[]): string {
  const written = formatDaysLimit(days);
  return written === "mon-fri" ? "weekdays" : written;
}

/** A pill's hover, after `every hour`: ` from 09:00 to 17:00 on weekdays`, or nothing. */
export function describeLimits(schedule: Schedule): string {
  const hours = schedule.hours ? ` from ${formatTime(schedule.hours.from)} to ${formatTime(schedule.hours.to)}` : "";
  return `${hours}${schedule.days ? ` on ${describeDays(schedule.days)}` : ""}`;
}

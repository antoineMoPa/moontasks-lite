// When a schedule is due, on this machine's clock. Port of moon's hooks/clock.rs: a schedule
// runs at most once a slot (a day, an hour, a minute). A missed daily one runs as soon as the
// board is open later that day; a day that went by with nothing open is not made up for.

import { WEEKDAYS, type Schedule, type Weekday } from "../board_types.js";
import { isWithinHours } from "./schedule_limits.js";

export interface LocalNow {
  /** `2026-11-12`: what a schedule's claim on a day is named by, and what `{date}` reads. */
  date: string;
  weekday: Weekday;
  minuteOfDay: number;
}

export function readLocalNow(now = new Date()): LocalNow {
  const pad = (value: number) => String(value).padStart(2, "0");
  return {
    date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
    // getDay() counts from Sunday.
    weekday: WEEKDAYS[(now.getDay() + 6) % 7]!,
    minuteOfDay: now.getHours() * 60 + now.getMinutes(),
  };
}

/**
 * The slot a schedule is due in now (`2026-11-12`, `2026-11-12T08`, `2026-11-12T08:30`), or
 * null while it is not due: too early, or outside its hours and days. Whether it already ran in
 * that slot is the claim's to say.
 */
export function findDueSlot(schedule: Schedule, now: LocalNow): string | null {
  if (schedule.days && !schedule.days.includes(now.weekday)) return null;
  const hour = String(Math.floor(now.minuteOfDay / 60)).padStart(2, "0");
  const minute = now.minuteOfDay % 60;
  switch (schedule.every) {
    case "minute":
      return isWithinHours(schedule.hours, now.minuteOfDay) ? `${now.date}T${hour}:${String(minute).padStart(2, "0")}` : null;
    case "hour":
      // The hours hold the time it is set for, not the one it is started at, which can be later.
      return minute >= schedule.at.minute && isWithinHours(schedule.hours, now.minuteOfDay - minute + schedule.at.minute)
        ? `${now.date}T${hour}` : null;
    case "day":
    case "weekdays": {
      const runsToday = schedule.every === "day" || (now.weekday !== "sat" && now.weekday !== "sun");
      return runsToday && now.minuteOfDay >= schedule.at.hour * 60 + schedule.at.minute ? now.date : null;
    }
  }
}

/** The claim on one slot of a schedule, named as moon names it. */
export function nameScheduleClaim(name: string, slot: string): string {
  return `schedule-${name}-${slot.replaceAll(":", "-")}`;
}

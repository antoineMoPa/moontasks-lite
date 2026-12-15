// When a schedule is due, on this machine's clock. Port of moon's hooks/clock.rs: a schedule
// runs at most once a slot (a day, an hour, a minute). A missed daily one runs as soon as the
// board is open later that day; a day that went by with nothing open is not made up for.

import type { Schedule } from "../board_types.js";

export interface LocalNow {
  /** `2026-11-12`: what a schedule's claim on a day is named by, and what `{date}` reads. */
  date: string;
  weekend: boolean;
  minuteOfDay: number;
}

export function readLocalNow(now = new Date()): LocalNow {
  const pad = (value: number) => String(value).padStart(2, "0");
  return {
    date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
    weekend: now.getDay() === 0 || now.getDay() === 6,
    minuteOfDay: now.getHours() * 60 + now.getMinutes(),
  };
}

/**
 * The slot a schedule is due in now (`2026-11-12`, `2026-11-12T08`, `2026-11-12T08:30`), or
 * null while it is not due. Whether it already ran in that slot is the claim's to say.
 */
export function findDueSlot(schedule: Schedule, now: LocalNow): string | null {
  const hour = String(Math.floor(now.minuteOfDay / 60)).padStart(2, "0");
  const minute = now.minuteOfDay % 60;
  switch (schedule.every) {
    case "minute":
      return `${now.date}T${hour}:${String(minute).padStart(2, "0")}`;
    case "hour":
      return minute >= schedule.at.minute ? `${now.date}T${hour}` : null;
    case "day":
    case "weekdays": {
      const runsToday = schedule.every === "day" || !now.weekend;
      return runsToday && now.minuteOfDay >= schedule.at.hour * 60 + schedule.at.minute ? now.date : null;
    }
  }
}

/** The claim on one slot of a schedule, named as moon names it. */
export function nameScheduleClaim(name: string, slot: string): string {
  return `schedule-${name}-${slot.replaceAll(":", "-")}`;
}

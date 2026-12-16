// The project's work log on disk: `.moontasks/work-log.org`, made holding only the marker the
// first time it is opened, then never rewritten here (moon_core's ensure_work_log_file). The
// stamp heading an entry is `date` in the C locale, as classic moon writes it.

import { spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NOW_MARKER, WORK_LOG_REPO_PATH } from "../files/work_log_entry.js";
import { ensureTasksRoot } from "./board_file.js";

const WORK_LOG_FILE_NAME = "work-log.org";
/** `Tue  1 Sep 2026 18:05:04 EDT`: the day padded to two with a space, the zone by name. */
const STAMP_FORMAT = "+%a %e %b %Y %H:%M:%S %Z";

export interface WorkLogOpened {
  path: string;
  stamp: string;
}

/** Make the work log when the project has none, and date the entry about to go in. */
export function openWorkLog(repoPath: string): WorkLogOpened {
  ensureWorkLogFile(repoPath);
  return { path: WORK_LOG_REPO_PATH, stamp: formatWorkLogStamp() };
}

export function ensureWorkLogFile(repoPath: string): string {
  const path = join(ensureTasksRoot(repoPath), WORK_LOG_FILE_NAME);
  if (existsSync(path)) return path;
  try {
    writeFileSync(path, `${NOW_MARKER}\n`, { flag: "wx" });
  } catch (error) {
    // Made by someone else since the look: theirs is kept.
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  return path;
}

/**
 * `date` rather than Intl: the heading names the zone (`EDT`), which Intl only does for a few
 * locales. The C locale keeps the day and month English whatever the shell's language.
 */
export function formatWorkLogStamp(): string {
  const ran = spawnSync("date", [STAMP_FORMAT], { encoding: "utf8", env: { ...process.env, LC_ALL: "C" } });
  if (ran.status !== 0) throw new Error(`\`date\` failed: ${(ran.stderr || ran.error?.message || "").trim()}`);
  return ran.stdout.trim();
}

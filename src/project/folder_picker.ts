// The system's folder picker, for the launch screen's Choose a folder… and New project… (classic
// moon's file_picker PickPurpose::RepoFolder / NewProjectFolder). The page cannot open one, so the
// server, on the same machine, does: AppleScript on macOS, zenity or kdialog on Linux.

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { UserError } from "../store/board_file.js";

export type PickPurpose = "open" | "new";

/** A person can leave a picker open this long. */
const PICK_TIMEOUT_MS = 10 * 60_000;
/** AppleScript's "User canceled." */
const APPLESCRIPT_CANCELED = "-128";

interface PickerCommand {
  file: string;
  args: string[];
}

function quoteAppleScript(text: string): string {
  return `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** The command that asks for a folder starting in `from`, on this platform; null when there is none. */
export function describePickerCommand(purpose: PickPurpose, from: string, platform = process.platform, has = existsSync): PickerCommand | null {
  if (platform === "darwin") {
    const prompt = purpose === "open" ? "Which folder to open the board of:" : "Where the new project goes:";
    const ask = purpose === "open"
      ? `choose folder with prompt ${quoteAppleScript(prompt)} default location POSIX file ${quoteAppleScript(from)}`
      : `choose file name with prompt ${quoteAppleScript(prompt)} default name "new-project" default location POSIX file ${quoteAppleScript(from)}`;
    // Asked of the app in front - the board's window - so the sheet opens over it, not behind.
    return { file: "osascript", args: ["-e", `tell application (path to frontmost application as text) to POSIX path of (${ask})`] };
  }
  if (platform === "linux") {
    const start = from.endsWith("/") ? from : `${from}/`;
    if (has("/usr/bin/zenity")) {
      return { file: "zenity", args: ["--file-selection", "--directory", `--filename=${start}`, ...(purpose === "new" ? ["--save"] : [])] };
    }
    if (has("/usr/bin/kdialog")) {
      return { file: "kdialog", args: purpose === "open" ? ["--getexistingdirectory", start] : ["--getsavefilename", start] };
    }
  }
  return null;
}

/** The folder picked, without its trailing slash; null when the person cancelled. */
export function pickFolder(purpose: PickPurpose, from: string): Promise<string | null> {
  const start = from && existsSync(from) ? from : homedir();
  const command = describePickerCommand(purpose, start);
  if (!command) throw new UserError("this machine has no folder picker (zenity or kdialog on Linux): type the folder's path");
  return new Promise((settle, reject) => {
    execFile(command.file, command.args, { timeout: PICK_TIMEOUT_MS }, (error, stdout, stderr) => {
      const picked = stdout.trim().replace(/\/+$/, "");
      if (!error) return settle(picked || null);
      // Cancel: AppleScript says -128, zenity and kdialog exit 1 with nothing on stdout.
      if (stderr.includes(APPLESCRIPT_CANCELED) || (!picked && error.code === 1)) return settle(null);
      reject(new UserError(`the folder picker failed: ${stderr.trim() || error.message}`));
    });
  });
}

// A decoy shell in JS: a prompt, a line editor and a handful of commands over the decoy repo.
// Everything else says plainly that the demo cannot run it.

import { DECOY_FILES, DECOY_REPO_NAME, listDecoyFolder } from "./decoy_repo.js";
import type { FakeProgram, FakeTerminal } from "./fake_terminals.js";

const GREEN = "\x1b[32m";
const BLUE = "\x1b[34m";
const RED = "\x1b[31m";
const YELLOW = "\x1b[33m";
const DIM = "\x1b[2m";
const BOLD = "\x1b[1m";
const RESET = "\x1b[0m";

const HELP = [
  `${BOLD}decoy shell${RESET} - a made-up repo; nothing here runs on a real machine.`,
  "",
  "  ls [dir]       list files            cat <file>     print a file",
  "  cd <dir>       change folder         pwd            where you are",
  "  git status     what changed          git log        recent commits",
  "  git diff       the change in review  echo <text>    print text",
  "  npm test       run the tests         clear          clear the screen",
  "",
  `Install the real thing: ${YELLOW}npx github:antoineMoPa/moontasks-lite#release${RESET}`,
];

const GIT_LOG = [
  `${YELLOW}4f1c2a9${RESET} feat(search): city autocomplete on the forecast page`,
  `${YELLOW}b83e0d4${RESET} chore: upgrade to Node 22`,
  `${YELLOW}91aa7f3${RESET} feat(server): cache /forecast for 10 minutes`,
  `${YELLOW}2c6d5be${RESET} feat: hourly chart`,
];

const GIT_STATUS = [
  "On branch fix-hourly-timezone",
  "Changes not staged for commit:",
  `\t${RED}modified:   src/web/hourly_chart.js${RESET}`,
  "",
  "Untracked files:",
  `\t${RED}src/web/hourly_chart_tests.js${RESET}`,
];

const GIT_DIFF = [
  `${BOLD}diff --git a/src/web/hourly_chart.js b/src/web/hourly_chart.js${RESET}`,
  `${BLUE}@@ -4,7 +4,8 @@${RESET}`,
  " export function placeHourlyPoints(hours, zone) {",
  "   return hours.map((hour) => ({",
  `${RED}-    label: DateTime.fromSeconds(hour.at).toFormat("HH:mm"),${RESET}`,
  `${GREEN}+    // The provider sends UTC: show each hour in the city's own zone.${RESET}`,
  `${GREEN}+    label: DateTime.fromSeconds(hour.at, { zone }).toFormat("HH:mm"),${RESET}`,
  "     temperature: Math.round(hour.celsius),",
];

const NPM_TEST = [
  `${DIM}> lunar-weather@0.4.2 test${RESET}`,
  `${DIM}> node --test src/**/*_tests.js${RESET}`,
  "",
  `${GREEN}✔${RESET} places hourly points in the city's zone ${DIM}(1.2ms)${RESET}`,
  `${GREEN}✔${RESET} keeps a forecast 10 minutes ${DIM}(0.4ms)${RESET}`,
  `${GREEN}✔${RESET} autocompletes city names ${DIM}(0.9ms)${RESET}`,
  `ℹ tests 3  ${GREEN}pass 3${RESET}  fail 0`,
];

/** Start a decoy shell in `terminal`, at the repo root, or under it at `folder`. */
export function startFakeShell(terminal: FakeTerminal, folder = ""): FakeProgram {
  const shell = new DecoyShell(terminal, folder);
  terminal.attachProgram(shell);
  terminal.writeOutput(`${DIM}Decoy shell: nothing here runs on a real machine. Type ${RESET}help${DIM}.${RESET}\r\n`);
  shell.writePrompt();
  return shell;
}

class DecoyShell implements FakeProgram {
  private line = "";
  private history: string[] = [];
  private historyAt = 0;
  private pendingEscape = "";

  constructor(private terminal: FakeTerminal, private cwd: string) {}

  writePrompt(): void {
    const where = this.cwd ? `~/${DECOY_REPO_NAME}/${this.cwd}` : `~/${DECOY_REPO_NAME}`;
    this.terminal.writeOutput(`${GREEN}you@demo${RESET}:${BLUE}${where}${RESET}$ `);
  }

  handleInput(data: string): void {
    // A reply to a terminal query, not a key: the program ignores it, as bash would.
    if (/^\x1b\[[\d;?]*[cRn]$/.test(data) || data.startsWith("\x1b]")) return;
    for (const char of data) this.handleKey(char);
  }

  private handleKey(char: string): void {
    if (this.pendingEscape || char === "\x1b") {
      this.pendingEscape += char;
      if (this.pendingEscape.length > 1 && /[A-Za-z~]$/.test(this.pendingEscape)) {
        this.handleEscape(this.pendingEscape);
        this.pendingEscape = "";
      }
      return;
    }
    if (char === "\r" || char === "\n") return this.runLine();
    if (char === "\x7f" || char === "\b") {
      if (!this.line) return;
      this.line = [...this.line].slice(0, -1).join("");
      return this.terminal.writeOutput("\b \b");
    }
    if (char === "\x03") {
      this.line = "";
      this.terminal.writeOutput("^C\r\n");
      return this.writePrompt();
    }
    if (char === "\x0c") {
      this.terminal.writeOutput("\x1b[2J\x1b[H");
      this.writePrompt();
      return this.terminal.writeOutput(this.line);
    }
    if (char === "\x15") return this.replaceLine("");
    if (char === "\t") return this.completePath();
    if (char < " ") return;
    this.line += char;
    this.terminal.writeOutput(char);
  }

  private handleEscape(sequence: string): void {
    if (sequence === "\x1b[A" && this.historyAt > 0) {
      this.historyAt -= 1;
      this.replaceLine(this.history[this.historyAt] ?? "");
    } else if (sequence === "\x1b[B" && this.historyAt < this.history.length) {
      this.historyAt += 1;
      this.replaceLine(this.history[this.historyAt] ?? "");
    }
  }

  private replaceLine(next: string): void {
    this.terminal.writeOutput("\b \b".repeat([...this.line].length) + next);
    this.line = next;
  }

  private completePath(): void {
    const words = this.line.split(" ");
    const last = words.pop() ?? "";
    const slash = last.lastIndexOf("/");
    const folder = this.resolvePath(slash < 0 ? "" : last.slice(0, slash));
    const entries = folder === null ? null : listDecoyFolder(folder);
    const matches = (entries ?? []).filter((entry) => entry.startsWith(last.slice(slash + 1)));
    if (matches.length !== 1) return;
    const rest = matches[0]!.slice(last.length - slash - 1);
    this.line += rest;
    this.terminal.writeOutput(rest);
  }

  private runLine(): void {
    const line = this.line.trim();
    this.line = "";
    this.terminal.writeOutput("\r\n");
    if (line) {
      this.history.push(line);
      this.historyAt = this.history.length;
    }
    const lines = line ? this.runCommand(line) : [];
    if (lines === null) return;
    if (lines.length) this.terminal.writeOutput(`${lines.join("\r\n")}\r\n`);
    this.writePrompt();
  }

  /** What a command prints; null when it ends the shell. */
  private runCommand(line: string): string[] | null {
    const [command = "", ...args] = line.split(/\s+/);
    switch (command) {
      case "help": return HELP;
      case "ls": return this.listFolder(args.filter((arg) => !arg.startsWith("-"))[0] ?? "");
      case "cat": return this.printFiles(args);
      case "cd": return this.changeFolder(args[0] ?? "");
      case "pwd": return [`/home/you/${DECOY_REPO_NAME}${this.cwd ? `/${this.cwd}` : ""}`];
      case "echo": return [args.join(" ")];
      case "whoami": return ["you"];
      case "date": return [new Date().toString()];
      case "uname": return ["DecoyOS"];
      case "clear": {
        this.terminal.writeOutput("\x1b[2J\x1b[3J\x1b[H");
        return [];
      }
      case "git": return this.runGit(args[0] ?? "");
      case "npm": return args[0] === "test" || (args[0] === "run" && args[1] === "test") ? NPM_TEST : describeUnavailable(line);
      case "npx": return args[0] === "moontasks-lite" || args[0] === "github:antoineMoPa/moontasks-lite#release" ? ["You are looking at it. Run it in a repo of yours to get the real board."] : describeUnavailable(line);
      case "claude":
      case "codex": return [`Agents start from a card here: press ${BOLD}⌘K${RESET}, type a task, Enter.`];
      case "exit": {
        this.terminal.writeOutput("logout\r\n");
        this.terminal.endTerminal(0);
        return null;
      }
      default: return describeUnavailable(line);
    }
  }

  private runGit(subcommand: string): string[] {
    switch (subcommand) {
      case "status": return GIT_STATUS;
      case "log": return GIT_LOG;
      case "diff": return GIT_DIFF;
      case "branch": return [`* ${GREEN}fix-hourly-timezone${RESET}`, "  main"];
      default: return describeUnavailable(`git ${subcommand}`);
    }
  }

  /** A path typed at the prompt, from the repo root; null when it leaves the repo. */
  private resolvePath(typed: string): string | null {
    const parts = typed.startsWith("/") || typed.startsWith("~") ? [] : this.cwd.split("/").filter(Boolean);
    for (const part of typed.replace(/^~\/?/, "").split("/")) {
      if (!part || part === ".") continue;
      if (part === "..") {
        if (!parts.length) return null;
        parts.pop();
      } else parts.push(part);
    }
    return parts.join("/");
  }

  private listFolder(typed: string): string[] {
    const path = this.resolvePath(typed);
    if (path !== null && DECOY_FILES.has(path)) return [typed];
    const entries = path === null ? null : listDecoyFolder(path);
    if (!entries) return [`ls: ${typed}: No such file or directory`];
    return [entries.map((entry) => (entry.endsWith("/") ? `${BOLD}${BLUE}${entry}${RESET}` : entry)).join("  ")];
  }

  private printFiles(typed: string[]): string[] {
    if (!typed.length) return ["cat: give it a file, e.g. cat README.md"];
    return typed.flatMap((name) => {
      const path = this.resolvePath(name);
      const content = path === null ? undefined : DECOY_FILES.get(path);
      if (content === undefined) return [`cat: ${name}: No such file or directory`];
      return content.replace(/\n$/, "").split("\n");
    });
  }

  private changeFolder(typed: string): string[] {
    const path = this.resolvePath(typed);
    if (path === null || (path && !listDecoyFolder(path))) return [`cd: no such directory: ${typed}`];
    this.cwd = path;
    return [];
  }
}

function describeUnavailable(line: string): string[] {
  return [`${YELLOW}${line}${RESET}: not available in the demo; try ${BOLD}help${RESET}.`];
}

/** One line run from the palette with `!`: what the decoy shell prints for it. */
export function runPaletteShellLine(line: string): Array<{ text: string; err: boolean }> {
  const capture = { output: "" };
  const terminal = { writeOutput: (data: string) => { capture.output += data; }, endTerminal: () => undefined } as unknown as FakeTerminal;
  const shell = new DecoyShell(terminal, "");
  shell.handleInput(`${line}\r`);
  return capture.output
    .replace(/\x1b\[[\d;]*[A-Za-z]/g, "")
    .split("\r\n")
    // The echoed line comes first and the next prompt last.
    .slice(1, -1)
    .map((text) => ({ text, err: text.includes("not available") || text.includes("No such") }));
}

// Decoy agent runs: a scripted session typed out into a fake terminal, then a prompt that
// answers honestly that it is a recording. No model and no command ever runs.

import type { FakeProgram, FakeTerminal } from "./fake_terminals.js";

const DIM = "\x1b[2m";
const BOLD = "\x1b[1m";
const GREEN = "\x1b[32m";
const RED = "\x1b[31m";
const CYAN = "\x1b[36m";
const MAGENTA = "\x1b[35m";
const RESET = "\x1b[0m";

/** One beat of a run: a pause, then text typed out (`typed`) or printed at once. */
export interface ScriptBeat {
  pauseMs: number;
  text: string;
  typed?: boolean;
}

const say = (pauseMs: number, text: string): ScriptBeat => ({ pauseMs, text: `${text}\r\n` });
const step = (pauseMs: number, tool: string, detail: string): ScriptBeat =>
  say(pauseMs, `${MAGENTA}▸${RESET} ${BOLD}${tool}${RESET} ${DIM}${detail}${RESET}`);

function describeHeader(agent: string, prompt: string): ScriptBeat[] {
  return [
    say(0, `${DIM}decoy ${agent} · a recorded run, nothing executes${RESET}`),
    say(200, ""),
    { pauseMs: 400, text: `${CYAN}›${RESET} ${prompt}\r\n\r\n`, typed: true },
  ];
}

/** The run already going on the timezone bug when the page opens. */
export function describeTimezoneFixScript(): ScriptBeat[] {
  return [
    ...describeHeader("claude", "The hourly chart shows UTC times, fix it"),
    say(700, "I'll find where the hourly labels are made."),
    step(900, "search", "toFormat(\"HH:mm\") in src/"),
    say(400, `  ${DIM}src/web/hourly_chart.js:8${RESET}`),
    step(800, "read", "src/web/hourly_chart.js"),
    say(900, "The label ignores `zone`: luxon reads the seconds as the browser's zone."),
    step(1000, "edit", "src/web/hourly_chart.js"),
    say(150, `  ${RED}-    label: DateTime.fromSeconds(hour.at).toFormat("HH:mm"),${RESET}`),
    say(80, `  ${GREEN}+    label: DateTime.fromSeconds(hour.at, { zone }).toFormat("HH:mm"),${RESET}`),
    step(900, "write", "src/web/hourly_chart_tests.js (new, 1 test)"),
    step(900, "run", "npm test"),
    say(1400, `  ${GREEN}✔${RESET} places hourly points in the city's zone`),
    say(120, `  ${DIM}tests 3 · pass 3 · fail 0${RESET}`),
    say(700, ""),
    say(300, `${BOLD}Done.${RESET} Hourly labels now use the city's zone, with a test for Tokyo.`),
    say(200, "I filed a review request: fix(chart): render hourly points in the city's timezone."),
  ];
}

/** A run a quick task starts: the same shape, made of what was typed. */
export function describeQuickTaskScript(agent: string, prompt: string): ScriptBeat[] {
  return [
    ...describeHeader(agent, prompt),
    say(800, "I'll start by reading how the project is laid out."),
    step(700, "read", "README.md"),
    step(600, "list", "src/ (6 files)"),
    say(900, "Here is my plan:"),
    say(250, `  1. find the code this touches`),
    say(150, `  2. make the change, with a test`),
    say(150, `  3. run npm test`),
    step(1200, "search", "src/web, src/server"),
    say(900, `${DIM}(this is where a real agent would edit your files)${RESET}`),
    step(900, "run", "npm test"),
    say(1300, `  ${GREEN}✔${RESET} ${DIM}tests 3 · pass 3 · fail 0${RESET}`),
    say(600, ""),
    say(300, `${BOLD}Waiting for you.${RESET} The card's dot turns amber while I wait.`),
  ];
}

/** Play `script` into `terminal`, then wait at a prompt that answers every line. */
export function startFakeAgent(terminal: FakeTerminal, script: ScriptBeat[]): FakeProgram {
  const agent = new DecoyAgent(terminal);
  terminal.attachProgram(agent);
  void agent.playScript(script);
  return agent;
}

const TYPING_MS = 28;

class DecoyAgent implements FakeProgram {
  private done = false;
  private line = "";

  constructor(private terminal: FakeTerminal) {}

  async playScript(script: ScriptBeat[]): Promise<void> {
    for (const beat of script) {
      await waitFor(beat.pauseMs);
      if (!beat.typed) {
        this.terminal.writeOutput(beat.text);
        continue;
      }
      for (const char of beat.text) {
        this.terminal.writeOutput(char);
        await waitFor(TYPING_MS);
      }
    }
    this.done = true;
    this.writePrompt();
  }

  private writePrompt(): void {
    this.terminal.writeOutput(`\r\n${CYAN}›${RESET} `);
  }

  handleInput(data: string): void {
    if (!this.done || data.startsWith("\x1b")) return;
    for (const char of data) {
      if (char === "\r") {
        const typed = this.line.trim();
        this.line = "";
        this.terminal.writeOutput("\r\n");
        if (typed) this.terminal.writeOutput(`${DIM}This agent is a recording, so it cannot answer. ${RESET}Run ${BOLD}npx github:antoineMoPa/moontasks-lite#release${RESET}${DIM} for real agents.${RESET}\r\n`);
        this.writePrompt();
      } else if (char === "\x7f") {
        if (this.line) {
          this.line = this.line.slice(0, -1);
          this.terminal.writeOutput("\b \b");
        }
      } else if (char >= " ") {
        this.line += char;
        this.terminal.writeOutput(char);
      }
    }
  }
}

function waitFor(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

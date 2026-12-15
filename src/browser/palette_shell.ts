// moon's `! line` (native/palette/shell.rs): what follows `!` runs at the repo's root, its
// output in a box under the palette, which stays open. Enter runs it again. The output goes,
// and the line stops if it still runs, when the box's × is clicked, the line is edited away
// from what ran, or the palette is put away.

import type { ShellRunView } from "../board_types.js";
import { api } from "./api_client.js";
import { createElement, showError } from "./dom_helpers.js";
import { buildShellRow, recordInPaletteHistory } from "./palette_history.js";
import type { PaletteSection } from "./palette_rows.js";

/** What it says with nothing after the `!`. */
const TYPE_A_LINE = "type a line of shell";
const POLL_MS = 150;

/** The line of shell a query is, if it starts with `!`: what follows, trimmed. Null where the project turns it off. */
export function readShellLine(query: string, shellOn: boolean): string | null {
  if (!shellOn) return null;
  const typed = query.trimStart();
  return typed.startsWith("!") ? typed.slice(1).trim() : null;
}

/** The list while a line of shell is typed: the line alone, which Enter runs under the palette. */
export function buildShellSection(line: string, runShellLine: () => void): PaletteSection {
  const row = { ...buildShellRow(line), description: line ? "" : TYPE_A_LINE, staysOpen: true, run: runShellLine };
  return { kind: "commands", header: null, rows: [row], keepsEnd: false };
}

/** The box under the palette with what the line printed, and its × to throw it away. */
export class ShellOutputBox {
  readonly element = createElement("div", { class: "palette-output hidden" });
  private run: ShellRunView | null = null;
  private timer: number | undefined;
  private generation = 0;

  /** Run `line` in place of whatever ran before, and keep it in the history. */
  startLine(line: string): void {
    if (!line) return;
    this.throwAway();
    const generation = ++this.generation;
    recordInPaletteHistory({ kind: "shell", line });
    api.startShellLine(line).then(
      (run) => {
        if (generation !== this.generation) {
          void api.stopShellRun(run.id).catch(() => undefined);
          return;
        }
        this.run = run;
        this.renderOutput();
        this.pollOutput(generation);
      },
      (error: unknown) => showError(error),
    );
  }

  /** Throw the output away once the line typed is no longer the one that ran. */
  followTypedLine(typed: string | null): void {
    if (this.run && this.run.line !== typed) this.throwAway();
  }

  /** Stop the line if it still runs, and close the box. */
  throwAway(): void {
    this.generation += 1;
    window.clearTimeout(this.timer);
    if (this.run?.busy) void api.stopShellRun(this.run.id).catch(() => undefined);
    this.run = null;
    this.element.classList.add("hidden");
    this.element.replaceChildren();
  }

  private pollOutput(generation: number): void {
    this.timer = window.setTimeout(() => {
      if (!this.run || generation !== this.generation) return;
      api.readShellRun(this.run.id).then(
        (run) => {
          if (generation !== this.generation) return;
          this.run = run;
          this.renderOutput();
          if (run.busy) this.pollOutput(generation);
        },
        () => undefined,
      );
    }, POLL_MS);
  }

  /** A bar naming what ran, a spinner while it runs and a ×, over its lines, kept on the newest. */
  private renderOutput(): void {
    const run = this.run;
    if (!run) return;
    const close = createElement("button", { class: "palette-output-close", title: "Close" }, "×");
    close.addEventListener("pointerdown", (event) => event.preventDefault());
    close.addEventListener("click", () => this.throwAway());
    const bar = createElement(
      "div",
      { class: "palette-output-bar" },
      createElement("span", { class: "palette-output-title" }, `$ ${run.line}`),
      ...(run.busy ? [createElement("span", { class: "palette-output-spinner" })] : []),
      close,
    );
    const lines = createElement(
      "div",
      { class: "palette-output-lines" },
      ...run.lines.map((line) => createElement("div", { class: `palette-output-line${line.err ? " err" : ""}` }, line.text || " ")),
    );
    this.element.replaceChildren(bar, lines);
    this.element.classList.remove("hidden");
    lines.scrollTop = lines.scrollHeight;
  }
}

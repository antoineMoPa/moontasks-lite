// The demo's PTYs: each a buffer of output and a program in JS that answers the input. Nothing
// here reaches a real machine. A page that opens /pty/:id gets the buffer, then live output.

import type { TerminalServerMessage } from "../../../src/board_types.js";

/** What runs inside a fake terminal: it reads keys and writes to the terminal. */
export interface FakeProgram {
  handleInput(data: string): void;
  handleResize?(cols: number, rows: number): void;
}

type Listener = (message: TerminalServerMessage) => void;

/** Kept so a reopened tab gets its screen back, as the real server keeps 256 KB. */
const KEPT_OUTPUT_CHARS = 64_000;

export class FakeTerminal {
  private output = "";
  private listeners = new Set<Listener>();
  private program: FakeProgram | null = null;
  lastOutputAtMs = Date.now();
  exitCode: number | null = null;
  cols = 100;
  rows = 30;

  constructor(readonly id: string) {}

  attachProgram(program: FakeProgram): void {
    this.program = program;
  }

  writeOutput(data: string): void {
    if (this.exitCode !== null) return;
    this.output = (this.output + data).slice(-KEPT_OUTPUT_CHARS);
    this.lastOutputAtMs = Date.now();
    for (const listener of this.listeners) listener({ type: "output", data });
  }

  endTerminal(exitCode: number): void {
    if (this.exitCode !== null) return;
    this.exitCode = exitCode;
    for (const listener of this.listeners) listener({ type: "exit", exitCode });
  }

  readKeptOutput(): string {
    return this.output;
  }

  subscribeToOutput(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  receiveInput(data: string): void {
    if (this.exitCode === null) this.program?.handleInput(data);
  }

  resizeTerminal(cols: number, rows: number): void {
    this.cols = cols;
    this.rows = rows;
    this.program?.handleResize?.(cols, rows);
  }
}

const terminals = new Map<string, FakeTerminal>();
let terminalCount = 0;

export function createFakeTerminal(): FakeTerminal {
  terminalCount += 1;
  const terminal = new FakeTerminal(`demo-term-${terminalCount}`);
  terminals.set(terminal.id, terminal);
  return terminal;
}

export function findFakeTerminal(id: string): FakeTerminal | null {
  return terminals.get(id) ?? null;
}

export function stopFakeTerminal(id: string): void {
  terminals.get(id)?.endTerminal(130);
}

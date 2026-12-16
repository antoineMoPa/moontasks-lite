import assert from "node:assert/strict";
import { test } from "node:test";
import { renderTerminalText } from "./terminal_text.js";

test("plain output keeps its lines, colors and titles dropped", () => {
  assert.equal(renderTerminalText("\x1b[1mbold\x1b[0m\r\n\x1b]0;title\x07done\r\n", 80, 24), "bold\ndone");
});

test("words placed by column moves keep their spaces, rows split", () => {
  // As Claude Code draws: CSI G between words, \r\r\n between rows.
  assert.equal(renderTerminalText("\x1b[2GHi!\r\r\n\x1b[2GReady\x1b[8Gto\x1b[11Ghelp.\r\r\n", 80, 24), " Hi!\n Ready to help.");
});

test("a redrawn status row keeps only its last drawing", () => {
  assert.equal(renderTerminalText("task\r\nthinking 1s\r\x1b[Kthinking 2s\r\x1b[2Kdone in 2s", 80, 24), "task\ndone in 2s");
});

test("cursor up and erase down redraw a region in place", () => {
  assert.equal(renderTerminalText("a\r\nold 1\r\nold 2\r\n\x1b[2A\x1b[Jnew\r\n", 80, 24), "a\nnew");
});

test("a long row wraps back into one line", () => {
  assert.equal(renderTerminalText("abcdefgh\r\nnext", 4, 10), "abcdefgh\nnext");
});

test("a clear keeps the screen in the scrollback; a scrollback clear drops it for the redraw", () => {
  assert.equal(renderTerminalText("first\r\n\x1b[2J\x1b[Hsecond", 80, 24), "first\nsecond");
  assert.equal(renderTerminalText("first\r\n\x1b[2J\x1b[3J\x1b[Hsecond", 80, 24), "second");
});

test("absolute positions count from the visible screen, not the scrollback", () => {
  const scrolled = Array.from({ length: 5 }, (_, i) => `line ${i}`).join("\r\n");
  assert.equal(renderTerminalText(`${scrolled}\x1b[1;1Htop`, 80, 3), "line 0\nline 1\ntope 2\nline 3\nline 4");
});

// Which words of a replaced line changed, as moon's review/diff.rs finds them: a removed line
// and the added line right under it are split into words, and what is not in their longest
// common subsequence is marked. Whitespace alone is never marked.

import type { DiffLine } from "../../board_types.js";

/** Past this many tokens the quadratic table is not worth it; the line-level colour shows. */
const MAX_WORD_DIFF_TOKENS = 400;

/** A changed run of a line's text: [start, end) in characters. */
export type ChangedRange = [number, number];

/** The changed ranges of every line of a hunk, by index: only paired removed/added lines get one. */
export function findChangedWordsOfHunk(lines: DiffLine[]): Map<number, ChangedRange[]> {
  const ranges = new Map<number, ChangedRange[]>();
  for (let index = 0; index + 1 < lines.length; index++) {
    if (lines[index]!.kind !== "del" || lines[index + 1]!.kind !== "add") continue;
    const [oldRanges, newRanges] = findChangedWords(lines[index]!.text, lines[index + 1]!.text);
    ranges.set(index, oldRanges);
    ranges.set(index + 1, newRanges);
  }
  return ranges;
}

export function findChangedWords(oldLine: string, newLine: string): [ChangedRange[], ChangedRange[]] {
  const oldTokens = splitLineIntoTokens(oldLine);
  const newTokens = splitLineIntoTokens(newLine);
  if (oldTokens.length > MAX_WORD_DIFF_TOKENS || newTokens.length > MAX_WORD_DIFF_TOKENS) return [[], []];
  const [oldChanged, newChanged] = findTokensOutsideCommonSubsequence(oldTokens, newTokens);
  return [mergeChangedTokens(oldTokens, oldChanged), mergeChangedTokens(newTokens, newChanged)];
}

/** Words (letters, digits, `_`), runs of whitespace, and every other character on its own. */
function splitLineIntoTokens(line: string): string[] {
  return line.match(/[\p{L}\p{N}_]+|\s+|./gsu) ?? [];
}

function findTokensOutsideCommonSubsequence(oldTokens: string[], newTokens: string[]): [boolean[], boolean[]] {
  const cols = newTokens.length + 1;
  const lengths = new Uint32Array((oldTokens.length + 1) * cols);
  for (let o = oldTokens.length - 1; o >= 0; o--) {
    for (let n = newTokens.length - 1; n >= 0; n--) {
      lengths[o * cols + n] = oldTokens[o] === newTokens[n]
        ? lengths[(o + 1) * cols + n + 1]! + 1
        : Math.max(lengths[(o + 1) * cols + n]!, lengths[o * cols + n + 1]!);
    }
  }
  const oldChanged = oldTokens.map(() => true);
  const newChanged = newTokens.map(() => true);
  let o = 0;
  let n = 0;
  while (o < oldTokens.length && n < newTokens.length) {
    if (oldTokens[o] === newTokens[n]) {
      oldChanged[o++] = false;
      newChanged[n++] = false;
    } else if (lengths[(o + 1) * cols + n]! >= lengths[o * cols + n + 1]!) o++;
    else n++;
  }
  return [oldChanged, newChanged];
}

function mergeChangedTokens(tokens: string[], changed: boolean[]): ChangedRange[] {
  const ranges: ChangedRange[] = [];
  let at = 0;
  tokens.forEach((token, index) => {
    const end = at + token.length;
    if (changed[index] && token.trim()) {
      const last = ranges[ranges.length - 1];
      if (last && last[1] === at) last[1] = end;
      else ranges.push([at, end]);
    }
    at = end;
  });
  return ranges;
}

/** Wrap the changed ranges of an already highlighted line in `.w`, splitting its text nodes. */
export function markChangedWords(code: HTMLElement, ranges: ChangedRange[]): void {
  if (!ranges.length) return;
  const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  while (walker.nextNode()) texts.push(walker.currentNode as Text);
  let at = 0;
  for (const text of texts) {
    const start = at;
    const end = at + text.data.length;
    at = end;
    const cuts = ranges
      .filter(([from, to]) => from < end && to > start)
      .map(([from, to]) => [Math.max(from, start) - start, Math.min(to, end) - start] as const);
    for (const [from, to] of cuts.reverse()) {
      const middle = text.splitText(from);
      middle.splitText(to - from);
      const mark = document.createElement("span");
      mark.className = "w";
      middle.replaceWith(mark);
      mark.append(middle);
    }
  }
}

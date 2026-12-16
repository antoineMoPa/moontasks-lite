// A text folded to the pixel rows of its minimap, as classic moon does it
// (egui_moon_editor/src/minimap.rs): nothing is laid out, a line is only where its ink starts and ends.

/** The tallest a line is drawn: a short file is not stretched, only a long one is squeezed. */
const LINE_HEIGHT_PX = 2;

/** How wide a character is drawn. */
export const CHAR_WIDTH_PX = 0.8;

/** Where a line's ink starts and ends, in characters. Nothing is drawn when they are equal. */
export interface MinimapSpan {
  start: number;
  end: number;
}

/** A line's ink, from its indent to its last character, capped at what the map has room for. */
export function measureLineSpan(line: string, maxChars: number): MinimapSpan {
  const end = line.trimEnd().length;
  if (end === 0) return { start: 0, end: 0 };
  const start = line.length - line.trimStart().length;
  return { start: Math.min(start, maxChars), end: Math.min(end, maxChars) };
}

/** Pixels of map to a pixel of text. */
export function computeMinimapScale(lineCount: number, rowHeight: number, mapHeight: number): number {
  return Math.min(LINE_HEIGHT_PX / rowHeight, mapHeight / (Math.max(lineCount, 1) * rowHeight));
}

/** One span per pixel row; a row several lines land on spans from the leftmost start to the furthest end. */
export function foldLinesToRows(lines: MinimapSpan[], rowHeight: number, mapHeight: number): MinimapSpan[] {
  const scale = computeMinimapScale(lines.length, rowHeight, mapHeight);
  const rowCount = Math.min(Math.ceil(lines.length * rowHeight * scale), Math.ceil(mapHeight));
  const rows: MinimapSpan[] = Array.from({ length: rowCount }, () => ({ start: 0, end: 0 }));
  lines.forEach((line, index) => {
    if (line.end <= line.start) return;
    const row = rows[Math.floor(index * rowHeight * scale)];
    if (!row) return;
    row.start = row.end === 0 ? line.start : Math.min(row.start, line.start);
    row.end = Math.max(row.end, line.end);
  });
  return rows;
}

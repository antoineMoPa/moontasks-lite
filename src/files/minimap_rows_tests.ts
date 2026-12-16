import assert from "node:assert/strict";
import { test } from "node:test";
import { computeMinimapScale, foldLinesToRows, measureLineSpan } from "./minimap_rows.js";

test("a line is its indent to its last character", () => {
  assert.deepEqual(measureLineSpan("    let x = 1;  ", 100), { start: 4, end: 14 });
  assert.equal(measureLineSpan("   ", 100).end, 0);
  assert.equal(measureLineSpan("x".repeat(500), 100).end, 100);
});

test("a long file is squeezed into the rows the map has", () => {
  const rows = foldLinesToRows(Array.from({ length: 1000 }, () => ({ start: 2, end: 10 })), 16, 100);
  assert.equal(rows.length, 100);
  assert.ok(rows.every((row) => row.start === 2 && row.end === 10));
});

test("a short file takes two rows a line, the second left as the gap", () => {
  const rows = foldLinesToRows([{ start: 0, end: 5 }, { start: 0, end: 0 }, { start: 1, end: 3 }], 16, 100);
  assert.deepEqual(rows.map((row) => row.end), [5, 0, 0, 0, 3, 0]);
  assert.equal(rows[4]!.start, 1);
  assert.equal(computeMinimapScale(3, 16, 100), 2 / 16);
});

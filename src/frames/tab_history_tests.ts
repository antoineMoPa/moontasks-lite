// Closing a tab lands on the tab seen before it. Outside src/browser, whose tests are not compiled.

import assert from "node:assert/strict";
import { test } from "node:test";
import { FramesLayout, type Id } from "../browser/frames/frames_layout.js";
import { TAB_HISTORY_LIMIT, TabHistory } from "../browser/frames/tab_history.js";

function createLayoutWithTabs(count: number): { layout: FramesLayout<string>; frame: Id; tabs: Id[] } {
  const layout = new FramesLayout<string>();
  const frame = layout.activeFrame;
  const tabs = Array.from({ length: count }, (_, index) => layout.addPane(frame, `tab ${index}`));
  return { layout, frame, tabs };
}

function readFrontPane(layout: FramesLayout<string>): Id | null {
  return layout.frames.get(layout.activeFrame)!.activePane;
}

test("closing tabs walks back through the ones visited, not their neighbours", () => {
  const { layout, tabs } = createLayoutWithTabs(5);
  for (const at of [3, 0, 2]) layout.focusPane(tabs[at]!);
  layout.closePane(tabs[2]!);
  assert.equal(readFrontPane(layout), tabs[0]);
  layout.closePane(tabs[0]!);
  assert.equal(readFrontPane(layout), tabs[3]);
});

test("a tab closed in the background keeps the front one, and is never landed on", () => {
  const { layout, tabs } = createLayoutWithTabs(4);
  for (const at of [0, 1, 3]) layout.focusPane(tabs[at]!);
  layout.closePane(tabs[1]!);
  assert.equal(readFrontPane(layout), tabs[3]);
  layout.closePane(tabs[3]!);
  assert.equal(readFrontPane(layout), tabs[0]);
});

test("a close stays in its frame while the frame has tabs", () => {
  const { layout, frame, tabs } = createLayoutWithTabs(1);
  const first = layout.addPaneBeside(frame, "right", "first");
  const side = layout.findFrameOfPane(first)!;
  layout.addPane(side, "second");
  layout.focusPane(first);
  layout.focusPane(tabs[0]!);
  const opened = layout.addPane(side, "opened from the board");
  layout.closePane(opened);
  assert.equal(readFrontPane(layout), first);
});

test("a frame closed with its last tab gives the focus to the frame visited before it", () => {
  const { layout, frame, tabs } = createLayoutWithTabs(1);
  const middle = layout.addPaneBeside(frame, "right", "middle");
  const right = layout.addPaneAgainstEdge("right", 0.3, "right");
  layout.focusPane(tabs[0]!);
  layout.focusPane(middle);
  layout.focusPane(right);
  layout.closePane(right);
  assert.equal(readFrontPane(layout), middle);
});

test("a tab dragged to another frame leaves the one visited before it in front", () => {
  const { layout, frame, tabs } = createLayoutWithTabs(4);
  layout.focusPane(tabs[0]!);
  layout.focusPane(tabs[2]!);
  layout.movePaneToFrame(tabs[2]!, frame, "right", null);
  assert.equal(layout.frames.get(frame)!.activePane, tabs[0]);
  assert.equal(readFrontPane(layout), tabs[2]);
});

test("the history keeps the last 32 tabs visited, each once", () => {
  const history = new TabHistory();
  for (let pane = 0; pane <= TAB_HISTORY_LIMIT; pane++) history.recordVisit(pane);
  assert.equal(history.findLastVisited([0]), null);
  assert.equal(history.findLastVisited([1]), 1);
  history.recordVisit(1);
  assert.equal(history.findLastVisited([2]), 2, "a second visit takes no second place");
  assert.equal(history.findLastVisited([1, 2, TAB_HISTORY_LIMIT]), 1);
});

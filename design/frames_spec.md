# egui_frames spec (for the moontasks-lite port) - Mock: `frames_mock.html`. Source: `crates/egui_frames/src/` (style.rs `S`, layout.rs `L`, frames.rs `F`), moon `src/native/` (theme.rs `T`, workspace.rs `W`).
## Tokens (dark palette, T:262-289; mapping T:411-430)
| CSS var | FramesStyle field <- Palette | Value |
|---|---|---|
| `--bg` | background <- bg | #10141c |
| `--frame-fill` | frame_fill <- panel | #171d27 |
| `--border` | border <- line | #303b4b |
| `--active-border`, `--accent` | active_border, accent <- accent | #ee8d68 |
| `--tab-fill` | tab_fill <- control_bg (hovered tab) | #121822 |
| `--active-tab-fill` | active_tab_fill <- control_active_bg | #202938 |
| `--text` / `--inactive-text` | text / inactive_text <- ink / muted | #edf3fb / #a9b6c4 |
| `--close-hover` | close_hover <- warn | #ff8d83 |
## Measurements
| Item | px | Source |
|---|---|---|
| tab height / close size | 18 / 12 (crate default 24 / 14) | T:424-427, S:70-75 |
| font | 12 (SMALL_SIZE 11 + 1) | T:423 |
| tab margin / gap | 4 / 3 | S:76-79 |
| divider thickness (hit area) | 5; hover bar is 2 wide, accent, radius 1 | S:80, F:473-500 |
| frame radius / border / tab radius | 6 / 1 inside / 4 | S:81, S:94, F:918+ |
| strip height | 1 + 4*2 + 18 = 27, 1px rule below | S:87-89, F:529 |
| pane body inset | 2 (border + 1) | F:1218 |
| text inset 8, close gap 5, close inset 4, marker 11 | | F:170-177 |
| max tab title width | 170, guaranteed; titles grow while the strip has room | S:35, F:761 |
| "+" button / workspace top inset | circle of tab height at strip end / 4 (mock 8) | F:1190, W:30 |
## Look
- Active frame: accent border, drawn only when frames > 1 (F:529-545).
- Selected tab: `active-tab-fill` + `text`. Others: transparent + `inactive-text`; hover `tab-fill`.
- Close mark: thin drawn "x", shown on hover or selected tab; turns `close-hover` under the pointer (F:1527).
- Dragged tab: rides the pointer in `active-tab-fill` with a 1px accent outline; its slot stays as a 1px `border` outline (F:842-905).
- First frame's strip has window-control room at left, theme switch at right (panes.rs:717-724).
## Interactions and rules
- **Split by drop.** Tab index = other tabs with centre left of the pointer (F:1306). Tab strip = join tabs. Body edge bands = split that side. Left/right band 22% of frame width, top/bottom band 38% of body height; nearest band wins; deeper inside = join tabs (F:1490-1525, F:156-163).
- **Hint.** Frame split: half the frame on that side, shrunk 3, radius 5, accent fill at 18%, 1.5px accent stroke. Joining tabs draws no hint: neighbours slide aside and leave a gap (F:1393-1432).
- **Workspace edge.** Within 34px of the outer edge and with 2+ frames: new full-width column or row, hint covers 30% of the workspace. A tab strip beats this band (F:1274-1303, F:1369).
- **Share.** Edge drop takes 0.35 (clamped 0.1-0.9) and the existing siblings scale by 0.65 if the root runs the same direction; else root wraps in a new split (L:397-449).
- **Insert beside** (L:641-707): a same-direction parent gets a sibling and the target halves; otherwise the leaf becomes a 50/50 split.
- **Drag threshold.** Click focuses the tab and frame. A drag starts past egui's slop (about 6px). Releasing outside every frame cancels (F:1435-1488).
- **Move.** Same frame: reorder. Other frame: close, then put (keeps the pane id). A lone tab dropped on its own edge does nothing; a lone pane moved to the edge of a 1-frame workspace does nothing (L:510-561).
- **Divider drag.** Trades share only between its two neighbours: `delta / (size - 5*gaps)`. Every share clamps to >= 0.1, then rescales to sum 1 (F:473-527, L:563, L:709-748).
- **Close.** Close mark, middle click, or right-click menu ("close tab", "close other tabs"). The frame empties -> removed from the tree; a split left with 1 child collapses into it; sizes rescale (L:599-639).
- **Last frame stays** when empty (drop target), showing muted "⌘K to execute a command" (L:464-489, panes.rs:691).
- **Focus on close.** Active tab closes: the frame's last visited tab becomes active (`tab_history.ts`, 32 kept), else the tab that slid into its place, else the one before. Frame removed: the frame of the last visited tab becomes active, else the first in layout order. The history is lite's own; the rest is L:464-478, L:580-590.
- **Focus on open/move.** The pane becomes front tab and its frame active (L:368-381). A press anywhere in a frame activates it (F:600-625).
- **"+" (new tab).** Moon opens a shell: a 35% right column only while the workspace is one frame and both halves stay >= 320px; otherwise another tab in that frame (W:218-231, W:28). The mock's tab-menu "split right/down" is not in moon (it splits by drag and `Beside{frame, side}`, W:339).
## Data model
```ts
type Id = number;  // one counter for frames and panes, never reused (id.rs)
type Direction = "row" | "column";                 // row = children side by side
type DropSide = "tabs" | "left" | "right" | "top" | "bottom";
type LayoutNode =
  | { kind: "frame"; frame: Id }
  | { kind: "split"; direction: Direction; children: LayoutNode[]; sizes: number[] }; // sum(sizes) = 1
interface Frame { id: Id; panes: Id[]; activePane: Id | null }
interface Layout<P> {
  root: LayoutNode; frames: Map<Id, Frame>; panes: Map<Id, P>; activeFrame: Id; nextId: Id;
} // invariants: >= 1 frame; no empty frame except the last; no split with < 2 children
```
Port: `addPane`, `addPaneBeside`, `addPaneAgainstEdge`, `closePane`, `movePaneToFrame`, `movePaneAgainstEdge`, `setSplitSizes`, `focusPane`. Not ported: tab slide animation (F:167), title width sharing, light theme, `only_front_tab`.

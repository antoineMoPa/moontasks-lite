# moon review: spec (dark theme)
Paths relative to `src/native/` unless noted. Mock: `moon_review_mock.html` (tokens at top of its `<style>`).

## Tokens (`theme.rs` `dark()`, l.262-325)
| CSS var | theme.rs field | value |
|---|---|---|
| `--bg` `--panel` `--code-bg` | bg, panel, code_bg | #10141c #171d27 #0d121a |
| `--ink` `--muted` `--line` | ink, muted, line | #edf3fb #a9b6c4 #303b4b |
| `--accent` `--accent-2` `--warn` | accent, accent_2, warn | #ee8d68 #7ed0c2 #ff8d83 |
| `--control-bg` `--control-active-bg` | control_bg, control_active_bg (hover too) | #121822 #202938 |
| `--composer-bg` `--batch-bg` | composer_bg, batch_bg | #1b2330 #202938 |
| `--diff-added-bg` `--diff-removed-bg` | diff_added_bg, diff_removed_bg | #72d89c@31/255, #ff8b82@31 |
| `--diff-gutter-bg/-line` | diff_gutter_bg, diff_gutter_line | #edf3fb@11, @20 |
| `--line-target-bg` | line_target_bg (selected span) | #ee8d68@41 |
| `--inline-comment-bg/-border` | inline_comment_bg, _border | #ee8d68@31, @112 |
| `--added-word-bg` `--removed-word-bg` | added_word_bg, removed_word_bg | #00d26e@61, #ff5a50@61 |
| `--added` `--removed` | added, removed | #72d89c #ff8b82 |
| `--staged` `--unstaged` `--partial` | staged, unstaged, partial (file dots) | #78d09a #ff897b #e7bd58 |
| `--syn-*` | `SyntaxInks` (keyword/kind/function/constant/number/string/comment) | l.312-324 |
- Sizes: code 12, UI 13, small 11 (`theme.rs:489-491`); small-1 = 10 for labels/meta. Radius 4, menu 6 (`theme.rs:594-604`).
- Spacing: item 6x4, button padding 7x3, interact height 20 (`theme.rs:606-609`). Code font Hack, UI font egui default.
- Minimap inks: `minimap_ink` = muted x0.8, `minimap_slider_ink` = muted x0.25 (`crates/egui_moon_editor/src/style.rs:255-257`).

## Layout
| Part | Measure | Ref |
|---|---|---|
| Header | top panel, padding 8x5, `header_bg`; repo (strong) - branch (muted) - review label (accent); right: `[commit]`, batch send | `review/mod.rs:134-139`, `review/header.rs:46-110` |
| Sidebar | left panel, 270 default, 180-520 resizable, fill `panel`, padding 8x6; only beside diff if pane >= 640 | `review/mod.rs:146-153,195` |
| File row | 20 high, 4 gap, 6px dot at x+6, name at x+15, counts right: `+n` `-n` then `staged/hunks` (10px) | `review/sidebar.rs:21,221-300` |
| Dir label | 10px muted above its files (a flat list grouped by folder, not a nested tree) | `review/sidebar.rs:136-148` |
| Sections | FILES, COMMITS, HISTORY: 10px uppercase muted, 1px `line` divider between | `widgets.rs:291-316` |
| Diff pane | `bg`, padding 8x6; card margin 2, 1px border (`accent` if active hunk, else `line`), square corners, 1px inner margin | `review/hunks/mod.rs:510-526` |
| Hunk toolbar | `control_bg`, padding 7x3: `[stage hunk]` `[discard hunk]` (warn), then mono 11px `@@` header + `+n -n` | `review/hunks/actions.rs:19-72` |
| Row | 15 high + 4 spacing = 19 pitch; mono 12; gutter 74 (old num right at 32, new right at ~68; 38 and one number under 480px) | `review/hunks/mod.rs:40-86`, `hunks/lines.rs:484-515` |
| Minimap | right panel 90 wide, fill `bg`, no separator; only if pane >= 900 and hunks exist | `review/mod.rs:162-177`, `review/minimap.rs:36` |

## Interactions
- **Select file:** click a sidebar row scrolls the diff to the file's first hunk; no persistent selected state (the mock's lit row is the hover fill). Dot click stages/unstages the file; cmd-click opens it; right click menu. `sidebar.rs:380-399,274-283`
- **Minimap:** an in-progress press or drag on the strip sets scroll so the pointed row is centered (`y/scale - viewport/2`); scale = min(2px / row pitch, strip / content). Dim 0.45 until hover (0.15s fade), slider x1.6 when lit. A card = a band; +/- lines = 2px bars 0.8px per char; comments = accent bands. `egui_moon_editor/src/minimap.rs:23-32,104-113,133,158-189`, `review/minimap.rs:262-330`
- **Select lines:** click = whole line; drag sweeps lines; shift-click grows to a range; double click = word, triple = line. A 19x13 accent speech bubble appears after the selection end. Selection = `line_target_bg` + 2.5px accent bar. `hunks/lines.rs:315-440,245-260`, `hunks/comments.rs:25-100`
- **Add comment:** click bubble -> composer under the hunk (reopening the same selection refocuses). `hunks/actions.rs:381-415`
- **Composer:** meta `path @@ header - N lines`, 3-row input ("what should change here?"), then agent select, send, `hold for batch`, `cancel` (confirm `[discard the comment]` if text typed). `hunks/comments.rs:242-420`
- **Edit/remove:** no edit. A comment shows `resolve` and `delete` (warn); delete rewrites the hunk's comment value without it; `cancel`/`log` appear while a run is active. `hunks/comments.rs:105-235`
- **Target agent:** select (112 wide) lists "this task" (running agents, `name - running|needs you`) then "new agent" (installed CLIs, missing ones disabled). Default = first running agent, else a new run. Send label: ``send to `name` `` / `new <agent> run` / `save`. `review/header.rs:196-260`, `review/running_agents.rs:11-25,34-80`, `hunks/comments.rs:355-385`
- **Held comments:** `hold for batch` keeps back; header shows `send N to <agent>`, which sends all in one message. `review/header.rs:135-190`
- **Keys:** cmd+return sends from the composer; esc cancels an empty composer (`hunks/comments.rs:328-340`); `s` advance hunk, `u` reverse hunk, when not typing (`bindings.rs:296-304`); cmd+F find (`bindings.rs:213`); `[stage hunk]` hover says "(s)".

## Message sent to a running agent (pasted into its shell)
```
Review comment on {repo_path}
--- a/{file}
+++ b/{file}
@@ -{old_start,count} +{new_start,count} @@{section}
{selected lines + up to 3 context lines, with +/-/space prefix}

{comment text}
```
- Built by `crates/moon_core/src/comments/to_running_agent.rs:36-41`; excerpt by `hunks/excerpt.rs:14-63` (3 context lines, `CONTEXT_LINES`); a missing patch is an error (`:60`).
- Held comments: same blocks joined with a blank line, one paste (`to_running_agent.rs:119-141`). Card then reads ``Waiting for `name`.`` -> ``Told `name`.`` (`:46,195`).
- Fresh agent instead gets `Moon Review note ... Please fix this code issue.` with Repository / File / Hunk / Selected code / Issue (`crates/moon_core/src/agent.rs:42-60`); batches use `Moon Review batch` (`:63-85`).

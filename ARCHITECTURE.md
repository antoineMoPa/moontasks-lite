# moontasks-lite architecture

- Server routes calls to Store and Agents.
- Watcher tells pages when the board changes.
- Browser draws the board.
- The `.moontasks/` folder on disk holds all state, and moon shares it.

## Ownership

- **Server** (`src/server/`): CLI, repo lookup, HTTP API, WebSockets, access token, static files.
- **Store** (`src/store/`): `.moontasks/` on disk: `board.json`, task folders, `metadata.json`,
  `notes.md`, reviews. Only Store reads or writes these files.
- **Watcher** (`src/watcher/`): watches `.moontasks/` and signals each settled change.
- **Agents** (`src/agents/`): PTYs, agent commands, briefs and `llms/` docs, run records.
- **Hooks** (`src/hooks/`): moon's column hooks and schedules: `.moontasks/hooks/` files, the
  2 s runner, claims, `hooks.log`. Browser side in `src/browser/hooks/`.
- **MCP** (`src/mcp/`): `moontasks-lite mcp`, moon's MCP server on stdio: the same 10 tools and
  skill. Claude and codex runs get it through `--mcp-config` / `-c mcp_servers.moon=...`. Agent
  tools reach agents through the wire's `agent` functions (instance sockets).
- **Wire** (`src/wire/`): moon's wire. `messageboard.txt` posts, handles, `wire` and `agent`
  commands, the instance socket, told lines. Browser side in `src/browser/wire/`.
- **Project** (`src/project/`): moon's project settings. `<repo>/.moontasks.json` targets (build,
  run), `workspace_colors` in `~/.moontasks/settings.json` (other fields kept), and the one Build
  terminal the Project menu types into. Browser side: `src/browser/menu/` (moon's in-window menu
  bar) and `src/browser/project/` (settings pane, workspace color paint).
  Project › Switch Project… shows moon's launch screen (recent projects from moon's
  `recent_projects` in settings.json) and sends the window to the other repo's board: the lite
  server already serving it (asked for its URL over its socket, `board_url`), or one started
  detached (`--no-open`, log in `~/.moontasks/lite-servers.log`). The old server keeps serving.
  Each server's token cookie is named after its port, so both stay signed in.
  Project › Open Project… shows that same screen, and the folder picked or made opens in another
  window. Project › Open in New Window lists the same recent projects; one opens that repo's board in
  another window (the desktop asks the server serving it, `open_window`) and this one stays.
  Window › Restart (and `moontasks-lite restart` / `stop`): a new server starts detached, and the
  old one quits once the new one answers `board_url`, with its windows and shells.
- **Browser** (`src/browser/`): board, task pane and terminal tabs (`@wterm/dom` + `@wterm/ghostty`).
  As in classic moon, tasks' agents share one `Agent - <name>` tab, their shells one `Shell - <name>`
  tab; reviews and web pages have one tab each. ⌘/Ctrl+click on a run
  opens it in a tab of its own. `task_run_header.ts` says whose run a tab shows.
  `src/browser/messages/`: classic moon's message buffer. `showError` / `showNote` post a toast and
  log it (500 kept, in memory). The 24 px status bar reads the last message for 20 s; a click opens
  the `messages` tab (also the palette's `messages`).
- `src/board_types.ts`: the types the server and browser share.

## Runtime

Board sync:

- Every API read goes to disk, so the next read shows edits from moon, agents and hands.
- Watcher debounces changes for 150 ms. Server then pushes `board_changed` on `/events`, and each
  page refetches `/api/board`.
- A 5 s poll covers file systems where recursive `fs.watch` misses events.
- Store writes JSON to a temporary file, then renames it, so moon never reads half a file.
- Writes keep the fields lite does not know (`hook_runs_in_a_row`, `sort`, ...).

Agent runs:

- Closing a server's last desktop window stops the server, with its agents and shells. Closing a
  `+` shell's tab ends that shell; a card's runs go on when their tab closes.
- Ending a run or a shell (`process_tree.ts`) hangs up all it started, in other process groups and
  sessions too, then kills what is left after 3 s. A detached board server is spared.
- Agents start each run in a login shell (`exec "$0" "$@"`), so the agent gets the person's PATH.
- Each run is a `resources` entry with moon's field names, including `terminal_owner` (this
  server's pid) and Claude's `agent_session_id`.
- Run status: `running_here` while this server holds its PTY; `running_elsewhere` while another
  live process (moon, for example) owns it; `ended` otherwise.
- The PTY starts at the size the first terminal sends, or at 120×32 after 3 s.
- Each PTY keeps the last 256 KB of output, so a reloaded page gets its screen back.

Terminal wire:

- `/pty/:id` sends JSON frames: `output` and `exit` from the server, `input` and `resize` from
  the browser.
- The browser loads the ghostty WASM from `/ghostty-vt.wasm` when it opens a terminal.

Wire (moon's, same files and socket):

- A broadcast goes to `.moontasks/messageboard.txt`, which keeps the last 30 lines. Lite takes
  moon's `flock` through `lockf -k` (macOS) or `flock` (Linux) and writes in a child process.
- A direct message (`wire post @handle`), `agent tell`, `view` and `start` go to the process in the
  run's `terminal_owner`, over `~/.moontasks/instances/<pid>.sock`. Each side sends one JSON line,
  in moon's `Ask`/`Answer` shape.
- The server listens there as a `moon serve` does, and its shells get `MOON_INSTANCE=<pid>`, so moon
  and lite agents reach each other in both directions. A `<pid>.lite` record lets a lite CLI find it.
- A told line waits while the agent starts up, while it asks a person, and for 5 s after someone
  types. It then types, waits until the line shows, and presses Enter.

## Integration constraints

- The server listens on 127.0.0.1 only. The token from the URL becomes an HttpOnly SameSite=Strict
  cookie. API calls and WebSockets also need a local `Host`, and WebSockets a local `Origin`.
- Task ids must match `^[A-Za-z0-9][A-Za-z0-9._-]*$`, so no path leaves `.moontasks/`.
- Lite writes `llms/*.md` only when a file is missing, because moon's copy is the reference.

## Limits

- The server owns the PTYs, so restarting it ends them. Claude runs resume by session id.
- Hooks fire in one process: the one named in `hooks/.watcher` (last focused page, moon or lite)
  while it lives, else whichever claims the arrival or slot first under `hooks/.fired/`.
- A schedule's `hours: 09:00-17:00` and `days: mon-fri` are lite's own: moon lists a file with them as
  unreadable and does not fire it.
- Lite starts hooks with claude, codex or shell only; a harness or another agent fails in the log.
- Lite has no harnesses, sub-tasks, DONE day lines or git-driven
  review status: those stay in moon.

## Desktop window (Neutralino)

`npm run desktop` and `moontasks-lite` look for the window binary in this order:
1. `MOONTASKS_LITE_SHELL=<path>`
2. `desktop/bin/`, filled by `npm run fetch:neutralino` (downloads once, SHA-256 pinned in `scripts/fetch_neutralino.mjs`)
3. `desktop/bin/` in the published package: `scripts/publishFlow.sh` puts every platform's binary there (`fetch_neutralino.mjs --all`), so one push of the `release` branch ships them all

Nothing compiles. In `npm run desktop`:
- Board TS and CSS edits reload the page.
- A content change to `desktop/neutralino.config.json` or `desktop/bootstrap/` relaunches the window, at most once per 3 s.
- A change to `src/browser/desktop/` rebuilds the bootstrap for the next window start.

How the window works:
- `dist/desktop/bootstrap` sets the menu bar (Edit, Quit, Reload), then loads the board.
- Only that first page and the board's server can call Neutralino's API: its token is one-time, and only `window.setMainMenu` and `app.exit` are allowed.
- Closing: Neutralino's `exitProcessOnClose` crashes on macOS (`dispatch_sync` on its own queue in `window::_close`, a crash report on every close), so it is off. Before loading the board, the bootstrap posts the window's port and token to `/api/desktop/attach`. The server (`src/server/desktop_close.ts`) answers `windowClose` with `app.exit`, which quits cleanly. If the attach fails, the bootstrap stays and answers it itself.
- The board asks its own server to open links: another window for its own pages, the system's app (Preview) for a task's PDF or office document, the system browser for the rest.
- Closing the window keeps the server and its agents running.

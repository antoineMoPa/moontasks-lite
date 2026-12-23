# moontasks-lite

A lightweight kanban board agent multiplexer for running multiple agents, reviewing code and running hooks on schedules.

[![The live demo: a board of tasks beside an agent's terminal](site/assets/demo-screenshot.png)](https://antoinemopa.github.io/moontasks-lite/demo/)

[Try the live demo](https://antoinemopa.github.io/moontasks-lite/demo/) in your browser. Its agents are decoys.

## Start

In the repo you want a board for:

```sh
npx github:antoineMoPa/moontasks-lite#release
```

It installs the latest release from GitHub. `#v0.1.8` in place of `#release` pins a version. It opens the board in its own window. Use `--browser` to open it in your browser instead.

To add a launcher:

```sh
npx github:antoineMoPa/moontasks-lite#release --install-launcher
```

It adds a **Moontasks Lite** app (macOS `/Applications`, Linux app menu) with the moontasks icon. It opens the last board you served. `--uninstall-launcher` removes it.

## Start from source

```sh
git clone https://github.com/antoineMoPa/moontasks-lite
cd moontasks-lite
npm install
npm run dev -- --repo ~/path/to/your-repo       # in your browser
npm run desktop -- --repo ~/path/to/your-repo   # in its own window
```

Both reload when you save a file. `npm test` runs the tests.

## Good to know

- The board only listens on your machine (127.0.0.1). Open it with the link it prints.
- Closing the window or tab leaves your agents running. Open the board again to get back to them.
- In a browser, `Alt+W` closes a tab and `Alt+T` opens a shell. In the window, `⌘W` and `⌘T` do.
- Agents take turns in one tab. `⌘`+click (`Ctrl`+click on Linux) an agent on the board or a card to give it its own tab.
- In a terminal, `Ctrl` + a letter goes to the shell. On Linux, `Ctrl+Shift+P` or `Alt+X` opens the palette from there.
- `--help` lists the options.

## Rust/egui version

[moontasks](https://antoinemopa.github.io/moontasks/)
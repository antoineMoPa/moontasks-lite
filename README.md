# moontasks-lite

A task board where each card can run a coding agent (Claude, Codex) or a shell.
It works on the same `.moontasks/` folder as [moontasks](https://antoinemopa.github.io/moontasks/).

## Start

In the repo you want a board for:

```sh
npx moontasks-lite
```

It opens the board in its own window. Use `--browser` to open it in your browser instead.

`npx moontasks-lite --install-launcher` adds a **Moontasks Lite** app (macOS `/Applications`, Linux app menu) with the moontasks icon. It opens the last board you served. `--uninstall-launcher` removes it.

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
- `npx moontasks-lite --help` lists the options.

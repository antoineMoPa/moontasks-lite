// dist/desktop/: what the Neutralino window loads with --path. The config, the bootstrap page
// (it sets the menu, then opens the board) and its script with Neutralino's client bundled.

import { build } from "esbuild";
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

export async function buildDesktopFiles(root) {
  const out = join(root, "dist", "desktop");
  mkdirSync(join(out, "bootstrap"), { recursive: true });
  copyFileSync(join(root, "desktop", "neutralino.config.json"), join(out, "neutralino.config.json"));
  for (const file of ["index.html", "icon.png"]) copyFileSync(join(root, "desktop", "bootstrap", file), join(out, "bootstrap", file));
  await build({
    entryPoints: [join(root, "src/browser/desktop/bootstrap.ts")],
    bundle: true,
    format: "iife",
    target: "es2022",
    minify: true,
    outfile: join(out, "bootstrap", "bootstrap.js"),
    logLevel: "warning",
  });
}

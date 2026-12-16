// Bundle the browser app into dist/browser/, with the page, its styles and ghostty's WASM.

import { build } from "esbuild";
import { copyFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDesktopFiles } from "./build_desktop.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "dist", "browser");
const require = createRequire(import.meta.url);

mkdirSync(out, { recursive: true });
await build({
  entryPoints: { app: join(root, "src/browser/main.ts"), review: join(root, "src/browser/review/review_main.ts") },
  bundle: true,
  format: "esm",
  target: "es2022",
  minify: true,
  sourcemap: true,
  outdir: out,
  logLevel: "warning",
});
copyFileSync(join(root, "src/browser/index.html"), join(out, "index.html"));
copyFileSync(join(root, "src/browser/review/review.html"), join(out, "review.html"));
copyFileSync(join(root, "src/browser/styles.css"), join(out, "styles.css"));
for (const icon of ["favicon-32.png", "favicon-128.png", "logo-256.png"]) copyFileSync(join(root, "src/browser", icon), join(out, icon));
copyFileSync(require.resolve("@wterm/ghostty/ghostty-vt.wasm"), join(out, "ghostty-vt.wasm"));
await buildDesktopFiles(root);

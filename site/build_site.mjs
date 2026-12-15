// Build the marketing site into site/dist/: static files, deployable as-is (GitHub Pages).
// The hero's demo is the real browser app (src/browser/main.ts) over an in-memory backend.

import { build } from "esbuild";
import { copyFileSync, cpSync, mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const site = dirname(fileURLToPath(import.meta.url));
const lite = join(site, "..");
const out = join(site, "dist");
const demo = join(out, "demo");
const require = createRequire(import.meta.url);

rmSync(out, { recursive: true, force: true });
mkdirSync(demo, { recursive: true });
const shared = { bundle: true, format: "esm", target: "es2022", minify: true, logLevel: "warning" };
await build({
  ...shared,
  entryPoints: { app: join(site, "src/demo_entry.ts"), review: join(site, "src/review_entry.ts") },
  outdir: demo,
});
await build({ ...shared, entryPoints: { site: join(site, "src/site_page.ts") }, outdir: out });

copyFileSync(join(site, "pages/index.html"), join(out, "index.html"));
copyFileSync(join(site, "pages/site.css"), join(out, "site.css"));
cpSync(join(site, "assets"), join(out, "assets"), { recursive: true });
copyFileSync(join(site, "pages/demo/index.html"), join(demo, "index.html"));
copyFileSync(join(site, "pages/demo/review.html"), join(demo, "review.html"));
copyFileSync(join(lite, "src/browser/styles.css"), join(demo, "styles.css"));
copyFileSync(join(lite, "src/browser/favicon-32.png"), join(demo, "favicon-32.png"));
copyFileSync(require.resolve("@wterm/ghostty/ghostty-vt.wasm"), join(demo, "ghostty-vt.wasm"));
// GitHub Pages: serve the files as they are, with no Jekyll pass.
copyFileSync(join(site, "pages/.nojekyll"), join(out, ".nojekyll"));
console.log(`site built in ${out}`);

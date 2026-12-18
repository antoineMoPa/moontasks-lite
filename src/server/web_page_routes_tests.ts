import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  describeWebPageUrl,
  isLoopbackUrl,
  judgeFramingHeaders,
  readSignedWebPageFolder,
  resolveWebPageAsset,
  resolveWebPageUrlPath,
  signWebPageFolder,
} from "./web_page_routes.js";

function createPageFolder(): string {
  const root = mkdtempSync(join(tmpdir(), "mtl-web-"));
  const page = join(root, "page");
  mkdirSync(join(page, "img"), { recursive: true });
  writeFileSync(join(page, "index.html"), "<img src=img/logo.png>");
  writeFileSync(join(page, "img", "logo.png"), "png");
  writeFileSync(join(page, "style.css"), "body{}");
  writeFileSync(join(page, ".env"), "SECRET=1");
  writeFileSync(join(page, "server.ts"), "code");
  writeFileSync(join(root, "outside.png"), "png");
  symlinkSync(join(root, "outside.png"), join(page, "escape.png"));
  return page;
}

test("a signed folder reads back only under the token that signed it", () => {
  const signed = signWebPageFolder("token-a", "/repo/.moontasks/t1");
  assert.equal(readSignedWebPageFolder("token-a", signed), "/repo/.moontasks/t1");
  assert.equal(readSignedWebPageFolder("token-b", signed), null);
  const [name] = signed.split(".");
  const forged = `${Buffer.from("/etc").toString("base64url")}.${signed.split(".")[1]}`;
  assert.equal(readSignedWebPageFolder("token-a", forged), null);
  assert.equal(readSignedWebPageFolder("token-a", name!), null);
  assert.equal(readSignedWebPageFolder("token-a", `${signed}.x`), null);
});

test("a page URL is its signed folder, then its encoded name", () => {
  const url = describeWebPageUrl("t", "/repo/docs/my page.html");
  assert.match(url, /^\/web-page\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\/my%20page\.html$/);
});

test("a page reads its siblings and sub-folders", () => {
  const page = createPageFolder();
  assert.ok(resolveWebPageAsset(page, "index.html").endsWith("index.html"));
  assert.ok(resolveWebPageAsset(page, "img/logo.png").endsWith("logo.png"));
  assert.ok(resolveWebPageAsset(page, "style.css").endsWith("style.css"));
});

test("a page cannot step out of its folder, read hidden files or source", () => {
  const page = createPageFolder();
  for (const path of ["../outside.png", "img/../../outside.png", ".env", "img//logo.png", "", "./index.html", "server.ts", "escape.png", "img", "missing.png", "a\\..\\x.png"]) {
    assert.throws(() => resolveWebPageAsset(page, path), `refused: ${path}`);
  }
});

test("only loopback URLs are checked from the server", () => {
  for (const url of ["http://localhost:5173/", "http://127.0.0.1:8000/x", "http://[::1]:3000/", "http://app.localhost/", "http://0.0.0.0:8080"]) {
    assert.ok(isLoopbackUrl(url), url);
  }
  for (const url of ["https://example.com/", "http://10.0.0.1/", "http://localhost.example.com/", "file:///etc/passwd", "nonsense"]) {
    assert.ok(!isLoopbackUrl(url), url);
  }
});

test("X-Frame-Options and frame-ancestors decide whether a page frames", () => {
  assert.ok(judgeFramingHeaders(null, null, 4807).framable);
  assert.ok(!judgeFramingHeaders("DENY", null, 4807).framable);
  assert.ok(!judgeFramingHeaders("sameorigin", null, 4807).framable);
  assert.ok(!judgeFramingHeaders(null, "default-src 'self'; frame-ancestors 'self'", 4807).framable);
  assert.ok(!judgeFramingHeaders(null, "frame-ancestors 'none'", 4807).framable);
  assert.ok(judgeFramingHeaders(null, "frame-ancestors http://localhost:4807", 4807).framable);
  assert.ok(judgeFramingHeaders(null, "frame-ancestors *", 4807).framable);
  assert.ok(judgeFramingHeaders(null, "default-src 'self'", 4807).framable);
});

test("a signed URL path names a PDF of its folder, and nothing outside it", () => {
  const page = createPageFolder();
  writeFileSync(join(page, "spec v2.pdf"), "%PDF-1.4");
  const url = describeWebPageUrl("tok", join(page, "spec v2.pdf"));
  assert.equal(resolveWebPageUrlPath("tok", url), realpathSync(join(page, "spec v2.pdf")));
  assert.throws(() => resolveWebPageUrlPath("other", url));
  assert.throws(() => resolveWebPageUrlPath("tok", url.replace("spec%20v2.pdf", "escape.png")));
  assert.throws(() => resolveWebPageUrlPath("tok", "/web-page/nothing"));
});

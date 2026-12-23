import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseDesktopTarget, describeWindowUrl, readSafeNextPath } from "./desktop_routes.js";

test("a page of this board opens in a window, by path and without its token", () => {
  assert.deepEqual(chooseDesktopTarget("http://127.0.0.1:4790/review?task=a&t=secret#x", 4790), { kind: "window", next: "/review?task=a#x" });
  assert.deepEqual(chooseDesktopTarget("http://localhost:4790/", 4790), { kind: "window", next: "/" });
});

test("a web pane's page goes to the system browser, signature kept", () => {
  const page = "http://127.0.0.1:4790/web-page/abc.sig/mockup.html";
  assert.deepEqual(chooseDesktopTarget(page, 4790), { kind: "browser", url: page });
});

test("a web pane's PDF opens in the system's PDF app, by its signed path", () => {
  const pdf = "http://127.0.0.1:4790/web-page/abc.sig/spec%20v2.PDF?x=1";
  assert.deepEqual(chooseDesktopTarget(pdf, 4790), { kind: "document", pathname: "/web-page/abc.sig/spec%20v2.PDF" });
});

test("a task's PDF or office document opens in the system's app, its other files in a window", () => {
  const link = (key: string) => `http://127.0.0.1:4790/api/tasks/print-me-1/file?key=${encodeURIComponent(key)}`;
  for (const key of ["attached:/Users/me/My specs/plan v2.PDF", "folder:costs.xlsx", "linked:docs/a.docx"]) {
    assert.deepEqual(chooseDesktopTarget(link(key), 4790), { kind: "taskDocument", taskId: "print-me-1", key });
  }
  for (const key of ["folder:run.command", "folder:a.pdf.sh", "folder:Evil.app", "folder:log.txt"]) {
    assert.equal(chooseDesktopTarget(link(key), 4790)?.kind, "window");
  }
});

test("other sites, other local ports and mail go to the system browser", () => {
  assert.deepEqual(chooseDesktopTarget("https://example.com/a", 4790), { kind: "browser", url: "https://example.com/a" });
  assert.deepEqual(chooseDesktopTarget("http://127.0.0.1:3000/", 4790), { kind: "browser", url: "http://127.0.0.1:3000/" });
  assert.equal(chooseDesktopTarget("mailto:a@b.c", 4790)?.kind, "browser");
});

test("files, scripts and junk open nothing", () => {
  assert.equal(chooseDesktopTarget("file:///etc/passwd", 4790), null);
  assert.equal(chooseDesktopTarget("javascript:alert(1)", 4790), null);
  assert.equal(chooseDesktopTarget("not a url", 4790), null);
});

test("next stays on this server", () => {
  assert.equal(readSafeNextPath("/review?task=a"), "/review?task=a");
  for (const next of [null, "", "//evil.com", "/\\evil.com", "https://evil.com"]) assert.equal(readSafeNextPath(next), "/");
});

test("a new window's URL carries the token and the path", () => {
  const url = new URL(describeWindowUrl({ token: "tok", port: 4790 }, "/review?task=a"));
  assert.equal(url.origin, "http://127.0.0.1:4790");
  assert.equal(url.searchParams.get("t"), "tok");
  assert.equal(url.searchParams.get("next"), "/review?task=a");
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { describeCommentMessage } from "./comment_dispatch.js";
import { describePatchExcerpt, parseUnifiedDiff } from "./review_diff.js";

const SAMPLE = `diff --git a/src/a.ts b/src/a.ts
index 1..2 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,3 @@ function x
 keep
-old line
+new line
 tail
diff --git a/new.md b/new.md
new file mode 100644
--- /dev/null
+++ b/new.md
@@ -0,0 +1 @@
+hello
`;

test("unified diffs parse into files, hunks and numbered lines", () => {
  const [a, added] = parseUnifiedDiff(SAMPLE);
  assert.equal(a!.path, "src/a.ts");
  assert.equal(a!.status, "modified");
  assert.deepEqual([a!.additions, a!.deletions], [1, 1]);
  assert.deepEqual(a!.hunks[0]!.lines.map((line) => [line.kind, line.oldNumber, line.newNumber]), [
    ["context", 1, 1], ["del", 2, null], ["add", null, 2], ["context", 3, 3],
  ]);
  assert.equal(added!.status, "added");
});

test("a comment reads as moon's: repo, patch of the lines, then the text", () => {
  const [file] = parseUnifiedDiff(SAMPLE);
  const patch = describePatchExcerpt(file!, file!.hunks[0]!, 1, 2);
  assert.equal(patch, "--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,3 +1,3 @@ function x\n keep\n-old line\n+new line\n tail");
  const message = describeCommentMessage("/repo", {
    id: "c", path: "src/a.ts", hunkId: "h", firstLine: 1, lastLine: 2, patchExcerpt: patch, header: "@@", selection: "old line\nnew line",
    text: "rename this", resolved: false, createdAtUnix: 0, dispatch: { state: "draft" },
  });
  assert.equal(message, `Review comment on /repo\n${patch}\n\nrename this`);
});

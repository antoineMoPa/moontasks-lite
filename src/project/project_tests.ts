import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { test } from "node:test";
import { canTargetRunCommand, cleanTypedTargets, describeTargetLine, readProjectFile, writeProjectTargets } from "./project_file.js";
import { readWorkspaceColor, writeWorkspaceColor } from "./workspace_colors.js";

function createEmptyFolder(): string {
  return mkdtempSync(join(tmpdir(), "moontasks-lite-project-"));
}

test("a repo without .moontasks.json has no targets", () => {
  assert.deepEqual(readProjectFile(createEmptyFolder()), { targets: [], kept: {}, problem: null });
});

test("a file from before targets reads as one target named after the repo, as in moon", () => {
  const repo = createEmptyFolder();
  writeFileSync(join(repo, ".moonreview.json"), JSON.stringify({ build: "make", run: "./app", indent: "tab" }));
  assert.deepEqual(readProjectFile(repo).targets, [{ name: basename(repo), build: "make", run: "./app" }]);
});

test("writing targets keeps indent, day_ends_at and palette_shell, and drops the old file", () => {
  const repo = createEmptyFolder();
  writeFileSync(join(repo, ".moonreview.json"), JSON.stringify({ indent: { spaces: 2 }, day_ends_at: "17:00", palette_shell: false }));
  writeProjectTargets(repo, cleanTypedTargets([{ name: " web ", build: "npm run build", run: "  " }, { name: "", build: "x" }]));
  const written = JSON.parse(readFileSync(join(repo, ".moontasks.json"), "utf8"));
  assert.deepEqual(written, { targets: [{ name: "web", build: "npm run build" }], indent: { spaces: 2 }, day_ends_at: "17:00", palette_shell: false });
  assert.equal(existsSync(join(repo, ".moonreview.json")), false);
});

test("a file with a field moon does not know is reported and never written over", () => {
  const repo = createEmptyFolder();
  writeFileSync(join(repo, ".moontasks.json"), JSON.stringify({ targets: [], surprise: 1 }));
  assert.match(readProjectFile(repo).problem ?? "", /unknown field surprise/);
  assert.throws(() => writeProjectTargets(repo, []), /moon would refuse/);
});

test("build and run chains the two; a restarting run exits the build shell instead", () => {
  assert.equal(describeTargetLine({ name: "a", build: "make", run: "./a" }, "build-and-run"), "make && ./a");
  assert.equal(describeTargetLine({ name: "m", build: "cargo install", run: "@restart" }, "build-and-run"), "cargo install && exit");
  assert.throws(() => describeTargetLine({ name: "m", run: "@restart" }, "run"), /restarts classic moon/);
  assert.equal(canTargetRunCommand({ name: "m", run: "@restart" }, "run"), false);
  assert.equal(describeTargetLine({ name: "b", build: "make" }, "build-and-run"), null);
});

test("workspace colors live in settings.json by repo path; plain removes the entry; other settings stay", () => {
  const settings = join(createEmptyFolder(), "settings.json");
  writeFileSync(settings, JSON.stringify({ selected_agent: "claude", workspace_colors: { "/z": "rose" }, from_the_future: [1] }));
  assert.equal(readWorkspaceColor("/repo", settings), "plain");
  writeWorkspaceColor("/repo", "teal", settings);
  assert.equal(readWorkspaceColor("/repo", settings), "teal");
  const written = JSON.parse(readFileSync(settings, "utf8"));
  assert.deepEqual(Object.keys(written.workspace_colors), ["/repo", "/z"]);
  assert.deepEqual(written.from_the_future, [1]);
  writeWorkspaceColor("/repo", "plain", settings);
  assert.deepEqual(JSON.parse(readFileSync(settings, "utf8")).workspace_colors, { "/z": "rose" });
});

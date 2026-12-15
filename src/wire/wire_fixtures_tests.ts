// Boards for the wire's tests: an empty one, and cards with an agent held by a process.
// Named *_tests so it stays out of the package.

import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTaskFolder } from "../store/task_folders.js";
import { readTaskMetadata, writeTaskMetadata } from "../store/task_metadata.js";

export function createEmptyBoard(): string {
  const repo = mkdtempSync(join(tmpdir(), "lite-wire-"));
  mkdirSync(join(repo, ".moontasks"), { recursive: true });
  return repo;
}

/** A card in a column, with an agent in a shell held by `heldBy`. */
export function addCardWithAnAgent(repo: string, title: string, column: string, heldBy: number, kind: "agent" | "shell" = "agent"): string {
  const taskId = createTaskFolder(repo, title, column, "bottom");
  const metadata = readTaskMetadata(repo, taskId)!;
  metadata.resources = [...(metadata.resources ?? []), {
    id: "run", kind, agent: "claude", terminal_id: `shell of ${title}`, terminal_owner: heldBy, name: "claude - 1", started_at_unix: 0,
  }];
  writeTaskMetadata(repo, taskId, metadata);
  return taskId;
}

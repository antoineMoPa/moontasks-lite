// Handles: what a task is tagged by on the wire - `@fix-the-races` - as moon_core
// moontasks/wire/handles.rs works them out.
//
// A card's folder is `<slug>-<uuid>`. A tag is the front of that name, reaching at least the end
// of the slug. A task's handle is the shortest such tag that names it and no other task folder
// of the board. A folder whose name ends in no uuid (`board-task`) is tagged by its whole name.

import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { findTasksRoot } from "../store/board_file.js";
import { isTaskIdValid, METADATA_FILE_NAME } from "../store/task_metadata.js";

const UUID_LENGTH = 36;
const UUID_DASHES = [8, 13, 18, 23];
/** How much of the uuid a handle starts with, once the slug alone is not enough. */
const SHORTEST_UUID_START = 3;

export type ResolvedTag =
  | { kind: "named"; taskId: string }
  | { kind: "unknown"; tag: string }
  | { kind: "ambiguous"; tag: string; handles: string[] };

/** moon's `Unresolved` Display. */
export function describeUnresolvedTag(resolved: Exclude<ResolvedTag, { kind: "named" }>): string {
  if (resolved.kind === "unknown") return `@${resolved.tag} is no task of this board`;
  return `@${resolved.tag} is several tasks: ${resolved.handles.map((handle) => `@${handle}`).join(", ")}`;
}

/**
 * moon's `list_task_ids`: every folder of `.moontasks/` with a metadata.json, sorted by name.
 * Every task, card or not and agent or not, so a handle does not change as agents come and go.
 */
export function listTaskFolderIds(repoPath: string): string[] {
  const root = findTasksRoot(repoPath);
  if (!existsSync(root)) return [];
  const ids: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !isTaskIdValid(entry.name)) continue;
    const metadataPath = join(root, entry.name, METADATA_FILE_NAME);
    if (existsSync(metadataPath) && statSync(metadataPath).isFile()) ids.push(entry.name);
  }
  return ids.sort(compareByBytes);
}

/** Rust's `sort` on Strings: byte order, which is code point order. */
function compareByBytes(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function isUuid(text: string): boolean {
  if (text.length !== UUID_LENGTH) return false;
  for (let at = 0; at < UUID_LENGTH; at += 1) {
    const character = text[at]!;
    if (UUID_DASHES.includes(at) ? character !== "-" : !/[0-9a-fA-F]/.test(character)) return false;
  }
  return true;
}

/** The slug and the uuid of a card's folder name, or null for a name that ends in no uuid. */
export function splitSlugAndUuid(folder: string): { slug: string; uuid: string } | null {
  if (folder.length < UUID_LENGTH) return null;
  const uuid = folder.slice(folder.length - UUID_LENGTH);
  const front = folder.slice(0, folder.length - UUID_LENGTH);
  if (!front.endsWith("-") || !isUuid(uuid)) return null;
  const slug = front.slice(0, -1);
  return slug ? { slug, uuid } : null;
}

/** Whether a tag reads as this folder: its front, reaching at least the end of its slug. */
function doesTagNameFolder(tag: string, folder: string): boolean {
  const parts = splitSlugAndUuid(folder);
  if (!parts) return tag === folder;
  return folder.startsWith(tag) && tag.length >= parts.slug.length;
}

/** The task a tag names, out of every task folder of the board. A whole folder name wins. */
export function resolveTag(tag: string, folders: readonly string[]): ResolvedTag {
  if (folders.includes(tag)) return { kind: "named", taskId: tag };
  const tagged = folders.filter((folder) => doesTagNameFolder(tag, folder));
  if (tagged.length === 1) return { kind: "named", taskId: tagged[0]! };
  if (!tagged.length) return { kind: "unknown", tag };
  return { kind: "ambiguous", tag, handles: tagged.map((folder) => describeHandleOf(folder, folders)) };
}

/** A task's handle: the slug, then the slug with more and more of its uuid, from 3 characters. */
export function describeHandleOf(folder: string, folders: readonly string[]): string {
  const parts = splitSlugAndUuid(folder);
  if (!parts) return folder;
  const uuidAt = parts.slug.length + 1;
  const lengths = [parts.slug.length];
  for (let ofTheUuid = SHORTEST_UUID_START; ofTheUuid < UUID_LENGTH; ofTheUuid += 1) lengths.push(uuidAt + ofTheUuid);
  for (const length of lengths) {
    const tag = folder.slice(0, length);
    if (folders.every((other) => other === folder || !doesTagNameFolder(tag, other))) return tag;
  }
  return folder;
}

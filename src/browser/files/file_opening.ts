// How the rest of the page asks for a file tab: an event on the document, so the palette, the
// cards and the task pane need no reference to the workspace. Light on imports on purpose.

import type { TaskFileView } from "../../board_types.js";
import { readExtension } from "../../files/file_names.js";
import { showError } from "../dom_helpers.js";
import { filesApi } from "./files_api.js";

export const OPEN_FILE_EVENT = "moontasks:open-file";
/** The paths of the page's open file tabs changed: detail is `string[]` (for `edit --wait`). */
export const FILE_TABS_CHANGED_EVENT = "moontasks:file-tabs-changed";

export interface OpenFileRequest {
  /** From the repo root, forward slashes. */
  path: string;
  /** A line to put on screen, from 1 (a content search's match). */
  line?: number;
  /** A work log entry to put in, headed by this stamp - see work_log_entry.ts. */
  workLogStamp?: string;
  /** `path` is absolute: a file a shell granted (`edit` on .git/COMMIT_EDITMSG, or outside the repo). */
  absolute?: boolean;
  /** Open it editable (`edit --wait`: an editor someone waits on; a web pane's [edit file]). */
  editing?: boolean;
}

/** Open a repo file in a file tab, or bring its tab forward (at `line`, when given). */
export function openFileInTab(path: string, line?: number, workLogStamp?: string): void {
  document.dispatchEvent(new CustomEvent<OpenFileRequest>(OPEN_FILE_EVENT, { detail: { path, line, workLogStamp } }));
}

/** Open a file picked in the palette: by its repo path, or by an absolute one, which the server grants first. */
export function openPickedFileInTab(path: string, line?: number): void {
  if (!path.startsWith("/")) return openFileInTab(path, line);
  void filesApi.openPickedFile(path).then((picked) => openFileFromShell(picked.path, line ?? null, false), showError);
}

/** Open a repo file as editable text, even a web page (a web pane's [edit file]). */
export function openFileForEditing(path: string): void {
  document.dispatchEvent(new CustomEvent<OpenFileRequest>(OPEN_FILE_EVENT, { detail: { path, editing: true } }));
}

/**
 * moon's attachments.rs: a web page goes to the browser (it is attached to be seen), and so do
 * documents that are not text or a picture; the rest opens in a tab.
 */
const OPENED_IN_THE_BROWSER = new Set(["html", "htm", "pdf", "mp4", "webm", "mov", "zip", "xlsx", "docx", "pptx", "key", "numbers", "pages"]);

/** A file a shell asked for with `edit`, or the palette: a repo path, or the absolute path the server granted. */
export function openFileFromShell(path: string, line: number | null, editing: boolean): void {
  const detail: OpenFileRequest = { path, line: line ?? undefined, absolute: path.startsWith("/"), editing };
  document.dispatchEvent(new CustomEvent<OpenFileRequest>(OPEN_FILE_EVENT, { detail }));
}

/** The repo path of a card's file, when it opens in a file tab; null for the browser tab. */
export function describeTaskFileRepoPath(repoPath: string, file: TaskFileView): string | null {
  if (OPENED_IN_THE_BROWSER.has(readExtension(file.absolutePath))) return null;
  const root = repoPath.replace(/\/+$/, "");
  if (!file.absolutePath.startsWith(`${root}/`)) return null;
  return file.absolutePath.slice(root.length + 1);
}

/** The repo's root as the server names it, for telling a card's files of the repo apart. */
let knownRepoPath: string | null = null;
void fetch("/api/files/root").then((response) => response.json()).then((value: { repoPath?: string }) => {
  knownRepoPath = value.repoPath ?? null;
}, () => undefined);

/**
 * A click on a card's file link: a text file of the repo opens in a file tab, anything else
 * keeps the link's browser tab. ⌘- and middle-clicks keep the browser's own meaning.
 */
export function openTaskFileFromClick(event: MouseEvent, file: TaskFileView): void {
  if (!knownRepoPath || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
  const path = describeTaskFileRepoPath(knownRepoPath, file);
  if (!path) return;
  event.preventDefault();
  openFileInTab(path);
}

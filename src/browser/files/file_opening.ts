// How the rest of the page asks for a file tab: an event on the document, so the palette, the
// cards and the task pane need no reference to the workspace. Light on imports on purpose.

import type { TaskFileView } from "../../board_types.js";
import { readExtension } from "../../files/file_names.js";

export const OPEN_FILE_EVENT = "moontasks:open-file";

export interface OpenFileRequest {
  /** From the repo root, forward slashes. */
  path: string;
  /** A line to put on screen, from 1 (a content search's match). */
  line?: number;
}

/** Open a repo file in a file tab, or bring its tab forward (at `line`, when given). */
export function openFileInTab(path: string, line?: number): void {
  document.dispatchEvent(new CustomEvent<OpenFileRequest>(OPEN_FILE_EVENT, { detail: { path, line } }));
}

/**
 * moon's attachments.rs: a web page goes to the browser (it is attached to be seen), and so do
 * documents that are not text or a picture; the rest opens in a tab.
 */
const OPENED_IN_THE_BROWSER = new Set(["html", "htm", "pdf", "mp4", "webm", "mov", "zip", "xlsx", "docx", "pptx", "key", "numbers", "pages"]);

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

// The file tab's API under /api/files/: the repo's file list for the tree, a file's text, its
// bytes for a picture, and writes - plain, or encrypted with gpg for a name that says so.
//
// Every path goes through repo_paths: inside the repo, no `..`, no symlink out, no write in
// .git. A name marked encrypted is never read or written in the clear here: its text only
// exists in memory, between gpg and the tab. Markdown is rendered in the browser and sanitized
// there; this server never sends rendered HTML.

import { readFileSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isAbsolute } from "node:path";
import { forgetRepoFileLists, listRepoFiles } from "../repo/repo_search.js";
import { UserError } from "../store/board_file.js";
import { describeTabPathToOpen } from "../files/tab_paths.js";
import { isEncryptedName, isPictureName, PICTURE_CONTENT_TYPES, readExtension } from "../files/file_names.js";
import { decryptWithPassphrase, encryptWithPassphrase } from "../files/gpg_files.js";
import { createRepoPath } from "../files/created_paths.js";
import {
  describeRepoRelativePath,
  resolveRepoFileForReading,
  resolveRepoFileForWriting,
  writeFileAtomically,
} from "../files/repo_paths.js";

const MAX_WRITE_BYTES = 16 * 1024 * 1024;
/** Past this a file is not put in an editor: the tab says it is too large. */
const MAX_TEXT_BYTES = 8 * 1024 * 1024;

export type FileKind = "text" | "picture" | "binary" | "too_large" | "encrypted";

export interface FileReadPayload {
  path: string;
  absolutePath: string;
  kind: FileKind;
  content?: string;
  /** mtime and size: a read with `since` equal to it answers `unchanged`. */
  version: string;
  unchanged?: boolean;
}

type JsonBody = Record<string, unknown>;

/** Answers a /api/files/ request; false when the path is not one of these routes. */
export function answerFileRequest(repoPath: string, request: IncomingMessage, response: ServerResponse, url: URL): boolean {
  if (!url.pathname.startsWith("/api/files/")) return false;
  void routeFileRequest(repoPath, request, response, url).catch((error: unknown) => {
    if (error instanceof UserError) return sendJson(response, 400, { error: error.message });
    console.error(error);
    sendJson(response, 500, { error: "internal error" });
  });
  return true;
}

async function routeFileRequest(repoPath: string, request: IncomingMessage, response: ServerResponse, url: URL): Promise<void> {
  const route = `${request.method ?? "GET"} ${url.pathname}`;
  const path = url.searchParams.get("path") ?? "";
  switch (route) {
    case "GET /api/files/root":
      return sendJson(response, 200, { repoPath });
    case "GET /api/files/list":
      return sendJson(response, 200, listFilesForTree(repoPath, url.searchParams.has("ignored")));
    case "GET /api/files/read":
      return sendJson(response, 200, readFileForTab(repoPath, path, url.searchParams.get("since")));
    case "GET /api/files/raw":
      return sendPictureBytes(repoPath, path, response);
    case "POST /api/files/open": {
      const body = await readJsonBody(request);
      return sendJson(response, 200, { path: grantPickedFile(repoPath, readString(body, "path")) });
    }
    case "PUT /api/files/write": {
      const body = await readJsonBody(request);
      return sendJson(response, 200, writePlainFile(repoPath, readString(body, "path"), readString(body, "content", true)));
    }
    case "POST /api/files/create": {
      const body = await readJsonBody(request);
      const made = createRepoPath(repoPath, readString(body, "path"));
      forgetRepoFileLists();
      return sendJson(response, 200, made);
    }
    case "POST /api/files/decrypt": {
      const body = await readJsonBody(request);
      return sendJson(response, 200, await decryptRepoFile(repoPath, readString(body, "path"), readString(body, "passphrase")));
    }
    case "PUT /api/files/write-encrypted": {
      const body = await readJsonBody(request);
      const written = await writeEncryptedFile(repoPath, readString(body, "path"), readString(body, "content", true), readString(body, "passphrase"));
      return sendJson(response, 200, written);
    }
    default:
      return sendJson(response, 404, { error: "no such route" });
  }
}

/** The repo's files (git ls-files plus untracked), and with `ignored`, what git ignores too. */
export function listFilesForTree(repoPath: string, includeIgnored: boolean): { files: string[]; ignored: string[] } {
  const listed = listRepoFiles(repoPath, false);
  if (!includeIgnored) return { files: listed, ignored: [] };
  const kept = new Set(listed);
  const all = listRepoFiles(repoPath, true);
  return { files: all, ignored: all.filter((path) => !kept.has(path)) };
}

/** The path a tab opens a file picked by its absolute path by: outside the repo, it is granted. */
function grantPickedFile(repoPath: string, absolute: string): string {
  try {
    return describeTabPathToOpen(repoPath, absolute);
  } catch (error) {
    throw new UserError(error instanceof Error ? error.message : String(error));
  }
}

function describeFileVersion(absolute: string): string {
  const stats = statSync(absolute);
  return `${Math.floor(stats.mtimeMs)}:${stats.size}`;
}

/** A file as a tab shows it. An encrypted name sends no bytes: the passphrase comes first. */
export function readFileForTab(repoPath: string, path: string, since: string | null): FileReadPayload {
  const absolute = resolveRepoFileForReading(repoPath, path);
  // A file granted to tabs keeps the absolute path it was opened by.
  const relative = isAbsolute(path) ? absolute : describeRepoRelativePath(repoPath, absolute);
  const version = describeFileVersion(absolute);
  const base = { path: relative, absolutePath: absolute, version };
  if (isEncryptedName(relative)) return { ...base, kind: "encrypted" };
  if (isPictureName(relative)) return { ...base, kind: "picture" };
  if (since !== null && since === version) return { ...base, kind: "text", unchanged: true };
  const bytes = readFileSync(absolute);
  if (bytes.length > MAX_TEXT_BYTES) return { ...base, kind: "too_large" };
  if (bytes.subarray(0, 8000).includes(0)) return { ...base, kind: "binary" };
  return { ...base, kind: "text", content: bytes.toString("utf8") };
}

function sendPictureBytes(repoPath: string, path: string, response: ServerResponse): void {
  const absolute = resolveRepoFileForReading(repoPath, path);
  if (!isPictureName(absolute) || isEncryptedName(absolute)) throw new UserError("only pictures are served raw");
  sendPicture(response, absolute, readFileSync(absolute));
}

/** Answer with a picture's bytes, its type told by its name. */
export function sendPicture(response: ServerResponse, name: string, bytes: Buffer): void {
  response.writeHead(200, {
    "content-type": PICTURE_CONTENT_TYPES[readExtension(name)] ?? "application/octet-stream",
    // An SVG opened on its own runs in an opaque origin: its scripts cannot reach this API.
    "content-security-policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'",
    "x-content-type-options": "nosniff",
    "cache-control": "no-store",
  });
  response.end(bytes);
}

/** moon's refuse_encrypted_name: a plain write would leave the secret on disk in the clear. */
export function writePlainFile(repoPath: string, path: string, content: string): { version: string } {
  if (isEncryptedName(path)) throw new UserError(`${path} is encrypted, and is only read or written with its passphrase`);
  const target = resolveRepoFileForWriting(repoPath, path);
  writeFileAtomically(target, content);
  return { version: describeFileVersion(target) };
}

export async function decryptRepoFile(repoPath: string, path: string, passphrase: string): Promise<{ content: string; version: string }> {
  if (!isEncryptedName(path)) throw new UserError(`${path} is not named as an encrypted file`);
  const absolute = resolveRepoFileForReading(repoPath, path);
  const version = describeFileVersion(absolute);
  return { content: await decryptWithPassphrase(readFileSync(absolute), passphrase), version };
}

export async function writeEncryptedFile(repoPath: string, path: string, content: string, passphrase: string): Promise<{ version: string }> {
  if (!isEncryptedName(path)) throw new UserError(`${path} is not named as an encrypted file`);
  const target = resolveRepoFileForWriting(repoPath, path);
  writeFileAtomically(target, await encryptWithPassphrase(content, passphrase));
  return { version: describeFileVersion(target) };
}

async function readJsonBody(request: IncomingMessage): Promise<JsonBody> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > MAX_WRITE_BYTES) throw new UserError("the file is too large to write here");
    chunks.push(chunk as Buffer);
  }
  const raw = Buffer.concat(chunks);
  try {
    const parsed = JSON.parse(raw.toString("utf8")) as unknown;
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) return parsed as JsonBody;
  } catch {
    // fall through
  } finally {
    // The body may hold a passphrase or a decrypted text: wipe the bytes once parsed.
    raw.fill(0);
    for (const chunk of chunks) chunk.fill(0);
  }
  throw new UserError("the body must be a JSON object");
}

function readString(body: JsonBody, key: string, allowEmpty = false): string {
  const value = body[key];
  if (typeof value !== "string" || (!allowEmpty && !value)) throw new UserError(`${key} is required`);
  return value;
}

function sendJson(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify(value));
}

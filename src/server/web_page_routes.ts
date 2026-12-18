// Web panes: an HTML file opened in a frame tab, with the pictures and styles beside it.
//
// `/api/tasks/:id/file?key=` and `/api/repo/file?path=` name a file in the query, so a page's
// relative `logo.png` would resolve to `/api/tasks/:id/logo.png` and miss. A page shown in a
// pane gets a folder URL instead: `/web-page/<folder>.<signature>/<name>`. The signature is an
// HMAC of the folder under the server's token, so only folders the API handed out can be read,
// and the sandboxed page (an opaque origin, sent without the cookie) still gets its siblings.
//
// The server also tells the pane whether a local page refuses to be framed (X-Frame-Options,
// CSP frame-ancestors), since a cross-origin iframe cannot say why it stayed blank.

import { createHmac, timingSafeEqual } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { basename, dirname, extname, join, sep } from "node:path";
import { resolveRepoFilePath } from "../repo/repo_search.js";
import { UserError } from "../store/board_file.js";
import { resolveTaskFilePath } from "../store/task_files.js";
import { readTaskMetadata } from "../store/task_metadata.js";
import { isHostLocal } from "./access_token.js";

export const WEB_PAGE_PREFIX = "/web-page/";

/** What a page's folder may serve: the page and the assets a page loads. No source files. */
const WEB_PAGE_CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".txt": "text/plain; charset=utf-8",
  ".csv": "text/plain; charset=utf-8",
  ".pdf": "application/pdf",
};

const SANDBOX_HEADERS = {
  "content-security-policy": "sandbox allow-scripts allow-popups allow-downloads allow-forms allow-modals",
  "x-content-type-options": "nosniff",
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
};

/**
 * A PDF gets no CSP sandbox: Chrome and WebKit refuse to show a PDF in a sandboxed frame. A PDF
 * runs no page script, and nosniff keeps it from being read as anything but a PDF.
 */
const PDF_HEADERS = {
  "x-content-type-options": "nosniff",
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
};

/** A PDF opens in a web pane as a page does, unsandboxed (see PDF_HEADERS). */
export function isPdfName(name: string): boolean {
  return /\.pdf$/i.test(name);
}

const FRAME_CHECK_TIMEOUT_MS = 3000;

export interface WebPageContext {
  repoPath: string;
  token: string;
  port: number;
}

/** The URL a pane loads for an HTML file: its folder, signed, then its name. */
export function describeWebPageUrl(token: string, filePath: string): string {
  const folder = dirname(filePath);
  return `${WEB_PAGE_PREFIX}${signWebPageFolder(token, folder)}/${encodeURIComponent(basename(filePath))}`;
}

export function signWebPageFolder(token: string, folder: string): string {
  const name = Buffer.from(folder, "utf8").toString("base64url");
  return `${name}.${computeFolderSignature(token, folder)}`;
}

function computeFolderSignature(token: string, folder: string): string {
  return createHmac("sha256", token).update(`web-page:${folder}`).digest("base64url").slice(0, 32);
}

/** The folder a signed URL part names, or null when the signature does not match it. */
export function readSignedWebPageFolder(token: string, signed: string): string | null {
  const [name, signature, ...extra] = signed.split(".");
  if (!name || !signature || extra.length) return null;
  const folder = Buffer.from(name, "base64url").toString("utf8");
  const expected = Buffer.from(computeFolderSignature(token, folder));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given) ? folder : null;
}

/**
 * The file a page's URL path asks for inside its folder. Refuses `..`, hidden names (`.env`,
 * `.git`), links that lead out of the folder, folders, and kinds a page has no use for.
 */
export function resolveWebPageAsset(folder: string, relativePath: string): string {
  const parts = relativePath.split("/");
  for (const part of parts) {
    if (!part || part === "." || part === ".." || part.startsWith(".") || part.includes("\\") || part.includes("\0")) {
      throw new UserError("not a file of this page");
    }
  }
  if (!WEB_PAGE_CONTENT_TYPES[extname(relativePath).toLowerCase()]) throw new UserError("not a kind of file a page loads");
  const root = realpathSync(folder);
  let full: string;
  try {
    full = realpathSync(join(root, ...parts));
  } catch {
    throw new UserError("no such file");
  }
  if (!full.startsWith(root + sep)) throw new UserError("not a file of this page");
  if (!statSync(full).isFile()) throw new UserError("not a file");
  return full;
}

/** The file a `/web-page/<signed folder>/<name>` path names; throws UserError for anything else. */
export function resolveWebPageUrlPath(token: string, pathname: string): string {
  const rest = pathname.slice(WEB_PAGE_PREFIX.length);
  const slash = rest.indexOf("/");
  const folder = pathname.startsWith(WEB_PAGE_PREFIX) && slash > 0 ? readSignedWebPageFolder(token, rest.slice(0, slash)) : null;
  if (!folder) throw new UserError("no such page");
  const relativePath = rest.slice(slash + 1).split("/").map((part) => decodeURIComponent(part)).join("/");
  return resolveWebPageAsset(folder, relativePath);
}

/** `/web-page/...`: no cookie (the page is sandboxed), so the signature is the permission. */
export function serveWebPageFile(context: WebPageContext, request: IncomingMessage, response: ServerResponse, pathname: string): void {
  if (!isHostLocal(request.headers.host, context.port)) return sendPlainText(response, 403, "not a local host");
  try {
    const path = resolveWebPageUrlPath(context.token, pathname);
    const headers = isPdfName(path) ? PDF_HEADERS : SANDBOX_HEADERS;
    response.writeHead(200, { "content-type": WEB_PAGE_CONTENT_TYPES[extname(path).toLowerCase()]!, ...headers });
    response.end(readFileSync(path));
  } catch (error) {
    sendPlainText(response, error instanceof UserError || error instanceof URIError ? 404 : 500, error instanceof Error ? error.message : "error");
  }
}

/**
 * `/api/web/page-url` (a task's file or a repo file, as a folder URL) and `/api/web/frame-check`.
 * The caller has already checked the token. Returns false for other paths.
 */
export function answerWebPaneRequest(context: WebPageContext, request: IncomingMessage, response: ServerResponse, url: URL): boolean {
  if (request.method !== "GET") return false;
  if (url.pathname === "/api/web/page-url") {
    try {
      sendJsonValue(response, 200, { url: describeWebPageUrl(context.token, resolveWebPageSource(context.repoPath, url.searchParams)) });
    } catch (error) {
      sendJsonValue(response, error instanceof UserError ? 404 : 500, { error: error instanceof Error ? error.message : "error" });
    }
    return true;
  }
  if (url.pathname === "/api/web/frame-check") {
    void checkUrlFraming(url.searchParams.get("url") ?? "", context.port).then((verdict) => sendJsonValue(response, 200, verdict));
    return true;
  }
  return false;
}

function resolveWebPageSource(repoPath: string, params: URLSearchParams): string {
  const taskId = params.get("task");
  if (taskId) {
    const metadata = readTaskMetadata(repoPath, taskId);
    if (!metadata) throw new UserError(`no task ${taskId}`);
    return resolveTaskFilePath(repoPath, taskId, metadata, params.get("key") ?? "");
  }
  return resolveRepoFilePath(repoPath, params.get("path") ?? "", params.has("ignored"));
}

export interface FramingVerdict {
  /** false: nothing answered, or the page says it may not be framed. */
  framable: boolean;
  reason?: string;
}

/** Loopback only: the server reads its own machine's dev servers, never the internet. */
export function isLoopbackUrl(text: string): boolean {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  return host === "localhost" || host.endsWith(".localhost") || host === "::1" || host === "0.0.0.0" || /^127\.\d+\.\d+\.\d+$/.test(host);
}

async function checkUrlFraming(text: string, port: number): Promise<FramingVerdict> {
  if (!isLoopbackUrl(text)) return { framable: true };
  try {
    const answer = await fetch(text, { signal: AbortSignal.timeout(FRAME_CHECK_TIMEOUT_MS), redirect: "follow" });
    void answer.body?.cancel();
    return judgeFramingHeaders(answer.headers.get("x-frame-options"), answer.headers.get("content-security-policy"), port);
  } catch (error) {
    return { framable: false, reason: `Nothing answers at ${text} (${error instanceof Error ? error.message : "error"}).` };
  }
}

/** Whether a page's headers let this server's page (another port of localhost) frame it. */
export function judgeFramingHeaders(frameOptions: string | null, policy: string | null, port: number): FramingVerdict {
  const refused = { framable: false, reason: "This page does not allow being shown inside another page." };
  const options = frameOptions?.trim().toLowerCase();
  if (options === "deny" || options === "sameorigin") return refused;
  const ancestors = /(?:^|;)\s*frame-ancestors\s+([^;]*)/i.exec(policy ?? "")?.[1]?.trim().toLowerCase();
  if (ancestors === undefined) return { framable: true };
  const sources = ancestors.split(/\s+/);
  const ours = [`http://localhost:${port}`, `http://127.0.0.1:${port}`, "http://localhost:*", "http://127.0.0.1:*", "http:", "*"];
  return sources.some((source) => ours.includes(source)) ? { framable: true } : refused;
}

function sendPlainText(response: ServerResponse, status: number, text: string): void {
  response.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
  response.end(text);
}

function sendJsonValue(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify(value));
}

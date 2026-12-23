// What the desktop window asks of its server. A Neutralino window has no popups and no native
// API for the board's page, so its links come here: a page of this board opens another window,
// any other web address opens the system browser. ⌘N is the same request for the board itself.
import open from "open";
import { readNeutralinoAuth, watchWindowClose } from "./desktop_close.js";
import { openBoardWindow } from "./desktop_shell.js";
import { resolveTaskFilePath } from "../store/task_files.js";
import { readTaskMetadata } from "../store/task_metadata.js";
import { isPdfName, resolveWebPageUrlPath, WEB_PAGE_PREFIX } from "./web_page_routes.js";
/** What the system's own app opens. A short list on purpose: `open` would run a script or an app. */
const SYSTEM_APP_DOCUMENT = /\.(pdf|docx|xlsx|pptx|key|numbers|pages)$/i;
/**
 * A page of this server opens in a window (by path), except a web pane's page (`/web-page/...`),
 * which its signature opens without the board's token: [open in browser] means the browser.
 * A web pane's PDF opens in the system's PDF app ([open externally]), and so does a task's document.
 * http, https and mailto go to the browser.
 */
export function chooseDesktopTarget(raw, port) {
    let url;
    try {
        url = new URL(raw);
    }
    catch {
        return null;
    }
    const local = url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) && url.port === String(port);
    if (local && url.pathname.startsWith(WEB_PAGE_PREFIX) && isPdfName(url.pathname))
        return { kind: "document", pathname: url.pathname };
    if (local && url.pathname.startsWith(WEB_PAGE_PREFIX))
        return { kind: "browser", url: url.href };
    const taskDocument = local ? readTaskDocumentTarget(url) : null;
    if (taskDocument)
        return taskDocument;
    if (local) {
        url.searchParams.delete("t");
        return { kind: "window", next: `${url.pathname}${url.search}${url.hash}` };
    }
    if (["http:", "https:", "mailto:"].includes(url.protocol))
        return { kind: "browser", url: url.href };
    return null;
}
/** The document a `/api/tasks/:id/file?key=` link names, or null for another page or kind of file. */
function readTaskDocumentTarget(url) {
    const taskId = /^\/api\/tasks\/([^/]+)\/file$/.exec(url.pathname)?.[1];
    const key = url.searchParams.get("key") ?? "";
    if (!taskId || !SYSTEM_APP_DOCUMENT.test(key))
        return null;
    try {
        return { kind: "taskDocument", taskId: decodeURIComponent(taskId), key };
    }
    catch {
        return null;
    }
}
/** The `next` of a window's first URL: a path on this server, never another site. */
export function readSafeNextPath(next) {
    return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : "/";
}
export function describeWindowUrl(context, next) {
    const url = new URL(`http://127.0.0.1:${context.port}/`);
    url.searchParams.set("t", context.token);
    if (next !== "/")
        url.searchParams.set("next", next);
    return url.href;
}
export function answerDesktopRequest(context, request, response, url) {
    if (request.method !== "POST" || !url.pathname.startsWith("/api/desktop/"))
        return false;
    void readRequestText(request).then(async (text) => {
        const body = parseJsonObject(text);
        if (url.pathname === "/api/desktop/attach")
            return attachWindowCloser(request, response, body);
        const target = url.pathname === "/api/desktop/new-window"
            ? { kind: "window", next: "/" }
            : url.pathname === "/api/desktop/open" && typeof body.url === "string" ? chooseDesktopTarget(body.url, context.port) : null;
        if (!target)
            return sendJson(response, 400, { error: "nothing to open" });
        if (target.kind === "document" || target.kind === "taskDocument") {
            const path = target.kind === "document" ? readWebPageDocumentPath(context.token, target.pathname) : readTaskDocumentPath(context.repoPath, target.taskId, target.key);
            if (!path)
                return sendJson(response, 404, { error: "no such document" });
            await open(path).catch(() => undefined);
        }
        else if (target.kind === "browser")
            await open(target.url).catch(() => undefined);
        else
            await openBoardWindow(describeWindowUrl(context, target.next), { forceBrowser: false, onShellExit: () => undefined });
        sendJson(response, 200, { opened: target.kind });
    });
    return true;
}
/** The file a signed `/web-page/` PDF path names, or null when the signature or the file is wrong. */
function readWebPageDocumentPath(token, pathname) {
    try {
        return resolveWebPageUrlPath(token, pathname);
    }
    catch {
        return null;
    }
}
/** The path of a document the task lists, or null when it is not on the task or is gone. */
function readTaskDocumentPath(repoPath, taskId, key) {
    try {
        const metadata = readTaskMetadata(repoPath, taskId);
        return metadata ? resolveTaskFilePath(repoPath, taskId, metadata, key) : null;
    }
    catch {
        return null;
    }
}
/** The bootstrap page (its own 127.0.0.1 origin) hands over the window's port and token. */
async function attachWindowCloser(request, response, body) {
    const origin = request.headers.origin ?? "";
    if (/^http:\/\/127\.0\.0\.1:\d+$/.test(origin))
        response.setHeader("access-control-allow-origin", origin);
    const auth = readNeutralinoAuth(body);
    if (!auth)
        return sendJson(response, 400, { error: "not a window's port and token" });
    try {
        await watchWindowClose(auth);
        sendJson(response, 200, { attached: true });
    }
    catch (error) {
        sendJson(response, 502, { error: error instanceof Error ? error.message : "could not attach" });
    }
}
function readRequestText(request) {
    return new Promise((resolve) => {
        let text = "";
        request.setEncoding("utf8");
        request.on("data", (chunk) => {
            if (text.length < 64_000)
                text += chunk;
        });
        request.on("end", () => resolve(text));
    });
}
function parseJsonObject(text) {
    try {
        const value = JSON.parse(text);
        return value && typeof value === "object" ? value : {};
    }
    catch {
        return {};
    }
}
function sendJson(response, status, value) {
    response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
    response.end(JSON.stringify(value));
}

// HTTP: the JSON API under /api/, the browser's files everywhere else.
import { existsSync, readFileSync, statSync } from "node:fs";
import { answerDesktopRequest, readSafeNextPath } from "./desktop_routes.js";
import { extname, join, normalize } from "node:path";
import { buildWireRoutes } from "../wire/wire_routes.js";
import { openWorkLog } from "../store/work_log.js";
import { buildHookRoutes } from "../hooks/hook_routes.js";
import { addColumnToBoard, removeColumnFromBoard, setColumnSortOnBoard, renameColumnOnBoard, reorderBoardColumns, UserError, } from "../store/board_file.js";
import { countColumnTasks, createTaskFolder, moveTaskToColumn, moveTasksToColumn, readTaskNotes, renameTask, moveTaskFolderToDeleted, setTaskTags, writeTaskNotes, } from "../store/task_folders.js";
import { linkRepoFileToTask, resolveTaskFilePath, unlinkTaskFile } from "../store/task_files.js";
import { dismissReviewFile } from "../store/reviews.js";
import { readTaskMetadata } from "../store/task_metadata.js";
import { describeTokenCookieName, isRequestAuthorized } from "./access_token.js";
import { answerFileRequest } from "./file_routes.js";
import { answerReviewPictureRequest } from "./review_picture_route.js";
import { buildReviewRoutes } from "./review_routes.js";
import { buildCommitRoutes } from "./commit_routes.js";
import { buildLaneRoutes, putTasksInLaneOfBody } from "./lane_routes.js";
import { buildPaletteRoutes } from "./palette_routes.js";
import { buildProjectRoutes } from "../project/project_routes.js";
import { buildProjectSwitchRoutes } from "../project/project_switch_routes.js";
import { startReplacementServer } from "./server_restart.js";
import { completeTypedPath } from "../repo/path_completion.js";
import { findRepoFiles, resolveRepoFilePath, searchRepoContents } from "../repo/repo_search.js";
import { DONE_COLUMN_ID, readBoardSnapshot } from "./board_snapshot.js";
import { isColumnSort } from "../store/column_sort.js";
import { answerWebPaneRequest, serveWebPageFile, WEB_PAGE_PREFIX } from "./web_page_routes.js";
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".wasm": "application/wasm",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".map": "application/json",
};
/** How a file on a card opens in the browser; anything else shows as text. */
const FILE_CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".pdf": "application/pdf",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".json": "application/json; charset=utf-8",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".zip": "application/zip",
};
export function handleHttpRequest(context, request, response) {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname.startsWith("/api/")) {
        void answerApiRequest(context, request, response, url);
        return;
    }
    if (url.pathname === "/" && url.searchParams.has("t")) {
        // Trade the token in the opened URL for a same-site cookie, and drop it from the address bar.
        if (!isRequestAuthorized(request, context.token, context.port))
            return sendText(response, 403, "wrong token");
        response.writeHead(302, {
            "set-cookie": `${describeTokenCookieName(context.port)}=${context.token}; HttpOnly; SameSite=Strict; Path=/`,
            // A desktop window opened on another page of the board: `next` is a path here.
            location: readSafeNextPath(url.searchParams.get("next")),
        });
        response.end();
        return;
    }
    if (url.pathname.startsWith(WEB_PAGE_PREFIX))
        return serveWebPageFile(context, request, response, url.pathname);
    serveBrowserFile(context.browserDir, url.pathname, response);
}
async function answerApiRequest(context, request, response, url) {
    if (!isRequestAuthorized(request, context.token, context.port))
        return sendJson(response, 403, { error: "not authorized" });
    if (answerFileRequest(context.repoPath, request, response, url))
        return;
    if (answerReviewPictureRequest(context.repoPath, request, response, url))
        return;
    if (answerWebPaneRequest(context, request, response, url))
        return;
    if (answerDesktopRequest(context, request, response, url))
        return;
    const fileMatch = /^\/api\/tasks\/([^/]+)\/file$/.exec(url.pathname);
    if (request.method === "GET" && fileMatch?.[1]) {
        return serveTaskFile(context.repoPath, decodeURIComponent(fileMatch[1]), url.searchParams.get("key") ?? "", response);
    }
    if (request.method === "GET" && url.pathname === "/api/repo/file") {
        try {
            const path = resolveRepoFilePath(context.repoPath, url.searchParams.get("path") ?? "", url.searchParams.has("ignored"));
            response.writeHead(200, {
                "content-type": FILE_CONTENT_TYPES[extname(path).toLowerCase()] ?? "text/plain; charset=utf-8",
                "content-security-policy": "sandbox allow-scripts allow-popups allow-downloads",
                "x-content-type-options": "nosniff",
                "cache-control": "no-store",
            });
            response.end(readFileSync(path));
        }
        catch (error) {
            sendText(response, error instanceof UserError ? 404 : 500, error instanceof Error ? error.message : "error");
        }
        return;
    }
    const gone = new AbortController();
    response.on("close", () => gone.abort());
    const routes = buildApiRoutes(context);
    const method = request.method ?? "GET";
    for (const [routeMethod, pattern, handler] of routes) {
        if (routeMethod !== method)
            continue;
        const match = pattern.exec(url.pathname);
        if (!match)
            continue;
        try {
            const body = method === "GET" ? {} : await readJsonBody(request);
            // A handler may answer later: the wire's broadcast waits on other processes' sockets.
            const result = await handler(match.slice(1).map(decodeURIComponent), body, url, gone.signal);
            return sendJson(response, 200, result ?? { ok: true });
        }
        catch (error) {
            if (error instanceof UserError)
                return sendJson(response, 400, { error: error.message });
            console.error(error);
            return sendJson(response, 500, { error: "internal error" });
        }
    }
    sendJson(response, 404, { error: "no such route" });
}
/** How long the restarted page has to get its answer before this server quits. */
const RESTART_QUIT_DELAY_MS = 400;
function buildApiRoutes({ repoPath, runs, ptys, hooks, stopServer }) {
    return [
        ["POST", /^\/api\/server\/restart$/, async (_, body) => {
                const url = await startReplacementServer(repoPath, body.window === true);
                setTimeout(stopServer, RESTART_QUIT_DELAY_MS);
                return { url };
            }],
        ["GET", /^\/api\/board$/, () => readBoardSnapshot(repoPath, runs)],
        ...buildProjectSwitchRoutes(repoPath),
        ["POST", /^\/api\/tasks$/, (_, body) => {
                const id = createTaskFolder(repoPath, readString(body, "title"), readString(body, "column"), readEnd(body));
                putTasksInLaneOfBody(repoPath, [id], body);
                return { id };
            }],
        ["PATCH", /^\/api\/tasks\/([^/]+)$/, ([id], body) => {
                if (typeof body.title === "string")
                    renameTask(repoPath, id, body.title);
                if (Array.isArray(body.tags))
                    setTaskTags(repoPath, id, body.tags.filter((tag) => typeof tag === "string"));
            }],
        ["POST", /^\/api\/tasks\/move$/, (_, body) => {
                const column = readString(body, "column");
                const ids = Array.isArray(body.ids) ? body.ids.filter((id) => typeof id === "string") : [];
                if (!ids.length)
                    throw new UserError("no tasks to move");
                putTasksInLaneOfBody(repoPath, ids, body);
                moveTasksToColumn(repoPath, ids, column, readNumber(body, "index"), true);
                if (column === DONE_COLUMN_ID)
                    for (const id of ids)
                        runs.stopRunsOfTask(id);
            }],
        ["POST", /^\/api\/tasks\/([^/]+)\/move$/, ([id], body) => {
                const column = readString(body, "column");
                moveTaskToColumn(repoPath, id, column, readNumber(body, "index"), true);
                if (column === DONE_COLUMN_ID)
                    runs.stopRunsOfTask(id);
            }],
        ["POST", /^\/api\/tasks\/([^/]+)\/files$/, ([id], body) => linkRepoFileToTask(repoPath, id, readString(body, "path"))],
        ["DELETE", /^\/api\/tasks\/([^/]+)\/files$/, ([id], _, url) => unlinkTaskFile(repoPath, id, url.searchParams.get("key") ?? "")],
        ["DELETE", /^\/api\/reviews\/([^/]+)\/([^/]+)$/, ([status, fileName]) => dismissReviewFile(repoPath, status, fileName)],
        ["GET", /^\/api\/tasks\/([^/]+)\/notes$/, ([id]) => ({ notes: readTaskNotes(repoPath, id) })],
        ["PUT", /^\/api\/tasks\/([^/]+)\/notes$/, ([id], body) => writeTaskNotes(repoPath, id, readString(body, "notes", true))],
        ["POST", /^\/api\/shells$/, (_params, body) => runs.startRepoShell(typeof body.repo === "string" ? body.repo : ".")],
        ["POST", /^\/api\/tasks\/([^/]+)\/runs$/, ([id], body) => runs.startRunOnTask(id, readAgent(body), typeof body.prompt === "string" && body.prompt.trim() ? body.prompt : undefined, readStartFolder(body))],
        ["DELETE", /^\/api\/tasks\/([^/]+)\/runs\/([^/]+)$/, ([id, runId]) => runs.removeRunOfTask(id, runId)],
        ["POST", /^\/api\/tasks\/([^/]+)\/runs\/([^/]+)\/resume$/, ([id, runId]) => runs.resumeRunOfTask(id, runId)],
        ["PATCH", /^\/api\/tasks\/([^/]+)\/runs\/([^/]+)$/, ([id, runId], body) => runs.renameRunOfTask(id, runId, readString(body, "name"))],
        ["POST", /^\/api\/terminals\/([^/]+)\/stop$/, ([terminalId]) => runs.stopTerminal(terminalId)],
        ["POST", /^\/api\/columns$/, (_, body) => addColumnToBoard(repoPath, readString(body, "label"), typeof body.at === "number" ? body.at : undefined)],
        ["DELETE", /^\/api\/tasks\/([^/]+)$/, ([id]) => deleteTaskAndStopRuns(repoPath, runs, id)],
        ["PUT", /^\/api\/columns\/order$/, (_, body) => {
                const ids = Array.isArray(body.ids) ? body.ids.filter((id) => typeof id === "string") : [];
                reorderBoardColumns(repoPath, ids);
            }],
        ["PATCH", /^\/api\/columns\/([^/]+)$/, ([id], body) => {
                if ("sort" in body) {
                    if (body.sort !== null && !isColumnSort(body.sort))
                        throw new UserError("sort must be alphabetical, numerical, newest_first, oldest_first or null");
                    setColumnSortOnBoard(repoPath, id, body.sort);
                }
                if ("label" in body)
                    renameColumnOnBoard(repoPath, id, readString(body, "label"));
            }],
        ...buildLaneRoutes(repoPath),
        ...buildReviewRoutes(repoPath, runs),
        ...buildCommitRoutes(repoPath, ptys),
        ...buildPaletteRoutes(repoPath),
        ...buildProjectRoutes(repoPath, runs, ptys),
        ...buildHookRoutes(repoPath, hooks),
        ...buildWireRoutes(repoPath, ptys),
        ["POST", /^\/api\/work-log$/, () => openWorkLog(repoPath)],
        ["GET", /^\/api\/repo\/files$/, (_, __, url) => {
                const [query, ignored] = [url.searchParams.get("q") ?? "", url.searchParams.has("ignored")];
                return {
                    files: findRepoFiles(repoPath, query, 50, ignored),
                    ...(url.searchParams.has("complete") ? { completion: completeTypedPath(repoPath, query, ignored) } : {}),
                };
            }],
        ["GET", /^\/api\/repo\/contents$/, async (_, __, url, gone) => ({
                matches: await searchRepoContents(repoPath, url.searchParams.get("q") ?? "", url.searchParams.has("ignored"), gone),
            })],
        ["DELETE", /^\/api\/columns\/([^/]+)$/, ([id]) => {
                if (countColumnTasks(repoPath, id) > 0)
                    throw new UserError("move its cards out first");
                removeColumnFromBoard(repoPath, id);
            }],
    ];
}
/** Delete as moon does: the task's shells and agents stop, and its folder goes to `.deleted/`. */
function deleteTaskAndStopRuns(repoPath, runs, taskId) {
    const metadata = readTaskMetadata(repoPath, taskId);
    if (!metadata)
        throw new UserError(`no task ${taskId}`);
    for (const run of runs.describeTaskRuns(metadata.resources ?? [])) {
        if (run.state === "running_here" && run.terminalId)
            runs.stopTerminal(run.terminalId);
    }
    moveTaskFolderToDeleted(repoPath, taskId);
}
/**
 * A file on a card, opened in a browser tab. Sandboxed: an HTML attachment runs in an opaque
 * origin, so its scripts cannot reach this API with the page's cookie.
 */
function serveTaskFile(repoPath, taskId, key, response) {
    try {
        const metadata = readTaskMetadata(repoPath, taskId);
        if (!metadata)
            throw new UserError(`no task ${taskId}`);
        const path = resolveTaskFilePath(repoPath, taskId, metadata, key);
        response.writeHead(200, {
            "content-type": FILE_CONTENT_TYPES[extname(path).toLowerCase()] ?? "text/plain; charset=utf-8",
            "content-security-policy": "sandbox allow-scripts allow-popups allow-downloads",
            "x-content-type-options": "nosniff",
            "cache-control": "no-store",
        });
        response.end(readFileSync(path));
    }
    catch (error) {
        sendText(response, error instanceof UserError ? 404 : 500, error instanceof Error ? error.message : "error");
    }
}
function serveBrowserFile(browserDir, pathname, response) {
    const relative = pathname === "/" ? "index.html" : pathname === "/review" ? "review.html" : normalize(decodeURIComponent(pathname)).replace(/^[/\\]+/, "");
    const path = join(browserDir, relative);
    if (!path.startsWith(browserDir) || !existsSync(path) || !statSync(path).isFile()) {
        return sendText(response, 404, "not found");
    }
    response.writeHead(200, {
        "content-type": CONTENT_TYPES[extname(path)] ?? "application/octet-stream",
        "cache-control": "no-cache",
    });
    response.end(readFileSync(path));
}
async function readJsonBody(request) {
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
        size += chunk.length;
        if (size > MAX_BODY_BYTES)
            throw new UserError("request too large");
        chunks.push(chunk);
    }
    if (size === 0)
        return {};
    try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed))
            return parsed;
    }
    catch {
        // fall through
    }
    throw new UserError("the body must be a JSON object");
}
function readString(body, key, allowEmpty = false) {
    const value = body[key];
    if (typeof value !== "string" || (!allowEmpty && !value.trim()))
        throw new UserError(`${key} is required`);
    return value;
}
function readNumber(body, key) {
    const value = body[key];
    if (typeof value !== "number" || !Number.isFinite(value))
        throw new UserError(`${key} must be a number`);
    return value;
}
function readEnd(body) {
    return body.end === "bottom" ? "bottom" : "top";
}
function readAgent(body) {
    const agent = body.agent;
    if (agent === "claude" || agent === "codex" || agent === "shell")
        return agent;
    throw new UserError("agent must be claude, codex or shell");
}
/** The repo when a request names no folder, as older pages send none. */
function readStartFolder(body) {
    const opensIn = body.opensIn ?? "repo";
    if (opensIn === "repo" || opensIn === "task_folder")
        return opensIn;
    throw new UserError("opensIn must be repo or task_folder");
}
function sendJson(response, status, value) {
    response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    response.end(JSON.stringify(value));
}
function sendText(response, status, text) {
    response.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
    response.end(text);
}

// WebSockets: /events tells every page the board changed; /pty/:id carries one terminal.
import { WebSocketServer } from "ws";
import { isRequestAuthorized } from "./access_token.js";
export function attachSocketRoutes(server, ptys, token, port) {
    const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
    const eventClients = new Set();
    const fileTabsByPage = new Map();
    const noteFileTabsOfPage = (client, text) => {
        try {
            const message = JSON.parse(text);
            if (message.type === "file_tabs" && Array.isArray(message.paths)) {
                fileTabsByPage.set(client, new Set(message.paths.filter((path) => typeof path === "string")));
            }
        }
        catch {
            // Not a message a page sends.
        }
    };
    server.on("upgrade", (request, socket, head) => {
        if (!isRequestAuthorized(request, token, port) || !isOriginLocal(request, port)) {
            socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
            return;
        }
        const url = new URL(request.url ?? "/", "http://localhost");
        const terminalMatch = /^\/pty\/([A-Za-z0-9-]+)$/.exec(url.pathname);
        if (url.pathname === "/events") {
            sockets.handleUpgrade(request, socket, head, (client) => {
                eventClients.add(client);
                client.on("message", (data) => noteFileTabsOfPage(client, String(data)));
                client.on("close", () => {
                    eventClients.delete(client);
                    fileTabsByPage.delete(client);
                });
            });
        }
        else if (terminalMatch?.[1]) {
            const terminalId = terminalMatch[1];
            sockets.handleUpgrade(request, socket, head, (client) => connectTerminalClient(client, ptys, terminalId));
        }
        else {
            socket.end("HTTP/1.1 404 Not Found\r\n\r\n");
        }
    });
    return {
        broadcastBoardEvent(message) {
            const text = JSON.stringify(message);
            for (const client of eventClients)
                client.send(text);
        },
        isFileTabOpen(path) {
            return [...fileTabsByPage.values()].some((paths) => paths.has(path));
        },
        countBoardPages() {
            return [...eventClients].filter((client) => client.readyState === client.OPEN).length;
        },
    };
}
function connectTerminalClient(client, ptys, terminalId) {
    const session = ptys.findSession(terminalId);
    const send = (message) => {
        if (client.readyState === client.OPEN)
            client.send(JSON.stringify(message));
    };
    if (!session) {
        send({ type: "exit", exitCode: -1 });
        client.close();
        return;
    }
    const replay = session.readReplayOutput();
    if (replay)
        send({ type: "output", data: replay });
    if (!session.isRunning) {
        send({ type: "exit", exitCode: session.exitCode ?? -1 });
        return;
    }
    const detach = session.attachListener({
        onOutput: (data) => send({ type: "output", data }),
        onExit: (exitCode) => send({ type: "exit", exitCode }),
    });
    client.on("close", detach);
    client.on("message", (raw) => {
        const message = parseTerminalClientMessage(raw.toString());
        if (message?.type === "input")
            session.writeInput(message.data);
        if (message?.type === "resize")
            session.resizeTerminal(message.cols, message.rows);
    });
}
function parseTerminalClientMessage(text) {
    try {
        const value = JSON.parse(text);
        if (value.type === "input" && typeof value.data === "string")
            return { type: "input", data: value.data };
        if (value.type === "resize" && typeof value.cols === "number" && typeof value.rows === "number") {
            return { type: "resize", cols: value.cols, rows: value.rows };
        }
    }
    catch {
        // ignore malformed frames
    }
    return null;
}
function isOriginLocal(request, port) {
    const origin = request.headers.origin;
    if (!origin)
        return true; // not a browser
    try {
        const host = new URL(origin).host;
        return host === `127.0.0.1:${port}` || host === `localhost:${port}` || host === `[::1]:${port}`;
    }
    catch {
        return false;
    }
}

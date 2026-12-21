// Closing a desktop window. Neutralino's own close path (exitProcessOnClose) crashes on macOS:
// "dispatch_sync called on queue already owned by current thread" in window::_close, and macOS
// shows a crash report. So the window keeps exitProcessOnClose off, and this server answers its
// `windowClose` event with `app.exit`, the path that quits cleanly.
//
// The bootstrap page hands over its Neutralino port and token (POST /api/desktop/attach, with the
// board's token) before it loads the board, which has no Neutralino API of its own.
import { randomUUID } from "node:crypto";
import WebSocket from "ws";
/** The bootstrap's `{port, token}`, or null when it is not one. */
export function readNeutralinoAuth(body) {
    const { port, token } = body;
    if (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535)
        return null;
    if (typeof token !== "string" || token.length > 512 || !/^[^\s.]+\.[^\s.]+$/.test(token))
        return null;
    return { port, token };
}
/** Neutralino's client puts the token's second part in the socket URL, and the whole token in each call. */
export function describeNeutralinoSocketUrl(auth) {
    return `ws://127.0.0.1:${auth.port}?connectToken=${encodeURIComponent(auth.token.split(".")[1] ?? "")}`;
}
export function describeNeutralinoCall(auth, method, data = {}) {
    return JSON.stringify({ id: randomUUID(), method, data, accessToken: auth.token });
}
/** Connect to a window and quit it with app.exit when it is closed. Resolves once connected. */
export function watchWindowClose(auth) {
    return new Promise((resolve, reject) => {
        const socket = new WebSocket(describeNeutralinoSocketUrl(auth));
        const timer = setTimeout(() => {
            socket.terminate();
            reject(new Error("the window did not answer"));
        }, 3000);
        socket.on("open", () => {
            clearTimeout(timer);
            resolve();
        });
        socket.on("message", (raw) => {
            const message = parseEventMessage(String(raw));
            if (message?.event === "windowClose")
                socket.send(describeNeutralinoCall(auth, "app.exit", { code: 0 }));
        });
        socket.on("error", (error) => {
            clearTimeout(timer);
            reject(error);
        });
    });
}
function parseEventMessage(text) {
    try {
        const value = JSON.parse(text);
        return value && typeof value === "object" ? value : null;
    }
    catch {
        return null;
    }
}

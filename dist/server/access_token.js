// The token every request carries. The PTY socket runs commands, so without it any page open
// in the browser could reach this server; the Host check also stops DNS rebinding.
import { randomBytes, timingSafeEqual } from "node:crypto";
export const TOKEN_HEADER = "x-moontasks-token";
export function createAccessToken() {
    return randomBytes(24).toString("base64url");
}
export function isRequestAuthorized(request, token, port) {
    if (!isHostLocal(request.headers.host, port))
        return false;
    const url = new URL(request.url ?? "/", "http://localhost");
    const given = request.headers[TOKEN_HEADER] ?? url.searchParams.get("t") ?? readTokenCookie(request, port);
    return typeof given === "string" && areTokensEqual(given, token);
}
export function isHostLocal(host, port) {
    return host === `127.0.0.1:${port}` || host === `localhost:${port}` || host === `[::1]:${port}`;
}
/**
 * Cookies ignore the port, so each server names its own: a window switched to another repo's
 * board (another port) leaves the first board's pages signed in.
 */
export function describeTokenCookieName(port) {
    return `moontasks_token_${port}`;
}
function readTokenCookie(request, port) {
    const name = describeTokenCookieName(port);
    for (const part of (request.headers.cookie ?? "").split(";")) {
        const [key, ...value] = part.trim().split("=");
        if (key === name)
            return value.join("=");
    }
    return null;
}
function areTokensEqual(given, expected) {
    const a = Buffer.from(given);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
}

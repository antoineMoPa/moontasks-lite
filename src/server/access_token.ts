// The token every request carries. The PTY socket runs commands, so without it any page open
// in the browser could reach this server; the Host check also stops DNS rebinding.

import { randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";

export const TOKEN_HEADER = "x-moontasks-token";

export function createAccessToken(): string {
  return randomBytes(24).toString("base64url");
}

export function isRequestAuthorized(request: IncomingMessage, token: string, port: number): boolean {
  if (!isHostLocal(request.headers.host, port)) return false;
  const url = new URL(request.url ?? "/", "http://localhost");
  const given = request.headers[TOKEN_HEADER] ?? url.searchParams.get("t") ?? readTokenCookie(request);
  return typeof given === "string" && areTokensEqual(given, token);
}

export function isHostLocal(host: string | undefined, port: number): boolean {
  return host === `127.0.0.1:${port}` || host === `localhost:${port}` || host === `[::1]:${port}`;
}

function readTokenCookie(request: IncomingMessage): string | null {
  const match = /(?:^|;\s*)moontasks_token=([^;]+)/.exec(request.headers.cookie ?? "");
  return match?.[1] ?? null;
}

function areTokensEqual(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

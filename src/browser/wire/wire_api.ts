// The Wire tab's calls to /api/wire (src/wire/wire_routes.ts). The token travels as a cookie.

import type { WireToldResult } from "./wire_words.js";

async function requestWireJson<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? null : JSON.stringify(body),
  });
  const value = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(value.error ?? `${method} ${path} failed (${response.status})`);
  return value;
}

export const wireApi = {
  readWire: () => requestWireJson<{ path: string; text: string; onlyWrittenBy: string }>("GET", "/api/wire"),
  listWorkingAgents: () => requestWireJson<{ handles: string[] }>("GET", "/api/wire/working-agents"),
  broadcastOnWire: (line: string) => requestWireJson<WireToldResult>("POST", "/api/wire/broadcast", { line }),
};

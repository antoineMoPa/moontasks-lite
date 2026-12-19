// What the project screens and menus share: calls to /api/projects and shortened paths.

/** What a server from before Switch Project… answers: the page is newer than the server. */
const OLD_SERVER_ERROR = "no such route";

export async function requestSwitchJson<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? null : JSON.stringify(body),
  });
  const value = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (value.error === OLD_SERVER_ERROR) throw new Error("this board's server started before moontasks-lite was updated: run `moontasks-lite restart` in a shell in this repo, then switch");
  if (!response.ok) throw new Error(value.error ?? `${method} ${path} failed (${response.status})`);
  return value;
}

/** moon's widgets::elide_path: the start and the last two thirds, an ellipsis between. */
export function elidePath(path: string, maxChars: number): string {
  const chars = [...path];
  if (chars.length <= maxChars) return path;
  const keepEnd = Math.floor((maxChars * 2) / 3);
  const keepStart = Math.max(0, maxChars - keepEnd - 1);
  return `${chars.slice(0, keepStart).join("")}…${chars.slice(chars.length - keepEnd).join("")}`;
}

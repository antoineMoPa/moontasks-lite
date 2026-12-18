// Typed calls to /api/files/ (src/server/file_routes.ts). The passphrase only lives in the
// body of the one request it is typed for.

export type FileKind = "text" | "picture" | "binary" | "too_large" | "encrypted";

export interface FileRead {
  path: string;
  absolutePath: string;
  kind: FileKind;
  content?: string;
  version: string;
  unchanged?: boolean;
}

async function requestFilesJson<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? null : JSON.stringify(body),
  });
  const value = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(value.error ?? `${method} ${path} failed (${response.status})`);
  return value;
}

const withPath = (route: string, path: string) => `/api/files/${route}?path=${encodeURIComponent(path)}`;

export const filesApi = {
  listFiles: (includeIgnored: boolean) =>
    requestFilesJson<{ files: string[]; ignored: string[] }>("GET", `/api/files/list${includeIgnored ? "?ignored" : ""}`),
  findFiles: (query: string, includeIgnored: boolean) =>
    requestFilesJson<{ files: string[] }>("GET", `/api/repo/files?q=${encodeURIComponent(query)}${includeIgnored ? "&ignored" : ""}`),
  readFile: (path: string, since?: string) =>
    requestFilesJson<FileRead>("GET", `${withPath("read", path)}${since ? `&since=${encodeURIComponent(since)}` : ""}`),
  /** The path a tab opens a file picked by its absolute path by: the server grants that one file. */
  openPickedFile: (path: string) => requestFilesJson<{ path: string }>("POST", "/api/files/open", { path }),
  /** Creates a file, or a folder for a path ending in `/`, with the folders it lacks. */
  createPath: (path: string) =>
    requestFilesJson<{ path: string; kind: "file" | "folder"; created: boolean }>("POST", "/api/files/create", { path }),
  writeFile: (path: string, content: string) =>
    requestFilesJson<{ version: string }>("PUT", "/api/files/write", { path, content }),
  decryptFile: (path: string, passphrase: string) =>
    requestFilesJson<{ content: string; version: string }>("POST", "/api/files/decrypt", { path, passphrase }),
  writeEncryptedFile: (path: string, content: string, passphrase: string) =>
    requestFilesJson<{ version: string }>("PUT", "/api/files/write-encrypted", { path, content, passphrase }),
};

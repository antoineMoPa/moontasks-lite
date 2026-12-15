// What a file's name says about it, shared by the server and the browser: kept encrypted,
// markdown, a picture, JSON. No node imports, so the browser bundle takes it too.

/**
 * The parts of a file name, between its dots, that say the file is encrypted (moon's
 * ENCRYPTED_NAME_PARTS). Any part after the first counts: `notes.gpg.md` is as much a secret
 * as `notes.md.gpg`, and `gpg.conf` is a plain file.
 */
const ENCRYPTED_NAME_PARTS = ["gpg"];

export function readFileName(filePath: string): string {
  return filePath.slice(filePath.replace(/\\/g, "/").lastIndexOf("/") + 1);
}

/** moon's is_encrypted_name. */
export function isEncryptedName(filePath: string): boolean {
  return readFileName(filePath)
    .split(".")
    .slice(1)
    .some((part) => ENCRYPTED_NAME_PARTS.includes(part.toLowerCase()));
}

export function readExtension(filePath: string): string {
  const name = readFileName(filePath);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/** moon's is_markdown: decides whether a tab opens on the rendered page. */
export function isMarkdownName(filePath: string): boolean {
  return readExtension(filePath) === "md";
}

export function isJsonName(filePath: string): boolean {
  return readExtension(filePath) === "json";
}

export const PICTURE_CONTENT_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  ico: "image/x-icon",
  avif: "image/avif",
};

export function isPictureName(filePath: string): boolean {
  return readExtension(filePath) in PICTURE_CONTENT_TYPES;
}

/**
 * A path written beside a file (a markdown link or picture) as a repo path: against the file's
 * folder, or the repo root for a leading `/` (as GitHub reads it). Null when it climbs out.
 */
export function resolvePathBesideFile(filePath: string, written: string): string | null {
  const fromRoot = written.startsWith("/");
  const parts = fromRoot ? [] : filePath.split("/").slice(0, -1);
  for (const part of (fromRoot ? written.slice(1) : written).split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(part);
  }
  return parts.length ? parts.join("/") : null;
}

/** Whether a link or picture is written as an address of its own (`https:`, `data:`, `//`). */
export function hasUrlScheme(written: string): boolean {
  return /^[A-Za-z][A-Za-z0-9+.-]*:/.test(written) || written.startsWith("//");
}

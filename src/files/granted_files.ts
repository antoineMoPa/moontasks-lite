// Files outside what a file tab may open (in .git, or outside the repo) that a shell asked for
// by name: `moontasks-lite edit` / `moon edit`, git's editor on .git/COMMIT_EDITMSG - or that was
// picked in the palette by its typed path. Only the user's own socket, or a page with the
// board's token, grants one, and only that exact file opens, by its absolute path.

const grantedFiles = new Set<string>();

/** Let file tabs read and write this file (absolute, symlinks resolved) by its absolute path. */
export function grantFileToTabs(absolute: string): void {
  grantedFiles.add(absolute);
}

export function isFileGrantedToTabs(path: string): boolean {
  return grantedFiles.has(path);
}

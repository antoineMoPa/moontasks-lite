// The work log's entries (classic moon's src/native/work_log.rs), shared by the server and the
// file tab. `.moontasks/work-log.org` ends on the line `#now#`; a new entry goes in above it:
// two blank lines, `* <date>`, a rule of fifty `=`, and two blank lines the caret is left on the
// first of. Entries already in the file have this shape to the byte, so new ones keep it.
export const WORK_LOG_REPO_PATH = ".moontasks/work-log.org";
export const NOW_MARKER = "#now#";
/** The rule under an entry's heading: fifty of them. */
const RULE = "=".repeat(50);
/** The lines an entry headed by `stamp` puts into the file, before the marker's line. */
export function describeWorkLogHeader(stamp) {
    return `\n\n* ${stamp}\n${RULE}\n\n\n`;
}
/** Where an entry goes into `text`, or null for a text with no marker: the person's to fix. */
export function findWorkLogInsertion(text, stamp) {
    const marker = text.indexOf(NOW_MARKER);
    if (marker < 0)
        return null;
    const at = text.lastIndexOf("\n", marker - 1) + 1;
    const header = describeWorkLogHeader(stamp);
    return { at, header, caret: at + header.length - 2 };
}

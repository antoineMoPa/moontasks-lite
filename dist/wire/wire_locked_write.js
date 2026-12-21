// Run by a post under the system's lock command: `node wire_locked_write.js <file> <line>`. It
// reads the wire's file, adds the line and writes it back while the lock is held (see
// wire_broadcasts.ts). A line written by hand refuses the post with REFUSED_EXIT_CODE.
import { appendLineToWireFile, REFUSED_EXIT_CODE } from "./wire_broadcasts.js";
import { WireError } from "./wire_lines.js";
const [path, line] = process.argv.slice(2);
try {
    if (!path || line === undefined)
        throw new Error("usage: wire_locked_write.js <file> <line>");
    appendLineToWireFile(path, line);
}
catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(error instanceof WireError ? REFUSED_EXIT_CODE : 1);
}

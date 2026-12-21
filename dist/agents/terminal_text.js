// What a terminal would show for a program's raw output, as plain lines, scrollback included.
// TUIs such as Claude Code draw with cursor moves and erases rather than newlines: stripping
// the codes away leaves one long line, so this replays them on a small screen model instead.
// It knows cursor moves, erases, carriage returns, wrapping and scrolling; colors, modes and
// everything else are dropped. A clear pushes the screen up into the scrollback, as a log
// wants, rather than losing it.
const TAB_WIDTH = 8;
/** A screen the program redraws in place: old rows past this many above it are never touched. */
const MAX_KEPT_ROWS = 20_000;
class TextScreen {
    cols;
    screenRows;
    rows = [{ cells: [], continuesAbove: false }];
    /** The first row of the visible screen; the rows above are scrollback. */
    top = 0;
    row = 0;
    col = 0;
    savedRow = 0;
    savedCol = 0;
    /** The cursor sits past the right edge: the next character wraps first. */
    wrapPending = false;
    constructor(cols, screenRows) {
        this.cols = cols;
        this.screenRows = screenRows;
    }
    printCharacter(character) {
        if (this.wrapPending) {
            this.wrapPending = false;
            this.moveToNextRow(true);
        }
        const cells = this.ensureRow(this.row).cells;
        while (cells.length < this.col)
            cells.push(" ");
        cells[this.col] = character;
        if (this.col >= this.cols - 1)
            this.wrapPending = true;
        else
            this.col += 1;
    }
    feedLine() {
        this.wrapPending = false;
        this.moveToNextRow(false);
    }
    returnCarriage() {
        this.wrapPending = false;
        this.col = 0;
    }
    backspace() {
        this.wrapPending = false;
        this.col = Math.max(0, this.col - 1);
    }
    tab() {
        this.col = Math.min(this.cols - 1, (Math.floor(this.col / TAB_WIDTH) + 1) * TAB_WIDTH);
    }
    /** Reverse index: up one row, the screen scrolling down at its top (approximated as a stop). */
    reverseIndex() {
        this.moveCursorTo(this.row - this.top - 1, this.col);
    }
    /** To a row and column of the visible screen, 0-based. */
    moveCursorTo(screenRow, col) {
        this.wrapPending = false;
        this.row = this.top + Math.max(0, Math.min(this.screenRows - 1, screenRow));
        this.col = Math.max(0, Math.min(this.cols - 1, col));
        this.ensureRow(this.row);
    }
    moveCursorBy(rowDelta, colDelta) {
        this.moveCursorTo(this.row - this.top + rowDelta, this.col + colDelta);
    }
    readScreenRow() {
        return this.row - this.top;
    }
    readCol() {
        return this.col;
    }
    saveCursor() {
        this.savedRow = this.row - this.top;
        this.savedCol = this.col;
    }
    restoreCursor() {
        this.moveCursorTo(this.savedRow, this.savedCol);
    }
    /** CSI K: 0 cursor to end, 1 start to cursor, 2 the whole row. */
    eraseInRow(mode) {
        const cells = this.ensureRow(this.row).cells;
        if (mode === 0)
            cells.length = Math.min(cells.length, this.col);
        else if (mode === 1)
            for (let i = 0; i <= this.col && i < cells.length; i += 1)
                cells[i] = " ";
        else
            cells.length = 0;
    }
    /** CSI J: 0 cursor to end of screen, 1 start of screen to cursor, 2 the whole screen, 3 the scrollback. */
    eraseInScreen(mode) {
        if (mode === 0) {
            this.eraseInRow(0);
            this.rows.length = Math.min(this.rows.length, this.row + 1);
        }
        else if (mode === 1) {
            for (let row = this.top; row < this.row; row += 1)
                this.ensureRow(row).cells.length = 0;
            this.eraseInRow(1);
        }
        else if (mode === 2) {
            // Push what is drawn up into the scrollback, and start a blank screen under it.
            let lastDrawn = this.rows.length - 1;
            while (lastDrawn >= this.top && !this.rows[lastDrawn].cells.some((cell) => cell !== " "))
                lastDrawn -= 1;
            const screenRow = this.row - this.top;
            this.rows.length = lastDrawn + 1;
            this.top = this.rows.length;
            this.moveCursorTo(screenRow, this.col);
        }
        else if (mode === 3) {
            // The scrollback goes: the program redraws all of it next (Claude Code's clear).
            this.rows.splice(0, this.top);
            this.row -= this.top;
            this.top = 0;
        }
    }
    readText() {
        const lines = [];
        for (const row of this.rows) {
            const text = row.cells.join("").replace(/\s+$/u, "");
            if (row.continuesAbove && lines.length)
                lines[lines.length - 1] += text;
            else
                lines.push(text);
        }
        while (lines.length && !lines[lines.length - 1])
            lines.pop();
        return lines.join("\n").replace(/\n{3,}/g, "\n\n");
    }
    moveToNextRow(wrapped) {
        this.row += 1;
        if (wrapped)
            this.col = 0;
        const row = this.ensureRow(this.row);
        if (wrapped)
            row.continuesAbove = true;
        if (this.row - this.top >= this.screenRows)
            this.top = this.row - this.screenRows + 1;
        this.dropOldRows();
    }
    ensureRow(index) {
        while (this.rows.length <= index)
            this.rows.push({ cells: [], continuesAbove: false });
        return this.rows[index];
    }
    dropOldRows() {
        const extra = this.rows.length - MAX_KEPT_ROWS;
        if (extra <= 0)
            return;
        this.rows.splice(0, extra);
        this.top -= extra;
        this.row -= extra;
    }
}
/** The lines a `cols`×`rows` terminal would show for `output`, scrollback first. */
export function renderTerminalText(output, cols, rows) {
    const screen = new TextScreen(Math.max(2, cols), Math.max(1, rows));
    let index = 0;
    while (index < output.length) {
        const code = output.charCodeAt(index);
        if (code === 0x1b) {
            index = applyEscape(screen, output, index);
            continue;
        }
        if (code === 0x0a || code === 0x0b || code === 0x0c)
            screen.feedLine();
        else if (code === 0x0d)
            screen.returnCarriage();
        else if (code === 0x08)
            screen.backspace();
        else if (code === 0x09)
            screen.tab();
        else if (code >= 0x20 && code !== 0x7f) {
            const character = String.fromCodePoint(output.codePointAt(index));
            screen.printCharacter(character);
            index += character.length;
            continue;
        }
        index += 1;
    }
    return screen.readText();
}
/** Apply the escape sequence starting at `start` (an ESC); returns the index past it. */
function applyEscape(screen, output, start) {
    const kind = output[start + 1];
    if (kind === undefined)
        return start + 1;
    if (kind === "[")
        return applyControlSequence(screen, output, start + 2);
    if (kind === "]" || kind === "P" || kind === "_" || kind === "^" || kind === "X")
        return skipStringSequence(output, start + 2);
    if (kind === "7")
        screen.saveCursor();
    else if (kind === "8")
        screen.restoreCursor();
    else if (kind === "M")
        screen.reverseIndex();
    else if (kind === "E") {
        screen.feedLine();
        screen.returnCarriage();
    }
    else if (kind === "D")
        screen.feedLine();
    // A charset choice such as ESC ( B carries one more character.
    else if ("()*+-./#%".includes(kind))
        return start + 3;
    return start + 2;
}
/** OSC, DCS and the like run to BEL or ST. */
function skipStringSequence(output, from) {
    for (let index = from; index < output.length; index += 1) {
        if (output[index] === "\x07")
            return index + 1;
        if (output[index] === "\x1b" && output[index + 1] === "\\")
            return index + 2;
    }
    return output.length;
}
function applyControlSequence(screen, output, from) {
    let index = from;
    while (index < output.length && /[0-?]/.test(output[index]))
        index += 1;
    const parameters = output.slice(from, index);
    while (index < output.length && /[ -/]/.test(output[index]))
        index += 1;
    const final = output[index];
    if (final === undefined)
        return output.length;
    // Private sequences (CSI ? … h, CSI > … c) set modes: nothing a log shows.
    if (/^[<=>?]/.test(parameters))
        return index + 1;
    const numbers = parameters.split(";").map((part) => Number.parseInt(part, 10));
    const first = Number.isFinite(numbers[0]) ? numbers[0] : 0;
    const count = Math.max(1, first);
    switch (final) {
        case "A":
            screen.moveCursorBy(-count, 0);
            break;
        case "B":
        case "e":
            screen.moveCursorBy(count, 0);
            break;
        case "C":
        case "a":
            screen.moveCursorBy(0, count);
            break;
        case "D":
            screen.moveCursorBy(0, -count);
            break;
        case "E":
            screen.moveCursorTo(screen.readScreenRow() + count, 0);
            break;
        case "F":
            screen.moveCursorTo(screen.readScreenRow() - count, 0);
            break;
        case "G":
        case "`":
            screen.moveCursorTo(screen.readScreenRow(), count - 1);
            break;
        case "d":
            screen.moveCursorTo(count - 1, screen.readCol());
            break;
        case "H":
        case "f": {
            const col = Number.isFinite(numbers[1]) ? Math.max(1, numbers[1]) : 1;
            screen.moveCursorTo(count - 1, col - 1);
            break;
        }
        case "J":
            screen.eraseInScreen(first);
            break;
        case "K":
            screen.eraseInRow(first);
            break;
        case "s":
            screen.saveCursor();
            break;
        case "u":
            screen.restoreCursor();
            break;
        default: break;
    }
    return index + 1;
}

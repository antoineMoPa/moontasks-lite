// moon: the line editing chords a shell is sent, ported from classic moon's
// egui_tty/src/terminal/input.rs (LEGACY_EDITING_CHORDS and option_types_the_text).
//
// wterm sends ⌃← as `ESC [ 1 ; 5 D`. readline and zle bind none of it: they take the
// `ESC [ 1` and type the rest, which is where a stray `;5D` in the prompt comes from. What
// they do bind is `ESC b`, so that is what a shell is sent. A program that asked for the
// Kitty keyboard protocol reads the chord itself and gets wterm's encoding instead.

import type { WTerm } from "@wterm/dom";

export interface ChordKey {
  key: string;
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

type Modifier = "ctrl" | "alt" | "meta";

// The modifiers have to match exactly: ⌃⇧← is a selection in whatever reads it, not a word
// motion someone held an extra key for.
const LEGACY_EDITING_CHORDS: ReadonlyArray<{ key: string; modifier: Modifier; bytes: string }> = [
  // Word left and right, and the word behind the cursor.
  { key: "ArrowLeft", modifier: "ctrl", bytes: "\x1bb" },
  { key: "ArrowRight", modifier: "ctrl", bytes: "\x1bf" },
  { key: "Backspace", modifier: "ctrl", bytes: "\x17" },
  // ⌥← and ⌥→ move by word in every macOS text field, and in Terminal.app and iTerm.
  { key: "ArrowLeft", modifier: "alt", bytes: "\x1bb" },
  { key: "ArrowRight", modifier: "alt", bytes: "\x1bf" },
  // The ends of the line, and the whole of it.
  { key: "ArrowLeft", modifier: "meta", bytes: "\x01" },
  { key: "ArrowRight", modifier: "meta", bytes: "\x05" },
  { key: "Backspace", modifier: "meta", bytes: "\x15" },
];

function findHeldModifier(event: ChordKey): Modifier | null {
  if (event.shiftKey) return null;
  const held = [event.ctrlKey && "ctrl", event.altKey && "alt", event.metaKey && "meta"].filter(Boolean);
  return held.length === 1 ? (held[0] as Modifier) : null;
}

/**
 * What a shell is sent for this key, when it is a chord wterm gets wrong for a shell; null
 * leaves the key to wterm.
 */
export function encodeShellEditingChord(event: ChordKey, macos: boolean): string | null {
  const modifier = findHeldModifier(event);
  const chord = LEGACY_EDITING_CHORDS.find((entry) => entry.key === event.key && entry.modifier === modifier);
  if (chord) return chord.bytes;
  if (!macos || !event.altKey || event.ctrlKey || event.metaKey) return null;
  // Option is the meta key: macOS types ∫ for option+b, and a shell binds ESC b, the word
  // motion. The letter comes from the physical key, since event.key holds the symbol.
  const letter = /^Key([A-Z])$/.exec(event.code)?.[1];
  if (letter) return `\x1b${event.shiftKey ? letter : letter.toLowerCase()}`;
  // Anything else option types (option+2 is ™, option+shift+/ is ¿) is the text itself, where
  // wterm would send it after an ESC.
  const chars = Array.from(event.key);
  if (chars.length === 1 && chars[0]!.codePointAt(0)! >= 0x20 && chars[0] !== "\x7f") return event.key;
  return null;
}

/**
 * Whether a key is Ctrl and a letter typed in a terminal: the program's key (⌃K cuts the rest of
 * the line, ⌃R searches the history), which no chord of the page takes. ⌘, Alt and Ctrl+Shift
 * chords still reach the page from a terminal.
 */
export function isControlKeyTypedInTerminal(event: KeyboardEvent): boolean {
  if (!event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false;
  // The code too: a Cyrillic layout types л on the K key.
  if (!/^[a-z]$/i.test(event.key) && !/^Key[A-Z]$/.test(event.code)) return false;
  return event.target instanceof Element && !!event.target.closest(".terminal-tab");
}

/** Send the shell editing chords before wterm's own key handler sees them. */
export function installShellEditingChords(terminal: WTerm, sendTypedInput: (data: string) => void): () => void {
  const macos = /Mac|iPhone|iPad/.test(navigator.platform);
  const sendChordToShell = (event: KeyboardEvent) => {
    if (event.isComposing || event.keyCode === 229) return;
    if ((terminal.bridge?.kittyKeyboardFlags?.() ?? 0) !== 0) return;
    const bytes = encodeShellEditingChord(event, macos);
    if (bytes === null) return;
    event.preventDefault();
    event.stopPropagation();
    terminal.clearSelection();
    sendTypedInput(bytes);
  };
  // Capture on the terminal runs before the listener wterm puts on its hidden textarea.
  terminal.element.addEventListener("keydown", sendChordToShell, true);
  return () => terminal.element.removeEventListener("keydown", sendChordToShell, true);
}

// The text of a file tab: CodeMirror 6, themed to moon's dark palette and syntax inks
// (src/native/theme.rs dark(), editor_style(), SYNTAX_FACES). Read-only until [edit file].

import { Compartment, EditorState, type Extension } from "@codemirror/state";
import {
  drawSelection,
  EditorView,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { bracketMatching, HighlightStyle, indentOnInput, syntaxHighlighting } from "@codemirror/language";
import { tags } from "@lezer/highlight";
import { javascript } from "@codemirror/lang-javascript";
import { rust } from "@codemirror/lang-rust";
import { python } from "@codemirror/lang-python";
import { markdown } from "@codemirror/lang-markdown";
import { json } from "@codemirror/lang-json";
import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { yaml } from "@codemirror/lang-yaml";
import { readExtension, readFileName } from "../../files/file_names.js";
import { TextMinimap } from "./text_minimap.js";

/** moon's SyntaxInks, dark. */
const INKS = {
  keyword: "#f2937a",
  kind: "#7ed0c2",
  function: "#8ab4f8",
  constant: "#c4a2f5",
  number: "#e8a5d8",
  string: "#a9d67f",
  comment: "#7f8b99",
  docComment: "#9aa8b6",
  attribute: "#e7bd58",
  punctuation: "#a9b6c4",
  plain: "#edf3fb",
};

/** Keywords bold, comments italic, doc comments bold italic; every other kind by color alone. */
const MOON_HIGHLIGHT = HighlightStyle.define([
  { tag: [tags.keyword, tags.controlKeyword, tags.definitionKeyword, tags.moduleKeyword, tags.operatorKeyword, tags.modifier, tags.self],
    color: INKS.keyword, fontWeight: "bold" },
  { tag: [tags.typeName, tags.className, tags.namespace, tags.standard(tags.typeName)], color: INKS.kind },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.function(tags.definition(tags.variableName)), tags.macroName],
    color: INKS.function },
  { tag: [tags.bool, tags.null, tags.atom, tags.constant(tags.variableName), tags.special(tags.variableName), tags.labelName],
    color: INKS.constant },
  { tag: [tags.number, tags.integer, tags.float], color: INKS.number },
  { tag: [tags.string, tags.special(tags.string), tags.character, tags.regexp, tags.escape], color: INKS.string },
  { tag: [tags.lineComment, tags.blockComment, tags.comment], color: INKS.comment, fontStyle: "italic" },
  { tag: tags.docComment, color: INKS.docComment, fontWeight: "bold", fontStyle: "italic" },
  { tag: [tags.meta, tags.annotation, tags.attributeName, tags.processingInstruction], color: INKS.attribute },
  { tag: [tags.punctuation, tags.bracket, tags.operator, tags.separator, tags.angleBracket, tags.derefOperator], color: INKS.punctuation },
  { tag: [tags.propertyName, tags.variableName, tags.definition(tags.variableName)], color: INKS.plain },
  // Markdown, read as a page's parts.
  { tag: tags.heading, color: INKS.keyword, fontWeight: "bold" },
  { tag: [tags.link, tags.url], color: INKS.function },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strong, fontWeight: "bold" },
  { tag: tags.monospace, color: INKS.string },
  { tag: tags.quote, color: INKS.docComment },
  { tag: tags.tagName, color: INKS.keyword },
  { tag: tags.invalid, color: "#ff8d83" },
]);

/** moon's editor: transparent on the pane, Hack 12, fringe in muted, selection accent × 0.35. */
const MOON_EDITOR_THEME = EditorView.theme({
  "&": { height: "100%", backgroundColor: "transparent", color: INKS.plain },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "Hack, ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: "12px", lineHeight: "1.5" },
  ".cm-content": { caretColor: "#ee8d68", padding: "2px 0 40vh" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "#ee8d68", borderLeftWidth: "2px" },
  ".cm-gutters": { backgroundColor: "transparent", color: "#a9b6c4", border: "none", fontSize: "11px" },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 10px 0 6px", opacity: ".7" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "#edf3fb" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection":
    { backgroundColor: "rgba(238,141,104,.35) !important" },
  ".cm-selectionMatch": { backgroundColor: "rgba(238,141,104,.18)" },
  ".cm-searchMatch": { backgroundColor: "rgba(238,141,104,.35)" },
  ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: "#ee8d68", color: "#10141c" },
  "&.cm-focused .cm-matchingBracket": { backgroundColor: "rgba(126,208,194,.25)" },
  ".cm-panels": { backgroundColor: "#121822", color: "#edf3fb", borderColor: "#303b4b" },
  ".cm-panels.cm-panels-top": { borderBottom: "1px solid #303b4b" },
  ".cm-panel.cm-search input, .cm-panel.cm-search button": { fontSize: "12px" },
  ".cm-textfield": { backgroundColor: "#0d121a", border: "1px solid #303b4b", borderRadius: "4px", color: "#edf3fb" },
  ".cm-button": { backgroundImage: "none", backgroundColor: "#202938", border: "1px solid #303b4b", borderRadius: "4px", color: "#edf3fb" },
}, { dark: true });

/** The grammar a file is read with, by its name. */
export function pickLanguageOfPath(filePath: string): Extension {
  const name = readFileName(filePath).replace(/\.gpg$/i, "");
  switch (readExtension(name)) {
    case "ts": case "mts": case "cts": return javascript({ typescript: true });
    case "tsx": return javascript({ typescript: true, jsx: true });
    case "js": case "mjs": case "cjs": return javascript();
    case "jsx": return javascript({ jsx: true });
    case "rs": return rust();
    case "py": return python();
    case "md": case "markdown": return markdown();
    case "json": case "jsonc": return json();
    case "css": return css();
    case "html": case "htm": return html();
    case "yaml": case "yml": return yaml();
    default: return [];
  }
}

export interface CodeEditorHooks {
  onTextChanged(): void;
  /** ⌘S, wherever the caret is. */
  onSaveAsked(): void;
}

export class CodeEditor {
  readonly view: EditorView;
  private readonly editable = new Compartment();
  private readonly minimap: TextMinimap;

  constructor(parent: HTMLElement, filePath: string, hooks: CodeEditorHooks) {
    this.view = new EditorView({
      parent,
      state: EditorState.create({
        doc: "",
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightSpecialChars(),
          history(),
          drawSelection(),
          indentOnInput(),
          bracketMatching(),
          highlightSelectionMatches(),
          search({ top: true }),
          syntaxHighlighting(MOON_HIGHLIGHT),
          MOON_EDITOR_THEME,
          pickLanguageOfPath(filePath),
          this.editable.of(describeEditable(false)),
          keymap.of([
            { key: "Mod-s", preventDefault: true, run: () => (hooks.onSaveAsked(), true) },
            ...searchKeymap,
            ...historyKeymap,
            ...defaultKeymap,
            indentWithTab,
          ]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) hooks.onTextChanged();
            if (update.docChanged || update.geometryChanged) this.minimap.scheduleDrawing();
          }),
        ],
      }),
    });
    this.minimap = new TextMinimap(parent, this.view);
  }

  readText(): string {
    return this.view.state.doc.toString();
  }

  /** Show a new text by changing only the part that differs, so the caret and scroll stay. */
  replaceText(written: string): void {
    const old = this.readText();
    // The editor holds every line break as \n: compare against the same.
    const text = written.replace(/\r\n?/g, "\n");
    if (text === old) return;
    const shorter = Math.min(old.length, text.length);
    let start = 0;
    while (start < shorter && old[start] === text[start]) start += 1;
    let same = 0;
    while (same < shorter - start && old[old.length - 1 - same] === text[text.length - 1 - same]) same += 1;
    this.view.dispatch({ changes: { from: start, to: old.length - same, insert: text.slice(start, text.length - same) } });
  }

  /** Scroll line `line` (from 1) to the middle and select it. */
  revealLine(line: number): void {
    const doc = this.view.state.doc;
    const at = doc.line(Math.min(Math.max(line, 1), doc.lines));
    this.view.dispatch({ selection: { anchor: at.from, head: at.to }, effects: EditorView.scrollIntoView(at.from, { y: "center" }) });
  }

  /** Type `text` in at `at` (an undoable edit), leave the caret at `caret` and scroll to it. */
  insertTextAt(at: number, text: string, caret: number): void {
    this.view.dispatch({
      changes: { from: at, insert: text },
      selection: { anchor: caret },
      effects: EditorView.scrollIntoView(caret, { y: "center" }),
      userEvent: "input",
    });
    this.view.focus();
  }

  setEditable(editable: boolean): void {
    this.view.dispatch({ effects: this.editable.reconfigure(describeEditable(editable)) });
    if (editable) this.view.focus();
  }

  destroyEditor(): void {
    this.minimap.destroyMinimap();
    this.view.destroy();
  }
}

/** View mode is read-only but still focusable, so the caret, selection and ⌘F work in it. */
function describeEditable(editable: boolean): Extension {
  return EditorState.readOnly.of(!editable);
}

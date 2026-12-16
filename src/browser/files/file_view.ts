// One file tab (moon's file_pane.rs and drawing.rs): the tree at its left, a header with the
// path and the pane's buttons, and the file - text in CodeMirror, a markdown file's rendered
// page, a JSON tree, a picture, or the passphrase question of an encrypted file.
//
// A file opens read-only; [edit file] makes it editable. ⌘S saves. A file another program
// wrote under the tab is shown at once when nothing typed would be lost, and held back
// otherwise, the header saying "changed on disk" until [reload] or [save] settles it (on_disk.rs).

import { createElement, showError } from "../dom_helpers.js";
import { isEncryptedName, isJsonName, isMarkdownName, readFileName } from "../../files/file_names.js";
import { CodeEditor } from "./code_editor.js";
import { findWorkLogInsertion, NOW_MARKER, WORK_LOG_REPO_PATH } from "../../files/work_log_entry.js";
import { filesApi, type FileKind, type FileRead } from "./files_api.js";
import { FileTreeView, sharedFileTree } from "./file_tree.js";
import { fillJsonTree } from "./json_tree.js";
import { describePictureUrl, fillMarkdownPage } from "./markdown_page.js";
import { createQuietButton, PassphraseAsk } from "./passphrase_ask.js";

/** How often a file tab on screen reads its file again (moon's DISK_CHECK_INTERVAL). */
const DISK_CHECK_INTERVAL_MS = 1000;

const WRITTEN_ELSEWHERE_NOTE = "changed on disk";
const ENCRYPTED_NOTE = "encrypted · gpg";
const RELOAD_CONFIRM_LABEL = "[reload · discard edits]";

export interface FileViewHost {
  openFileInTab(path: string): void;
  /** The tab's title, hover or unsaved dot may have changed. */
  onTabLooksChanged(): void;
}

export class FileView {
  readonly element: HTMLElement;
  absolutePath: string;
  closeConfirmed = false;
  private kind: FileKind | null = null;
  private saved: string | null = null;
  private version = "";
  /** The last version a disk check saw, held back or not: what the next check asks against. */
  private seenVersion = "";
  private editor: CodeEditor | null = null;
  private readonly markdown: boolean;
  private readonly json: boolean;
  private readonly encrypted: boolean;
  private previewing: boolean;
  private editing = false;
  private treeing = false;
  private saving = false;
  private writtenElsewhere: FileRead | null = null;
  private reloadConfirmed = false;
  private writesSent = 0;
  private error: string | null = null;
  private ask: PassphraseAsk | null = null;
  private visible = false;
  private checking = false;
  private timer: number | null = null;
  private wasDirty = false;
  /** A line asked to be put on screen, once the text is there. */
  private lineToReveal: number | null = null;
  /** A work log entry asked for, put in once the text is there. */
  private workLogStampWaiting: string | null = null;
  /** `edit --wait` from a shell (git's editor): the tab opens editing, caret in the text. */
  private editingWaiting = false;
  /** The text the rendered page was last made from, so it is made again only when it changed. */
  private pageRenderedFrom: string | null = null;
  private readonly tree: FileTreeView;
  /** The work log's tab keeps its own [files] switch, off at first; null: the shared one. */
  private ownTreeShown: boolean | null;
  private readonly unsubscribeHeader: () => void;
  private readonly header: HTMLElement;
  private readonly errorLine: HTMLElement;
  private readonly askSlot: HTMLElement;
  private readonly editorHost: HTMLElement;
  private readonly pageHost: HTMLElement;
  private readonly jsonHost: HTMLElement;
  private readonly pictureHost: HTMLElement;
  private readonly statusHost: HTMLElement;

  constructor(readonly path: string, private readonly host: FileViewHost) {
    this.absolutePath = path;
    this.markdown = isMarkdownName(path);
    this.json = isJsonName(path);
    this.encrypted = isEncryptedName(path);
    this.previewing = this.markdown;
    this.header = createElement("div", { class: "file-header" });
    this.errorLine = createElement("div", { class: "file-error hidden" });
    this.askSlot = createElement("div", { class: "file-ask-slot" });
    this.editorHost = createElement("div", { class: "file-editor hidden" });
    this.pageHost = createElement("div", { class: "md-page hidden" });
    this.jsonHost = createElement("div", { class: "file-json hidden" });
    this.pictureHost = createElement("div", { class: "file-picture hidden" });
    this.statusHost = createElement("div", { class: "file-status" });
    const body = createElement(
      "div",
      { class: "file-body" },
      this.header,
      this.errorLine,
      this.askSlot,
      createElement("div", { class: "file-content" }, this.statusHost, this.editorHost, this.pageHost, this.jsonHost, this.pictureHost),
    );
    this.ownTreeShown = path === WORK_LOG_REPO_PATH ? false : null;
    this.tree = new FileTreeView(
      path,
      { openFileFromTree: (target) => host.openFileInTab(target) },
      () => this.element.getBoundingClientRect().width,
      () => this.isFileTreeShown(),
    );
    this.element = createElement("div", { class: "file-tab" }, this.tree.element, body);
    this.listenForFileKeys();
    // [files] on any tab shows or hides the tree on every tab: their headers follow.
    this.unsubscribeHeader = sharedFileTree.subscribeRedraw(() => this.drawFileHeader());
    this.drawFileView();
    void this.loadFileFromDisk();
  }

  private isFileTreeShown(): boolean {
    return this.ownTreeShown ?? sharedFileTree.shown;
  }

  /** [files] / [hide files]: on the work log's tab, only that tab; elsewhere, every file tab. */
  private toggleFileTree(): void {
    if (this.ownTreeShown !== null) {
      this.ownTreeShown = !this.ownTreeShown;
      this.tree.drawFileTree();
      this.drawFileHeader();
      return;
    }
    sharedFileTree.shown = !sharedFileTree.shown;
    sharedFileTree.saveTreeState();
    sharedFileTree.redrawAllTrees();
  }

  readTabTitle(): string {
    return readFileName(this.path);
  }

  isDirty(): boolean {
    return this.saved !== null && this.editor !== null && this.editor.readText() !== this.saved;
  }

  private isReadOnlyKind(): boolean {
    return this.kind === "picture" || this.kind === "binary" || this.kind === "too_large";
  }

  /** ⌘S anywhere in the tab, ⌘F kept for the editor's own search, mouse back / forward. */
  private listenForFileKeys(): void {
    this.element.addEventListener("keydown", (event) => {
      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.key.toLowerCase() === "s") {
        event.preventDefault();
        event.stopPropagation();
        this.saveFile();
      }
      if (mod && event.key.toLowerCase() === "f" && (event.target as HTMLElement).closest(".cm-editor")) event.stopPropagation();
    });
    this.element.addEventListener("mouseup", (event) => {
      if (event.button !== 3 && event.button !== 4) return;
      const path = sharedFileTree.stepThroughHistory(event.button === 3 ? -1 : 1);
      if (path) this.host.openFileInTab(path);
    });
  }

  /** The pane became the front tab of its frame, or stopped being it. */
  setFileVisible(visible: boolean): void {
    this.visible = visible;
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
    if (!visible) return;
    sharedFileTree.revealFileInTree(this.path);
    sharedFileTree.noteFileShown(this.path);
    sharedFileTree.refreshFileListIfStale();
    this.tree.drawFileTree();
    this.timer = window.setInterval(() => this.followTheDisk(), DISK_CHECK_INTERVAL_MS);
  }

  disposeFileView(): void {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.tree.disposeFileTree();
    this.unsubscribeHeader();
    this.editor?.destroyEditor();
    this.ask = null;
  }

  private async loadFileFromDisk(): Promise<void> {
    try {
      const read = await filesApi.readFile(this.path);
      this.absolutePath = read.absolutePath;
      this.kind = read.kind;
      this.version = this.seenVersion = read.version;
      if (read.kind === "encrypted") this.showPassphraseAsk("opening");
      else if (read.kind === "text") this.takeWhatIsOnDisk(read.content ?? "", read.version);
      this.host.onTabLooksChanged();
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error);
    }
    this.drawFileView();
    this.addWaitingWorkLogEntry();
    this.startWaitingEditing();
  }

  /** Open the text editable, as soon as it is loaded. */
  openForEditing(): void {
    this.editingWaiting = true;
    this.startWaitingEditing();
  }

  private startWaitingEditing(): void {
    if (!this.editingWaiting || this.saved === null || this.kind !== "text") return;
    this.editingWaiting = false;
    if (!this.editing) this.switchToEditing();
  }

  /**
   * classic moon's add_work_log_entry: a dated entry typed in above `#now#`, the tab editing
   * with the caret under the rule. Typed, not written: saving stays the person's.
   */
  addWorkLogEntry(stamp: string): void {
    this.workLogStampWaiting = stamp;
    this.addWaitingWorkLogEntry();
  }

  private addWaitingWorkLogEntry(): void {
    const stamp = this.workLogStampWaiting;
    if (stamp === null || this.saved === null || this.kind !== "text") return;
    this.workLogStampWaiting = null;
    const editor = this.ensureCodeEditor();
    const insertion = findWorkLogInsertion(editor.readText(), stamp);
    if (!insertion) return showError(new Error(`no "${NOW_MARKER}" line in ${this.path}: a new entry goes in above it`));
    if (!this.editing) this.switchToEditing();
    editor.insertTextAt(insertion.at, insertion.header, insertion.caret);
  }

  /** Show the file as a read has it, the way opening it does (moon's take_what_is_on_disk). */
  private takeWhatIsOnDisk(content: string, version: string): void {
    this.saved = content;
    this.version = this.seenVersion = version;
    this.ensureCodeEditor().replaceText(content);
    this.error = null;
    this.writtenElsewhere = null;
    this.reloadConfirmed = false;
    this.wasDirty = false;
    this.host.onTabLooksChanged();
  }

  private ensureCodeEditor(): CodeEditor {
    if (this.editor) return this.editor;
    this.editor = new CodeEditor(this.editorHost, this.path, {
      onTextChanged: () => this.followTheText(),
      onSaveAsked: () => this.saveFile(),
    });
    this.editor.setEditable(this.editing);
    return this.editor;
  }

  /** Typing: the unsaved dot and the header follow, without redrawing the editor. */
  private followTheText(): void {
    const dirty = this.isDirty();
    this.closeConfirmed = false;
    if (dirty === this.wasDirty) return;
    this.wasDirty = dirty;
    this.drawFileHeader();
    this.host.onTabLooksChanged();
  }

  /** Read the file again to see whether something other than this tab wrote it. */
  private followTheDisk(): void {
    sharedFileTree.refreshFileListIfStale();
    if (!this.visible || this.checking || this.saving || this.saved === null || this.kind !== "text") return;
    this.checking = true;
    const writesSent = this.writesSent;
    filesApi.readFile(this.path, this.seenVersion).then((read) => {
      // A check that started before a write can bring back the file from before it.
      if (this.writesSent !== writesSent || read.unchanged) return;
      this.seenVersion = read.version;
      this.answerDiskCheck(read);
    }, () => {
      // A failed read says nothing about who wrote the file: the next check reads again.
    }).finally(() => {
      this.checking = false;
    });
  }

  /** moon's disk_answered: a clean tab takes the file; one with edits holds it back. */
  private answerDiskCheck(read: FileRead): void {
    if (read.kind !== "text" || read.content === undefined) return;
    if (read.content === this.saved) {
      this.version = read.version;
      if (this.writtenElsewhere) {
        this.writtenElsewhere = null;
        this.reloadConfirmed = false;
        this.drawFileHeader();
      }
      return;
    }
    if (this.isDirty()) {
      this.writtenElsewhere = read;
      this.drawFileHeader();
      return;
    }
    this.takeWhatIsOnDisk(read.content, read.version);
    this.drawFileView();
  }

  /** [reload] takes two presses, the first turning the button into the question. */
  private reloadFile(): void {
    if (!this.reloadConfirmed) {
      this.reloadConfirmed = true;
      this.drawFileHeader();
      return;
    }
    const read = this.writtenElsewhere;
    if (!read || read.content === undefined) return;
    this.takeWhatIsOnDisk(read.content, read.version);
    this.drawFileView();
  }

  saveFile(): void {
    if (this.saving || this.isReadOnlyKind() || !this.editor || !this.isDirty()) return;
    // An encrypted file is only written encrypted, with a passphrase asked each time.
    if (this.encrypted) return this.showPassphraseAsk("saving");
    void this.writeFileToDisk(null);
  }

  private async writeFileToDisk(passphrase: string | null): Promise<void> {
    const content = this.editor!.readText();
    this.saving = true;
    this.writesSent += 1;
    this.drawFileHeader();
    try {
      const written = passphrase === null
        ? await filesApi.writeFile(this.path, content)
        : await filesApi.writeEncryptedFile(this.path, content, passphrase);
      // What is on disk is what was sent, not whatever has been typed since.
      this.saved = content;
      this.version = this.seenVersion = written.version;
      this.error = null;
      this.writtenElsewhere = null;
      this.reloadConfirmed = false;
      this.wasDirty = this.isDirty();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (passphrase !== null) throw error;
      this.error = message;
      showError(new Error(`could not save ${this.path}: ${message}`));
    } finally {
      this.saving = false;
      this.host.onTabLooksChanged();
      this.drawFileView();
    }
  }

  private showPassphraseAsk(kind: "opening" | "saving"): void {
    if (this.ask) return;
    this.ask = new PassphraseAsk(kind, {
      onPassphraseGiven: async (passphrase) => {
        if (kind === "opening") {
          const { content, version } = await filesApi.decryptFile(this.path, passphrase);
          this.ask = null;
          this.takeWhatIsOnDisk(content, version);
        } else {
          await this.writeFileToDisk(passphrase);
          this.ask = null;
        }
        this.drawFileView();
      },
      onAskCancelled: () => {
        this.ask = null;
        this.drawFileView();
      },
    });
    this.drawFileView();
    this.ask.focusAsk();
  }

  /** Put a line on screen: the text is what shows it, so a markdown file leaves its page. */
  revealLine(line: number): void {
    this.lineToReveal = line;
    this.previewing = false;
    this.drawFileView();
  }

  private switchToEditing(): void {
    this.editing = true;
    this.previewing = false;
    this.treeing = false;
    this.drawFileView();
    this.ensureCodeEditor().setEditable(true);
  }

  drawFileView(): void {
    this.drawFileHeader();
    this.tree.drawFileTree();
    this.errorLine.classList.toggle("hidden", !this.error);
    this.errorLine.textContent = this.error ?? "";
    this.askSlot.replaceChildren(...(this.ask ? [this.ask.element] : []));
    const hidesTheText = this.ask?.kind === "opening";
    const loaded = this.saved !== null;
    const show = (shown: HTMLElement | null) => {
      for (const part of [this.statusHost, this.editorHost, this.pageHost, this.jsonHost, this.pictureHost]) {
        part.classList.toggle("hidden", part !== shown);
      }
    };
    if (hidesTheText || (this.error && !loaded && this.kind !== "picture")) return show(null);
    if (this.kind === "picture") {
      if (!this.pictureHost.firstChild) {
        this.pictureHost.append(createElement("img", { src: describePictureUrl(this.path), alt: this.path }));
      }
      return show(this.pictureHost);
    }
    if (this.kind === "binary" || this.kind === "too_large") {
      this.statusHost.textContent = this.kind === "binary" ? "This file is not text." : "This file is too large to open here.";
      return show(this.statusHost);
    }
    if (!loaded) {
      this.statusHost.replaceChildren(createElement("span", { class: "file-spinner" }));
      return show(this.statusHost);
    }
    if (this.markdown && this.previewing) {
      const text = this.editor?.readText() ?? this.saved ?? "";
      if (text !== this.pageRenderedFrom) {
        this.pageRenderedFrom = text;
        fillMarkdownPage(this.pageHost, this.path, text, (path) => this.host.openFileInTab(path));
      }
      return show(this.pageHost);
    }
    if (this.json && this.treeing) {
      fillJsonTree(this.jsonHost, this.editor?.readText() ?? "");
      return show(this.jsonHost);
    }
    show(this.editorHost);
    if (this.lineToReveal !== null && this.editor) {
      this.editor.revealLine(this.lineToReveal);
      this.lineToReveal = null;
    }
  }

  /** moon's header: [files] and the path at the left; notes, toggles, [reload] and [save] at the right. */
  private drawFileHeader(): void {
    const loaded = this.saved !== null;
    const dirty = this.isDirty();
    const treeShown = this.isFileTreeShown();
    const where = this.ownTreeShown === null ? "on every file tab" : "on this tab";
    const left = createElement(
      "div",
      { class: "file-header-left" },
      createQuietButton(
        treeShown ? "[hide files]" : "[files]",
        treeShown ? `Put the tree of the repo's files away, ${where}` : `Show the repo's files in a tree beside the text, ${where}`,
        () => this.toggleFileTree(),
      ),
      createElement("strong", { class: "file-path", title: this.absolutePath }, this.path),
    );
    const right = createElement("div", { class: "file-header-right" });
    const note = (text: string, kind: "muted" | "warn", hover = "") =>
      right.append(createElement("span", { class: `file-note ${kind}`, title: hover }, text));
    if (this.writtenElsewhere && !this.saving) {
      note(WRITTEN_ELSEWHERE_NOTE, "warn", "Another program wrote this file after it was opened here, while it had unsaved edits. [reload] shows its version and discards yours; [save] writes yours over it.");
    } else if (dirty) note(this.saving ? "saving…" : "unsaved", "warn");
    if (this.encrypted) {
      note(ENCRYPTED_NOTE, "muted", "This file is kept encrypted with gpg. It is decrypted with its passphrase as it opens, and every save encrypts it again with that passphrase - it is never written in the clear.");
    }
    if (loaded && !this.editing) {
      right.append(createQuietButton("[edit file]", "Edit the file as text", () => this.switchToEditing()));
    }
    if (loaded && this.markdown && this.editing) {
      right.append(createQuietButton(this.previewing ? "[edit]" : "[preview]", this.previewing ? "Edit the file as text" : "Render the markdown", () => {
        this.previewing = !this.previewing;
        this.drawFileView();
      }));
    }
    if (loaded && this.json && !this.previewing) {
      right.append(createQuietButton(this.treeing ? "[text]" : "[tree]", this.treeing ? "Show the file as text" : "Show the JSON as a tree whose parts fold", () => {
        this.treeing = !this.treeing;
        this.drawFileView();
      }));
    }
    if (this.writtenElsewhere && !this.saving) {
      right.append(createQuietButton(
        this.reloadConfirmed ? RELOAD_CONFIRM_LABEL : "[reload]",
        this.reloadConfirmed ? "Press again to discard your edits and show the file as it is on disk" : "Show the file as it is on disk, discarding your edits",
        () => this.reloadFile(),
      ));
    }
    if (dirty && !this.saving && !this.isReadOnlyKind()) {
      right.append(createQuietButton("[save]", "Write the file (⌘S)", () => this.saveFile()));
    }
    this.header.replaceChildren(left, right);
  }
}

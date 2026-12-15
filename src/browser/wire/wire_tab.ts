// The Wire tab, as moon's src/native/wire.rs: `.moontasks/messageboard.txt` in a file tab that
// follows the file as agents post and saves nothing (the post command is its only writer), with
// moon's broadcast composer under the text: who the line reaches, counted every 2 s, a box and
// [send]. Enter sends. The line is typed into every working agent and kept signed @you.

import { openSocket } from "../api_client.js";
import { createElement } from "../dom_helpers.js";
import { CodeEditor } from "../files/code_editor.js";
import { openFileInTab } from "../files/file_opening.js";
import { FileTreeView, sharedFileTree } from "../files/file_tree.js";
import { createQuietButton } from "../files/passphrase_ask.js";
import type { FramesLayout, Id } from "../frames/frames_layout.js";
import type { FramePane, FramesView } from "../frames/frames_view.js";
import { describeRecipients, describeSentLine, canSendDraft, type WireToldResult } from "./wire_words.js";
import { wireApi } from "./wire_api.js";
import "../files/files.css";
import "./wire.css";

export const OPEN_WIRE_EVENT = "moontasks:open-wire";
const WIRE_REPO_PATH = ".moontasks/messageboard.txt";
const WORKING_AGENTS_COUNT_INTERVAL_MS = 2000;
const REFETCH_SETTLE_MS = 100;

/** The palette's `wire` (moon's CommandAction::OpenWire): the tab already open, or a new one. */
export function openWireTab(): void {
  document.dispatchEvent(new CustomEvent(OPEN_WIRE_EVENT));
}

export interface WireTabHost {
  layout: FramesLayout<FramePane>;
  frames: FramesView;
  openSidePane(payload: FramePane): Id;
}

export function installWireTab(host: WireTabHost): void {
  let open: { paneId: Id; tab: WireTab } | null = null;
  document.addEventListener(OPEN_WIRE_EVENT, () => {
    if (open && host.layout.panes.has(open.paneId)) return host.frames.focusFramePane(open.paneId);
    const tab = new WireTab();
    const paneId = host.openSidePane({
      title: "messageboard.txt",
      hover: WIRE_REPO_PATH,
      element: tab.element,
      closable: true,
      setPaneVisible: (visible) => tab.setWireVisible(visible),
      onPaneClosed: () => {
        tab.disposeWireTab();
        open = null;
      },
    });
    open = { paneId, tab };
    tab.setWireVisible(true);
  });
}

class WireTab {
  readonly element: HTMLElement;
  private readonly header = createElement("div", { class: "file-header" });
  private readonly errorLine = createElement("div", { class: "file-error hidden" });
  private readonly editorHost = createElement("div", { class: "file-editor" });
  private readonly recipients = createElement("div", { class: "wire-recipients" });
  private readonly draft = createElement("input", {
    class: "wire-draft",
    placeholder: "Broadcast message to running agents",
    spellcheck: "false",
    "aria-label": "Broadcast message to running agents",
  });
  private readonly sendButton: HTMLButtonElement;
  private readonly composerNote = createElement("div", { class: "wire-composer-note hidden" });
  private readonly tree: FileTreeView;
  private readonly editor: CodeEditor;
  private readonly unsubscribeHeader: () => void;
  private absolutePath = WIRE_REPO_PATH;
  private onlyWrittenBy = "moontasks-lite wire post";
  private workingAgents: number | null = null;
  private sending = false;
  private countTimer: number | null = null;
  private refetchTimer: number | null = null;
  private socket: WebSocket | null = null;
  private disposed = false;

  constructor() {
    this.sendButton = createQuietButton(
      "[send]",
      "Type this line into the shell of every running agent whose card is not in DONE, and keep it on the wire signed @you",
      () => void this.sendDraft(),
    );
    this.sendButton.classList.add("wire-send");
    const composer = createElement(
      "div",
      { class: "wire-composer" },
      this.recipients,
      createElement("div", { class: "wire-composer-row" }, this.draft, this.sendButton),
      this.composerNote,
    );
    const body = createElement(
      "div",
      { class: "file-body wire-body" },
      this.header,
      this.errorLine,
      createElement("div", { class: "file-content" }, this.editorHost),
      composer,
    );
    this.tree = new FileTreeView(WIRE_REPO_PATH, { openFileFromTree: (target) => openFileInTab(target) }, () => this.element.getBoundingClientRect().width);
    this.element = createElement("div", { class: "file-tab wire-tab" }, this.tree.element, body);
    this.editor = new CodeEditor(this.editorHost, "messageboard.txt", { onTextChanged: () => undefined, onSaveAsked: () => undefined });
    this.editor.setEditable(false);
    this.draft.addEventListener("input", () => this.drawComposer());
    this.draft.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.isComposing) return;
      event.preventDefault();
      void this.sendDraft();
    });
    this.unsubscribeHeader = sharedFileTree.subscribeRedraw(() => this.drawWireHeader());
    this.drawWireHeader();
    this.drawComposer();
    this.listenForBoardChanges();
    void this.loadWireText();
  }

  /** Counted while the tab shows, as moon asks only while the wire is drawn. */
  setWireVisible(visible: boolean): void {
    if (visible && this.countTimer === null) {
      void this.countWorkingAgents();
      this.countTimer = window.setInterval(() => void this.countWorkingAgents(), WORKING_AGENTS_COUNT_INTERVAL_MS);
    } else if (!visible && this.countTimer !== null) {
      window.clearInterval(this.countTimer);
      this.countTimer = null;
    }
    if (visible) void this.loadWireText();
  }

  disposeWireTab(): void {
    this.disposed = true;
    this.setWireVisible(false);
    if (this.refetchTimer !== null) window.clearTimeout(this.refetchTimer);
    this.socket?.close();
    this.tree.disposeFileTree();
    this.unsubscribeHeader();
    this.editor.destroyEditor();
  }

  /** The board's change events: an agent posted, so the text is read again. */
  private listenForBoardChanges(): void {
    if (this.disposed) return;
    const socket = openSocket("/events");
    this.socket = socket;
    socket.addEventListener("message", () => {
      if (this.refetchTimer !== null) window.clearTimeout(this.refetchTimer);
      this.refetchTimer = window.setTimeout(() => void this.loadWireText(), REFETCH_SETTLE_MS);
    });
    socket.addEventListener("close", () => {
      if (!this.disposed) window.setTimeout(() => this.listenForBoardChanges(), 2000);
    });
  }

  private async loadWireText(): Promise<void> {
    try {
      const wire = await wireApi.readWire();
      this.absolutePath = wire.path;
      this.onlyWrittenBy = wire.onlyWrittenBy;
      const scroller = this.editor.view.scrollDOM;
      const atBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4;
      this.editor.replaceText(wire.text);
      // Following the file: a new post at the end stays in view.
      if (atBottom) scroller.scrollTop = scroller.scrollHeight;
      this.errorLine.classList.add("hidden");
      this.drawWireHeader();
    } catch (error) {
      this.errorLine.textContent = `could not open the wire: ${error instanceof Error ? error.message : String(error)}`;
      this.errorLine.classList.remove("hidden");
    }
  }

  private async countWorkingAgents(): Promise<void> {
    try {
      this.workingAgents = (await wireApi.listWorkingAgents()).handles.length;
      this.drawComposer();
    } catch {
      // A count that failed leaves the last one standing: the send says why for itself.
    }
  }

  private async sendDraft(): Promise<void> {
    if (!canSendDraft(this.draft.value, this.sending, this.workingAgents)) return;
    const sent = this.draft.value.trim();
    this.sending = true;
    this.showComposerNote(null);
    this.drawComposer();
    try {
      const told: WireToldResult = await wireApi.broadcastOnWire(sent);
      if (this.draft.value.trim() === sent) this.draft.value = "";
      this.showComposerNote(describeSentLine(told, sent), told.untold.length ? "warn" : "muted");
    } catch (error) {
      this.showComposerNote(`not sent: ${error instanceof Error ? error.message : String(error)}`, "warn");
    } finally {
      this.sending = false;
      this.draft.focus();
      void this.countWorkingAgents();
      void this.loadWireText();
      this.drawComposer();
    }
  }

  private showComposerNote(text: string | null, kind: "muted" | "warn" = "muted"): void {
    this.composerNote.textContent = text ?? "";
    this.composerNote.className = `wire-composer-note ${kind}${text ? "" : " hidden"}`;
  }

  private drawComposer(): void {
    this.recipients.textContent = describeRecipients(this.workingAgents);
    this.sendButton.disabled = !canSendDraft(this.draft.value, this.sending, this.workingAgents);
  }

  /** moon's file header: [files] and the path; at the right, who writes the file. */
  private drawWireHeader(): void {
    const left = createElement(
      "div",
      { class: "file-header-left" },
      createQuietButton(
        sharedFileTree.shown ? "[hide files]" : "[files]",
        sharedFileTree.shown ? "Put the tree of the repo's files away, on every file tab" : "Show the repo's files in a tree beside the text, on every file tab",
        () => {
          sharedFileTree.shown = !sharedFileTree.shown;
          sharedFileTree.saveTreeState();
          sharedFileTree.redrawAllTrees();
        },
      ),
      createElement("strong", { class: "file-path", title: this.absolutePath }, WIRE_REPO_PATH),
    );
    const right = createElement(
      "div",
      { class: "file-header-right" },
      createElement(
        "span",
        {
          class: "file-note muted",
          title: `\`${this.onlyWrittenBy}\` is the only writer of this file, so it can only be read here. The tab shows the file as it is on disk.`,
        },
        `written by \`${this.onlyWrittenBy}\` · read-only`,
      ),
    );
    this.header.replaceChildren(left, right);
  }
}

// Classic moon's status bar (src/native/status_bar.rs) and its "messages" tab (messages.rs draw).
// The bar is 24 px along the bottom from the first frame, so nothing reflows when the window
// says its first thing. It reads the last message for 20 s; its × puts it away sooner; a click
// anywhere else on it opens the log.

import type { FramesLayout, Id } from "../frames/frames_layout.js";
import type { FramePane, FramesView } from "../frames/frames_view.js";
import {
  describeClockTime,
  dismissLatestMessage,
  findStandingMessage,
  joinMessageLines,
  listPostedMessages,
  STATUS_BAR_READS_A_MESSAGE_FOR_MS,
  watchPostedMessages,
  type PostedMessage,
} from "./message_log.js";
import { createCloseMark } from "./message_toasts.js";
import "./messages.css";

export const OPEN_MESSAGES_EVENT = "moontasks:open-messages";

/** The palette's `messages` and a click on the status bar: the tab already open, or a new one. */
export function openMessagesTab(): void {
  document.dispatchEvent(new CustomEvent(OPEN_MESSAGES_EVENT));
}

export interface MessagesHost {
  layout: FramesLayout<FramePane>;
  frames: FramesView;
  openSidePane(payload: FramePane): Id;
}

export function installMessages(host: MessagesHost): void {
  document.body.append(buildStatusBar());
  let open: { paneId: Id; pane: MessagesPane } | null = null;
  document.addEventListener(OPEN_MESSAGES_EVENT, () => {
    if (open && host.layout.panes.has(open.paneId)) return host.frames.focusFramePane(open.paneId);
    const pane = new MessagesPane();
    const paneId = host.openSidePane({
      title: "messages",
      hover: "Every message this window has posted",
      element: pane.element,
      closable: true,
      setPaneVisible: (visible) => visible && pane.scrollToNewest(),
      onPaneClosed: () => {
        pane.disposeMessagesPane();
        open = null;
      },
    });
    open = { paneId, pane };
  });
}

function buildStatusBar(): HTMLElement {
  const bar = document.createElement("footer");
  bar.className = "status-bar";
  bar.title = "Every message this window has posted";
  let expiry: ReturnType<typeof setTimeout> | null = null;

  const renderStatusBar = () => {
    if (expiry) clearTimeout(expiry);
    expiry = null;
    const standing = findStandingMessage();
    if (!standing) return bar.replaceChildren();
    const clock = document.createElement("span");
    clock.className = "status-bar-clock";
    clock.textContent = describeClockTime(standing.at);
    const said = document.createElement("span");
    said.className = "status-bar-text";
    said.dataset.kind = standing.kind;
    said.textContent = joinMessageLines(standing.text);
    const close = createCloseMark("Dismiss");
    // The × is the cross's alone: a press on it does not also open the log.
    close.addEventListener("click", (event) => {
      event.stopPropagation();
      dismissLatestMessage();
    });
    bar.replaceChildren(clock, said, close);
    const left = STATUS_BAR_READS_A_MESSAGE_FOR_MS - (performance.now() - standing.postedAt);
    expiry = setTimeout(renderStatusBar, Math.max(0, left) + 50);
  };

  bar.addEventListener("click", openMessagesTab);
  // A press on the bar must not take the keyboard from the editor or shell above it.
  bar.addEventListener("mousedown", (event) => event.preventDefault());
  watchPostedMessages(renderStatusBar);
  return bar;
}

class MessagesPane {
  readonly element = document.createElement("div");
  private readonly heading = document.createElement("div");
  private readonly list = document.createElement("div");
  private readonly stopWatching: () => void;

  constructor() {
    this.element.className = "messages-pane";
    this.heading.className = "messages-heading";
    this.list.className = "messages-list";
    const divider = document.createElement("div");
    divider.className = "messages-divider";
    this.element.append(this.heading, divider, this.list);
    this.renderAllMessages();
    this.stopWatching = watchPostedMessages((message) => message && this.appendNewMessage(message));
  }

  disposeMessagesPane(): void {
    this.stopWatching();
  }

  /** Stuck to the bottom: opening the tab shows the last thing that happened. */
  scrollToNewest(): void {
    requestAnimationFrame(() => (this.list.scrollTop = this.list.scrollHeight));
  }

  private renderAllMessages(): void {
    const messages = listPostedMessages();
    this.heading.textContent = `Messages (${messages.length})`;
    if (!messages.length) {
      const empty = document.createElement("div");
      empty.className = "messages-empty";
      empty.textContent = "nothing has been said yet";
      return this.list.replaceChildren(empty);
    }
    this.list.replaceChildren(...messages.map(buildMessageRow));
    this.scrollToNewest();
  }

  private appendNewMessage(message: PostedMessage): void {
    const atBottom = this.list.scrollHeight - this.list.scrollTop - this.list.clientHeight < 4;
    // The log dropped its oldest, or this is the first: draw it all again.
    if (this.list.querySelector(".messages-empty") || this.list.childElementCount >= listPostedMessages().length) {
      this.renderAllMessages();
      return;
    }
    this.heading.textContent = `Messages (${listPostedMessages().length})`;
    this.list.append(buildMessageRow(message));
    if (atBottom) this.scrollToNewest();
  }
}

function buildMessageRow(message: PostedMessage): HTMLElement {
  const row = document.createElement("div");
  row.className = "messages-row";
  const clock = document.createElement("span");
  clock.className = "messages-clock";
  clock.textContent = describeClockTime(message.at);
  const said = document.createElement("span");
  said.className = "messages-text";
  said.dataset.kind = message.kind;
  said.textContent = message.text;
  row.append(clock, said);
  return row;
}

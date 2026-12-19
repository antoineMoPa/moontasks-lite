// One terminal: wterm's DOM renderer over Vercel's libghostty WASM core, joined to a server
// PTY through /pty/:id. Closing the tab detaches; the process keeps running on the server.

import { WTerm } from "@wterm/dom";
import { GhosttyCore } from "@wterm/ghostty";
import type { TerminalClientMessage, TerminalServerMessage } from "../board_types.js";
import { openSocket } from "./api_client.js";
import { createElement } from "./dom_helpers.js";
import { installShellEditingChords } from "./terminal_chords.js";
import { silenceCopyKeyWithoutSelection } from "./terminal_copy_key.js";
import { installImagePaste } from "./terminal_image_paste.js";
import { installTerminalLinks } from "./terminal_links.js";
import { installMiddleClickPaste } from "./terminal_primary_paste.js";
import { installWheelPace } from "./terminal_wheel_pace.js";
import { openTerminalLink } from "./web_pane.js";

const WASM_PATH = "/ghostty-vt.wasm";

export interface TerminalTab {
  element: HTMLElement;
  setTerminalVisible(visible: boolean): void;
  disposeTerminal(): void;
}

export function createTerminalTab(terminalId: string, onExit: (exitCode: number) => void): TerminalTab {
  const host = createElement("div", { class: "terminal-host" });
  const status = createElement("div", { class: "terminal-status" });
  const element = createElement("div", { class: "terminal-tab" }, host, status);
  let terminal: WTerm | null = null;
  let socket: WebSocket | null = null;
  let disposed = false;
  let stopClearingSelection: () => void = () => {};
  const pendingOutput: string[] = [];
  // The server starts the process at the first size it hears: a size measured before the
  // socket opens waits for it, or the agent starts at the server's fallback size.
  let unsentSize: { cols: number; rows: number } | null = null;

  const send = (message: TerminalClientMessage) => {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  };
  const sendTerminalSize = (cols: number, rows: number) => {
    if (socket?.readyState === WebSocket.OPEN) send({ type: "resize", cols, rows });
    else unsentSize = { cols, rows };
  };

  socket = openSocket(`/pty/${encodeURIComponent(terminalId)}`);
  socket.addEventListener("open", () => {
    if (unsentSize) send({ type: "resize", ...unsentSize });
    unsentSize = null;
  });
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data)) as TerminalServerMessage;
    if (message.type === "output") {
      if (terminal) terminal.write(message.data);
      else pendingOutput.push(message.data);
    } else {
      status.textContent = message.exitCode === -1 ? "This terminal is gone." : `Exited with code ${message.exitCode}.`;
      onExit(message.exitCode);
    }
  });
  socket.addEventListener("close", () => {
    if (!disposed && !status.textContent) status.textContent = "Disconnected from the server.";
  });

  void (async () => {
    const core = await GhosttyCore.load({ wasmPath: WASM_PATH });
    if (disposed) return;
    const created = new WTerm(host, {
      core,
      autoResize: true,
      cursorBlink: true,
      onData: (data: string) => {
        // moon: typing brings a terminal scrolled up into its history back to the bottom.
        // A query's reply (an escape sequence nobody typed) leaves the view where it is.
        if (!data.startsWith("\x1b")) scrollTerminalToBottom(created.element);
        send({ type: "input", data });
      },
      onResize: (cols: number, rows: number) => sendTerminalSize(cols, rows),
    });
    await created.init();
    if (disposed) return created.destroy();
    terminal = created;
    const stopSelectionClearing = clearSelectionOnEscapeOrClick(created);
    const stopLinks = installTerminalLinks(element, created, openTerminalLink);
    const sendTypedInput = (data: string) => {
      scrollTerminalToBottom(created.element);
      send({ type: "input", data });
    };
    const stopChords = installShellEditingChords(created, sendTypedInput);
    const stopImagePaste = installImagePaste(created, sendTypedInput);
    const stopMiddleClickPaste = installMiddleClickPaste(created);
    const stopWheelPace = installWheelPace(created);
    const stopSilencingCopyKey = silenceCopyKeyWithoutSelection(created);
    stopClearingSelection = () => {
      stopSelectionClearing();
      stopLinks();
      stopChords();
      stopImagePaste();
      stopMiddleClickPaste();
      stopWheelPace();
      stopSilencingCopyKey();
    };
    for (const chunk of pendingOutput.splice(0)) created.write(chunk);
    sendTerminalSize(created.cols, created.rows);
    created.focus();
  })().catch((error: unknown) => {
    status.textContent = `The terminal could not start: ${error instanceof Error ? error.message : String(error)}`;
  });

  return {
    element,
    setTerminalVisible(visible) {
      element.classList.toggle("hidden", !visible);
      terminal?.setRenderingPaused(!visible);
      if (visible) terminal?.focus();
    },
    disposeTerminal() {
      disposed = true;
      stopClearingSelection();
      socket?.close();
      terminal?.destroy();
    },
  };
}

function scrollTerminalToBottom(element: HTMLElement): void {
  const bottom = element.scrollHeight - element.clientHeight;
  if (element.scrollTop < bottom - 1) element.scrollTop = bottom;
}

/**
 * moon: Escape, or a click that does not drag, clears the selection. Escape only goes to the
 * program when there was nothing selected.
 */
function clearSelectionOnEscapeOrClick(terminal: WTerm): () => void {
  const ownsNativeSelection = () => {
    const selection = window.getSelection();
    return !!selection?.toString() && !!selection.anchorNode && terminal.element.contains(selection.anchorNode);
  };
  const hasSelection = () => !!terminal.getSelectionText() || ownsNativeSelection();
  // A drag-select can leave the focus on the page, so Escape is listened for on the document.
  const clearOnEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !terminal.element.isConnected || !hasSelection()) return;
    event.preventDefault();
    event.stopPropagation();
    terminal.clearSelection();
    window.getSelection()?.removeAllRanges();
    terminal.focus();
  };
  document.addEventListener("keydown", clearOnEscape, true);
  let downAt: { x: number; y: number } | null = null;
  terminal.element.addEventListener("mousedown", (event) => {
    downAt = event.detail === 1 ? { x: event.clientX, y: event.clientY } : null;
  });
  terminal.element.addEventListener("mouseup", (event) => {
    const still = downAt && Math.hypot(event.clientX - downAt.x, event.clientY - downAt.y) < 3;
    downAt = null;
    if (still && event.detail === 1 && hasSelection()) {
      terminal.clearSelection();
      window.getSelection()?.removeAllRanges();
    }
  });
  return () => document.removeEventListener("keydown", clearOnEscape, true);
}

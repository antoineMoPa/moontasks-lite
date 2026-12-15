// The seam: the demo swaps the page's `fetch` and `WebSocket` for in-memory ones before the
// real app loads, so the app's code runs unchanged and never reaches a server. Static files
// the app asks for at the server's root (the ghostty WASM, the review page) are read next to
// the demo page instead, so the site works under any path (GitHub Pages).

import type { TerminalClientMessage } from "../../../src/board_types.js";
import { answerFakeRequest, subscribeToBoardEvents } from "./fake_routes.js";
import { findFakeTerminal } from "./fake_terminals.js";

const realFetch = window.fetch.bind(window);

/** `/x` at the server's root becomes `x` beside the demo page. */
function describeSiteUrl(rootPath: string): string {
  return new URL(rootPath.replace(/^\//, ""), document.baseURI).href;
}

async function readRequestBody(init: RequestInit | undefined): Promise<Record<string, unknown>> {
  if (typeof init?.body !== "string") return {};
  try {
    return JSON.parse(init.body) as Record<string, unknown>;
  } catch {
    return {};
  }
}

async function fetchFromFakeBackend(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const url = new URL(raw, location.href);
  const sameSite = url.origin === location.origin;
  if (sameSite && url.pathname.startsWith("/api/")) {
    const answer = answerFakeRequest((init?.method ?? "GET").toUpperCase(), url, await readRequestBody(init));
    // A beat of latency, as a local server has, so the page's own ordering holds.
    await new Promise((resolve) => setTimeout(resolve, 8));
    return new Response(JSON.stringify(answer.body ?? {}), { status: answer.status, headers: { "content-type": "application/json" } });
  }
  // A file the app reads at the server's root (it may have made the URL absolute itself).
  const demoFolder = new URL(".", document.baseURI).href;
  if (sameSite && !url.href.startsWith(demoFolder)) return realFetch(describeSiteUrl(`${url.pathname}${url.search}`), init);
  return realFetch(input, init);
}

const OPEN = 1;
const CLOSED = 3;

/** A WebSocket to /events or /pty/:id, answered in memory. */
class FakeWebSocket extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = OPEN;
  static readonly CLOSING = 2;
  static readonly CLOSED = CLOSED;
  readyState = 0;
  private stopListening: () => void = () => {};
  private terminalId: string | null = null;

  constructor(readonly url: string) {
    super();
    const path = new URL(url).pathname;
    const pty = /\/pty\/([^/]+)$/.exec(path);
    setTimeout(() => {
      if (this.readyState === CLOSED) return;
      this.readyState = OPEN;
      this.dispatchEvent(new Event("open"));
      if (pty) this.joinTerminal(decodeURIComponent(pty[1]!));
      else this.stopListening = subscribeToBoardEvents((message) => this.deliverMessage(message));
    });
  }

  private joinTerminal(id: string): void {
    const terminal = findFakeTerminal(id);
    if (!terminal) return this.deliverMessage({ type: "exit", exitCode: -1 });
    this.terminalId = id;
    const kept = terminal.readKeptOutput();
    if (kept) this.deliverMessage({ type: "output", data: kept });
    if (terminal.exitCode !== null) return this.deliverMessage({ type: "exit", exitCode: terminal.exitCode });
    this.stopListening = terminal.subscribeToOutput((message) => this.deliverMessage(message));
  }

  private deliverMessage(message: unknown): void {
    if (this.readyState !== OPEN) return;
    this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(message) }));
  }

  send(data: string): void {
    const terminal = this.terminalId ? findFakeTerminal(this.terminalId) : null;
    if (!terminal) return;
    const message = JSON.parse(data) as TerminalClientMessage;
    if (message.type === "input") terminal.receiveInput(message.data);
    else terminal.resizeTerminal(message.cols, message.rows);
  }

  close(): void {
    if (this.readyState === CLOSED) return;
    this.readyState = CLOSED;
    this.stopListening();
    // The app reconnects /events when it closes; the demo's never does, so no "close" goes out.
  }
}

/** The review page opens at /review?...: in the demo it is review.html beside this page. */
function redirectReviewFrames(): void {
  const setAttribute = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function setAttributeWithSitePaths(this: Element, name: string, value: string) {
    const rewritten = this instanceof HTMLIFrameElement && name === "src" && value.startsWith("/review")
      ? describeSiteUrl(value.replace(/^\/review/, "review.html"))
      : value;
    setAttribute.call(this, name, rewritten);
  };
}

interface DemoBackend {
  fetch: typeof window.fetch;
  WebSocket: typeof WebSocket;
}

declare global {
  interface Window {
    moontasksDemoBackend?: DemoBackend;
  }
}

/** Swap fetch and WebSocket for the in-memory backend. Call before the app's modules run. */
export function installFakeBackend(): void {
  window.fetch = fetchFromFakeBackend;
  window.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
  // The review page, in an iframe, shares this page's board rather than a copy of its own.
  window.moontasksDemoBackend = { fetch: fetchFromFakeBackend, WebSocket: window.WebSocket };
  redirectReviewFrames();
}

/** In the review page's iframe: use the board page's backend. */
export function installParentBackend(): void {
  const parentBackend = window.parent !== window ? window.parent.moontasksDemoBackend : undefined;
  if (!parentBackend) return installFakeBackend();
  window.fetch = parentBackend.fetch;
  window.WebSocket = parentBackend.WebSocket;
}

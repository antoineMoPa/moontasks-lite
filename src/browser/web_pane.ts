// Web panes: moon's webview_pane as an iframe in a frame tab at the right. It shows an HTML
// file (a task's attachment, a repo page) or a local dev server a terminal printed. The header
// says where the page is, reloads it, and opens it in the browser, as moon's [open in browser].
//
// A PDF opens the same way: the browser's own viewer, in a frame with no sandbox (browsers refuse
// a PDF in a sandboxed frame; a PDF runs no page script). Its header offers [open externally].
//
// The iframe is sandboxed. Our own pages (`/web-page/...`) never get allow-same-origin, so an
// attached page cannot call the API with the person's cookie; the server also serves them with
// a CSP sandbox. Another origin (a dev server on another port) keeps its own origin, as it
// would in a browser tab.

import { isInDesktopWindow } from "./desktop_window.js";
import { createElement, showError } from "./dom_helpers.js";
import type { FramesLayout, Id } from "./frames/frames_layout.js";
import type { FramePane, FramesView } from "./frames/frames_view.js";
import { createReplacingTabOpener } from "./frames/replacing_tab.js";
import { OPEN_FILE_EVENT, openFileForEditing, type OpenFileRequest } from "./files/file_opening.js";
import "./web_pane.css";

const OPEN_WEB_PAGE_EVENT = "moontasks:open-web-page";
const SANDBOX = "allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals";

interface OpenWebPageRequest {
  url: string;
  title: string;
  /** A repo file: the header offers [edit file]. */
  repoPath?: string;
}

interface FramingVerdict {
  framable: boolean;
  reason?: string;
}

export interface WebPanesHost {
  layout: FramesLayout<FramePane>;
  frames: FramesView;
  openSidePane(payload: FramePane): Id;
}

/** Open a page in the web tab, in place of the page it shows; the first opens at the right. */
export function openWebPane(url: string, title: string): void {
  dispatchWebPageRequest({ url, title });
}

function dispatchWebPageRequest(request: OpenWebPageRequest): void {
  document.dispatchEvent(new CustomEvent<OpenWebPageRequest>(OPEN_WEB_PAGE_EVENT, { detail: request }));
}

/** A web page or a PDF is attached to be seen: .html, .htm and .pdf open in a web pane. */
export function isWebPageName(name: string): boolean {
  return /\.(html?|pdf)$/i.test(name);
}

function isPdfUrl(absolute: string): boolean {
  return /\.pdf$/i.test(new URL(absolute).pathname);
}

/** A task's HTML file, through its folder URL so the pictures beside it load. */
export function openTaskFileInWebPane(taskId: string, key: string, name: string): void {
  void fetchWebPageUrl(`task=${encodeURIComponent(taskId)}&key=${encodeURIComponent(key)}`)
    .then((url) => openWebPane(url, name), showError);
}

/** A repo HTML file, with [edit file] in its header; one no page is served for (node_modules) opens as text. */
export function openRepoFileInWebPane(path: string): void {
  const pdf = /\.pdf$/i.test(path);
  void fetchWebPageUrl(`path=${encodeURIComponent(path)}&ignored`).then(
    (url) => dispatchWebPageRequest({ url, title: path.split("/").pop() ?? path, repoPath: pdf ? undefined : path }),
    (error: unknown) => (pdf ? showError(error) : openFileForEditing(path)),
  );
}

async function fetchWebPageUrl(query: string): Promise<string> {
  const response = await fetch(`/api/web/page-url?${query}`);
  const body = (await response.json()) as { url?: string; error?: string };
  if (!response.ok || !body.url) throw new Error(body.error ?? `could not open the page (${response.status})`);
  return body.url;
}

/**
 * A card's or task pane's file link: an HTML file opens in a web pane. ⌘-, ctrl-, shift- and
 * middle-clicks keep the link's browser tab, as the other file links do. In the desktop window a
 * PDF is left to the link router: the system's PDF app opens it, where it can be printed.
 */
export function openTaskHtmlFromClick(event: MouseEvent, taskId: string, file: { key: string; name: string }): void {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
  if (!isWebPageName(file.name) || (isInDesktopWindow() && /\.pdf$/i.test(file.name))) return;
  event.preventDefault();
  openTaskFileInWebPane(taskId, file.key, file.name.split("/").pop() ?? file.name);
}

/** moon's rule for the webview: a page of this machine opens beside the work, others go out. */
export function isLocalPageUrl(text: string): boolean {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  return host === "localhost" || host.endsWith(".localhost") || host === "::1" || host === "0.0.0.0" || /^127\.\d+\.\d+\.\d+$/.test(host);
}

/** A link a terminal was clicked on: a local page in a web pane, anything else in the browser. */
export function openTerminalLink(url: string): void {
  if (isLocalPageUrl(url)) openWebPane(url, describeUrlTitle(url));
  else window.open(url, "_blank", "noopener,noreferrer");
}

function describeUrlTitle(text: string): string {
  try {
    const url = new URL(text);
    return `${url.host}${url.pathname === "/" ? "" : url.pathname}`;
  } catch {
    return text;
  }
}

/** Our own origin must never be framed with allow-same-origin: it would reach the API. */
function isOwnOrigin(text: string): boolean {
  try {
    const url = new URL(text, location.href);
    if (url.origin === location.origin) return true;
    return isLocalPageUrl(url.href) && url.port === location.port;
  } catch {
    return true;
  }
}

export function installWebPanes(host: WebPanesHost): void {
  const openWebTab = createReplacingTabOpener(host);
  const openWebPaneTab = ({ url, title, repoPath }: OpenWebPageRequest) => openWebTab(url, () => ({
    title: `Web - ${title}`,
    hover: url,
    element: createWebPaneElement(url, repoPath),
    closable: true,
  }));

  document.addEventListener(OPEN_WEB_PAGE_EVENT, (event) => openWebPaneTab((event as CustomEvent<OpenWebPageRequest>).detail));
  // A repo .html asked for from the tree or the palette is a page to see: it goes to a web pane
  // before the file tabs hear of it. A line, an edit ([edit file]) or a file outside the repo keeps the text.
  window.addEventListener(OPEN_FILE_EVENT, (event) => {
    const { path, line, editing, absolute } = (event as CustomEvent<OpenFileRequest>).detail;
    if (!path || line !== undefined || editing || absolute || !isWebPageName(path)) return;
    event.stopImmediatePropagation();
    openRepoFileInWebPane(path.replace(/^\.?\/+/, ""));
  }, true);
}

/** The pane: moon's header (where, [reload], [open in browser]) over the page. */
function createWebPaneElement(url: string, repoPath?: string): HTMLElement {
  const absolute = new URL(url, location.href).href;
  const pdf = isOwnOrigin(absolute) && isPdfUrl(absolute);
  const frame = createElement("iframe", { class: "web-pane-frame", title: absolute, referrerpolicy: "no-referrer" });
  if (!pdf) frame.setAttribute("sandbox", isOwnOrigin(absolute) ? SANDBOX : `${SANDBOX} allow-same-origin`);
  const openLabel = pdf && isInDesktopWindow() ? "[open externally]" : "[open in browser]";
  const openHover = pdf && isInDesktopWindow() ? "Open the PDF in the system's PDF app" : "Open the page in a browser tab";
  const notice = createElement("div", { class: "web-pane-notice hidden" });
  const openOutside = () => window.open(absolute, "_blank", "noopener,noreferrer");
  const loadPage = () => {
    notice.classList.add("hidden");
    frame.classList.remove("hidden");
    void checkPageFraming(absolute).then((verdict) => {
      if (verdict.framable) {
        frame.src = absolute;
        return;
      }
      frame.classList.add("hidden");
      frame.removeAttribute("src");
      notice.replaceChildren(
        createElement("div", {}, verdict.reason ?? "This page could not be shown here."),
        createElement("div", { class: "web-pane-notice-buttons" },
          createWebPaneButton(openLabel, openHover, openOutside),
          createWebPaneButton("[reload]", "Try again", loadPage)),
      );
      notice.classList.remove("hidden");
    });
  };
  const header = createElement("div", { class: "web-pane-header" },
    createElement("span", { class: "web-pane-url", title: absolute }, repoPath ?? describeShownUrl(absolute)),
    createElement("div", { class: "web-pane-buttons" },
      repoPath ? createWebPaneButton("[edit file]", "Edit the file as text", () => openFileForEditing(repoPath)) : null,
      createWebPaneButton("[reload]", "Load the page again", () => {
        frame.removeAttribute("src");
        loadPage();
      }),
      createWebPaneButton(openLabel, openHover, openOutside)),
  );
  loadPage();
  return createElement("div", { class: "web-pane" }, header, createElement("div", { class: "web-pane-body" }, frame, notice));
}

/** Our own folder URLs are long and say nothing: show the file's name; others show as typed. */
function describeShownUrl(absolute: string): string {
  const url = new URL(absolute);
  if (url.origin === location.origin && url.pathname.startsWith("/web-page/")) {
    return decodeURIComponent(url.pathname.split("/").pop() ?? url.pathname);
  }
  return absolute;
}

async function checkPageFraming(absolute: string): Promise<FramingVerdict> {
  if (!isLocalPageUrl(absolute) || isOwnOrigin(absolute)) return { framable: true };
  try {
    const response = await fetch(`/api/web/frame-check?url=${encodeURIComponent(absolute)}`);
    return (await response.json()) as FramingVerdict;
  } catch {
    return { framable: true };
  }
}

function createWebPaneButton(label: string, hover: string, onClick: () => void): HTMLButtonElement {
  const button = createElement("button", { class: "quiet-button", type: "button", title: hover }, label);
  button.addEventListener("click", (event) => {
    event.preventDefault();
    onClick();
  });
  return button;
}

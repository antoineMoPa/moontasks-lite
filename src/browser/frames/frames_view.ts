// Draws a FramesLayout and turns pointer gestures into layout calls: a port of egui_frames'
// frames.rs. Pane elements are created once by the app and moved between frames, so a
// terminal keeps its screen when its tab is dragged to another frame.

import { DEFAULT_EDGE_SHARE, FramesLayout, type DropSide, type EdgeSide, type Id, type LayoutNode } from "./frames_layout.js";
import { FRAME_PRESSED_EVENT } from "./frame_pressed.js";

export interface FramePane {
  title: string;
  hover?: string;
  element: HTMLElement;
  closable: boolean;
  marker?: boolean;
  /** The text a double click on the tab edits; with onPaneRenamed, the tab renames. */
  renameText?: string;
  onPaneRenamed?(text: string): void;
  /** The pane became the front tab of its frame, or stopped being it. */
  setPaneVisible?(visible: boolean): void;
  onPaneClosed?(): void;
  /** Asked before a close; false keeps the tab (a file with unsaved edits asks twice). */
  confirmPaneClose?(): boolean;
}

export interface FramesHost {
  /** "+" at the end of a tab strip. */
  requestNewTab(frame: Id): void;
  /** Drawn in a frame left with no tab (only the last frame stays empty). */
  describeEmptyFrame(): string;
  onLayoutChanged?(): void;
  /** The active frame's front tab changed: another tab came forward, or another frame took the focus. */
  onFrontPaneChanged?(pane: Id | null): void;
}

const WORKSPACE_EDGE_PX = 34;
const SIDE_EDGE_FRACTION = 0.22;
const UP_DOWN_EDGE_FRACTION = 0.38;
const DRAG_THRESHOLD_PX = 5;
const STRIP_HEIGHT_PX = 1 + 4 * 2 + 18;
const DIVIDER_PX = 5;
const DOUBLE_CLICK_MS = 400;

interface Point {
  x: number;
  y: number;
}
interface TabDrag {
  pane: Id;
  grabX: number;
  grabY: number;
  startX: number;
  startY: number;
  active: boolean;
  landing: { frame: Id; index: number } | null;
  ghost: HTMLElement | null;
  pointer: Point | null;
}
interface DividerDrag {
  path: number[];
  index: number;
  horizontal: boolean;
  usable: number;
  last: number;
}

const contains = (rect: DOMRect, at: Point) => at.x >= rect.left && at.x < rect.right && at.y >= rect.top && at.y < rect.bottom;

function describeTabHover(pane: FramePane): string {
  const hover = pane.hover ?? pane.title;
  return pane.onPaneRenamed ? `${hover}\ndouble click to rename` : hover;
}

function createTabMarker(): HTMLElement {
  return Object.assign(document.createElement("span"), { className: "fr-marker" });
}

/** Which part of a frame a point is over: the strip joins tabs, edge bands split, deep inside joins. */
function pickDropSide(rect: DOMRect, at: Point): DropSide | null {
  if (!contains(rect, at)) return null;
  const stripBottom = rect.top + STRIP_HEIGHT_PX;
  if (at.y < stripBottom) return "tabs";
  const sideBand = Math.max(rect.width * SIDE_EDGE_FRACTION, 1);
  const upDownBand = Math.max((rect.bottom - stripBottom) * UP_DOWN_EDGE_FRACTION, 1);
  const distances: [EdgeSide, number][] = [
    ["left", (at.x - rect.left) / sideBand],
    ["right", (rect.right - at.x) / sideBand],
    ["top", (at.y - stripBottom) / upDownBand],
    ["bottom", (rect.bottom - at.y) / upDownBand],
  ];
  const [side, nearest] = distances.reduce((best, next) => (next[1] < best[1] ? next : best));
  return nearest > 1 ? "tabs" : side;
}

export class FramesView {
  private drag: TabDrag | null = null;
  private divider: DividerDrag | null = null;
  private menu: HTMLElement | null = null;
  private hints: HTMLElement[] = [];
  private shownPanes = new Set<Id>();
  private lastTabPress: { pane: Id; at: number } | null = null;
  private frontPane: Id | null = null;

  constructor(private host: HTMLElement, readonly layout: FramesLayout<FramePane>, private app: FramesHost) {
    window.addEventListener("pointermove", (event) => this.handlePointerMove(event));
    window.addEventListener("pointerup", (event) => this.handlePointerUp(event));
    window.addEventListener("pointerdown", (event) => {
      if (!(event.target as HTMLElement).closest?.(".fr-menu")) this.closeMenu();
    }, true);
    // moon: ⌘1…⌘9 raise the active frame's tabs, first to ninth. Captured before a terminal.
    window.addEventListener("keydown", (event) => {
      const digit = /^Digit([1-9])$/.exec(event.code)?.[1];
      if (!digit || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      if (this.selectTabOfActiveFrame(Number(digit) - 1)) {
        event.preventDefault();
        event.stopPropagation();
      }
    }, true);
  }

  /** Brings the active frame's nth tab (from zero) to the front; false when there is none. */
  selectTabOfActiveFrame(index: number): boolean {
    const pane = this.layout.frames.get(this.layout.activeFrame)?.panes[index];
    if (pane === undefined) return false;
    this.focusFramePane(pane);
    return true;
  }

  renderWorkspace(): void {
    const restoreFocus = captureFocusInside(this.host);
    const restoreScrolls = captureScrollsInside(this.host);
    this.host.replaceChildren(this.buildNode(this.layout.root, []));
    restoreScrolls();
    restoreFocus();
    this.paintDropHints();
    this.tellPanesWhetherShown();
    this.tellHostWhenFrontPaneChanges();
  }

  /**
   * Shows a pane's changed marker and hover on its tab, in place: a rebuild moves every pane's
   * element, and in WebKit (the desktop window) a moved editor loses its caret.
   */
  refreshPaneTab(paneId: Id): void {
    const pane = this.layout.panes.get(paneId);
    const tab = this.host.querySelector<HTMLElement>(`.fr-tab[data-pane="${paneId}"]`);
    if (!pane || !tab) return;
    tab.title = describeTabHover(pane);
    const marker = tab.querySelector(":scope > .fr-marker");
    if (pane.marker && !marker) tab.prepend(createTabMarker());
    else if (!pane.marker) marker?.remove();
  }

  /** Opens a pane, or brings it forward if open: the caller keeps the id to find it again. */
  focusFramePane(pane: Id): void {
    this.layout.focusPane(pane);
    this.renderWorkspace();
  }

  /** moon's ⌘W: closes the front tab of the active frame, when it can close. */
  closeActiveFrameTab(): boolean {
    const pane = this.layout.frames.get(this.layout.activeFrame)?.activePane;
    if (pane === null || pane === undefined || !this.layout.panes.get(pane)?.closable) return false;
    this.closeFramePane(pane);
    return true;
  }

  /** Whether anything besides panes that cannot close is open: what ⌘W would lose. */
  hasClosableFrameTabs(): boolean {
    return [...this.layout.panes.values()].some((pane) => pane.closable);
  }

  closeFramePane(pane: Id): void {
    if (this.layout.panes.get(pane)?.confirmPaneClose?.() === false) return;
    const closed = this.layout.closePane(pane);
    this.shownPanes.delete(pane);
    closed?.element.remove();
    closed?.onPaneClosed?.();
    this.renderWorkspace();
    this.app.onLayoutChanged?.();
  }

  /** Puts another pane in this one's tab, in the same place of the same frame, and brings it forward. */
  replaceFramePane(paneId: Id, next: FramePane): void {
    const replaced = this.layout.panes.get(paneId);
    if (!replaced) return;
    this.layout.panes.set(paneId, next);
    this.shownPanes.delete(paneId);
    replaced.element.remove();
    replaced.onPaneClosed?.();
    this.focusFramePane(paneId);
    this.app.onLayoutChanged?.();
  }

  /** moon's `follow_task_in_front`: only a change counts, so marks made afterwards stay. */
  private tellHostWhenFrontPaneChanges(): void {
    if (this.drag?.active) return;
    const front = this.layout.frames.get(this.layout.activeFrame)?.activePane ?? null;
    if (front === this.frontPane) return;
    this.frontPane = front;
    this.app.onFrontPaneChanged?.(front);
  }

  /** Tells each pane when it becomes, or stops being, the front tab of its frame. */
  private tellPanesWhetherShown(): void {
    if (this.drag?.active) return;
    const shown = new Set<Id>();
    for (const frame of this.layout.frames.values()) if (frame.activePane !== null) shown.add(frame.activePane);
    for (const [id, pane] of this.layout.panes) {
      const visible = shown.has(id);
      if (visible === this.shownPanes.has(id)) continue;
      if (visible) this.shownPanes.add(id);
      else this.shownPanes.delete(id);
      pane.setPaneVisible?.(visible);
    }
  }

  private buildNode(node: LayoutNode, path: number[]): HTMLElement {
    if (node.kind === "frame") return this.buildFrame(node.frame);
    const element = document.createElement("div");
    element.className = `fr-split fr-${node.direction}`;
    node.children.forEach((child, index) => {
      const wrap = document.createElement("div");
      wrap.className = "fr-child";
      wrap.style.flexGrow = String(node.sizes[index] ?? 1 / node.children.length);
      wrap.append(this.buildNode(child, [...path, index]));
      element.append(wrap);
      if (index + 1 < node.children.length) {
        const divider = document.createElement("div");
        const dragging = this.divider && this.divider.path.join() === path.join() && this.divider.index === index;
        divider.className = `fr-divider${dragging ? " dragging" : ""}`;
        divider.addEventListener("pointerdown", (event) => this.beginDividerDrag(event, node, path, index, element));
        element.append(divider);
      }
    });
    return element;
  }

  private buildFrame(frameId: Id): HTMLElement {
    const frame = this.layout.frames.get(frameId)!;
    const element = document.createElement("div");
    element.className = `fr-frame${this.layout.activeFrame === frameId && this.layout.frames.size > 1 ? " active" : ""}`;
    element.dataset.frame = String(frameId);
    const activateFrame = () => {
      this.layout.setActiveFrame(frameId);
      this.refreshActiveBorders();
      this.tellHostWhenFrontPaneChanges();
    };
    element.addEventListener("pointerdown", activateFrame);
    element.addEventListener(FRAME_PRESSED_EVENT, activateFrame);

    const strip = document.createElement("div");
    strip.className = "fr-strip";
    const tabs = document.createElement("div");
    tabs.className = "fr-tabs";
    const numbered = this.layout.activeFrame === frameId;
    for (const pane of this.listTabsInDrawnOrder(frameId, frame.panes)) {
      const slot = pane === this.drag?.pane && this.drag.active;
      const index = frame.panes.indexOf(pane);
      const shortcut = numbered && index >= 0 && index < 9 ? `⌘${index + 1}` : null;
      tabs.append(this.buildTab(frameId, pane, frame.activePane === pane, slot, shortcut));
    }
    const plus = document.createElement("button");
    plus.className = "fr-plus";
    plus.textContent = "+";
    plus.title = "start a shell on the selected task";
    plus.addEventListener("click", () => this.app.requestNewTab(frameId));
    strip.append(tabs, plus);

    const body = document.createElement("div");
    body.className = "fr-body";
    for (const pane of frame.panes) {
      const payload = this.layout.panes.get(pane);
      if (!payload) continue;
      payload.element.classList.toggle("fr-pane-hidden", pane !== frame.activePane);
      body.append(payload.element);
    }
    if (!frame.panes.length) {
      const empty = document.createElement("div");
      empty.className = "fr-empty";
      empty.textContent = this.app.describeEmptyFrame();
      body.append(empty);
    }
    element.append(strip, body);
    return element;
  }

  private buildTab(frameId: Id, paneId: Id, selected: boolean, slot: boolean, shortcut: string | null): HTMLElement {
    const pane = this.layout.panes.get(paneId)!;
    const element = document.createElement("div");
    element.className = `fr-tab${pane.closable ? " closable" : ""}${selected ? " selected" : ""}${slot ? " slot" : ""}`;
    element.dataset.pane = String(paneId);
    element.title = describeTabHover(pane);
    if (pane.marker) element.append(createTabMarker());
    const title = Object.assign(document.createElement("span"), { className: "fr-title", textContent: pane.title });
    element.append(title);
    if (shortcut) element.append(Object.assign(document.createElement("span"), { className: "fr-shortcut", textContent: shortcut }));
    if (pane.closable) {
      const close = document.createElement("span");
      close.className = "fr-close";
      close.innerHTML = '<svg viewBox="0 0 12 12" stroke="currentColor" stroke-width="1" stroke-linecap="round"><path d="M3.2 3.2l5.6 5.6M8.8 3.2l-5.6 5.6"/></svg>';
      close.addEventListener("pointerdown", (event) => event.stopPropagation());
      close.addEventListener("click", (event) => {
        event.stopPropagation();
        this.closeFramePane(paneId);
      });
      element.append(close);
      element.addEventListener("mouseup", (event) => {
        if (event.button === 1) this.closeFramePane(paneId);
      });
    }
    element.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      // A press rebuilds the strip, so a double click is told from two presses here.
      const last = this.lastTabPress;
      this.lastTabPress = { pane: paneId, at: event.timeStamp };
      const second = last?.pane === paneId && event.timeStamp - last.at < DOUBLE_CLICK_MS;
      if (second && pane.onPaneRenamed && (event.target as HTMLElement).closest(".fr-title")) {
        this.lastTabPress = null;
        event.preventDefault();
        const shown = this.host.querySelector<HTMLElement>(`.fr-tab[data-pane="${paneId}"] .fr-title`);
        if (shown) this.editTabTitle(shown, pane);
        return;
      }
      this.beginTabDrag(event, paneId, element);
    });
    element.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      this.openTabMenu(event.clientX, event.clientY, frameId, paneId);
    });
    return element;
  }

  /** moon's rename: the title turns into a box; Enter or leaving it saves, Escape cancels. */
  private editTabTitle(title: HTMLElement, pane: FramePane): void {
    const input = Object.assign(document.createElement("input"), { className: "fr-rename", value: pane.renameText ?? pane.title });
    input.size = Math.max(8, input.value.length + 2);
    let finished = false;
    const finish = (save: boolean) => {
      if (finished) return;
      finished = true;
      const text = input.value.trim();
      input.replaceWith(title);
      if (save && text && text !== (pane.renameText ?? pane.title)) pane.onPaneRenamed?.(text);
    };
    input.addEventListener("pointerdown", (event) => event.stopPropagation());
    input.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Enter") finish(true);
      if (event.key === "Escape") finish(false);
    });
    input.addEventListener("blur", () => finish(true));
    title.replaceWith(input);
    input.focus();
    input.select();
  }

  /** A dragged tab leaves every strip and shows again at its landing slot (frames.rs:1340). */
  private listTabsInDrawnOrder(frameId: Id, panes: Id[]): Id[] {
    const drag = this.drag;
    if (!drag?.active || !drag.landing) return panes;
    const rest = panes.filter((pane) => pane !== drag.pane);
    if (drag.landing.frame === frameId) rest.splice(Math.min(drag.landing.index, rest.length), 0, drag.pane);
    return rest;
  }

  private refreshActiveBorders(): void {
    const many = this.layout.frames.size > 1;
    for (const frame of this.host.querySelectorAll<HTMLElement>(".fr-frame")) {
      frame.classList.toggle("active", many && Number(frame.dataset.frame) === this.layout.activeFrame);
    }
  }

  /** moon's tab menu: close tab, close other tabs. Panes that cannot close stay. */
  private openTabMenu(x: number, y: number, frameId: Id, pane: Id): void {
    this.closeMenu();
    const menu = document.createElement("div");
    menu.className = "fr-menu";
    menu.style.left = `${x}px`;
    menu.style.top = `${y}px`;
    const addItem = (label: string, run: () => void) => {
      const button = document.createElement("button");
      button.textContent = label;
      button.addEventListener("click", () => {
        this.closeMenu();
        run();
      });
      menu.append(button);
    };
    if (this.layout.panes.get(pane)?.closable) addItem("close tab", () => this.closeFramePane(pane));
    addItem("close other tabs", () => {
      for (const other of [...(this.layout.frames.get(frameId)?.panes ?? [])]) {
        if (other !== pane && this.layout.panes.get(other)?.closable) this.closeFramePane(other);
      }
    });
    document.body.append(menu);
    this.menu = menu;
  }
  private closeMenu(): void {
    this.menu?.remove();
    this.menu = null;
  }

  private listFrameRects(): { frame: Id; rect: DOMRect }[] {
    return [...this.host.querySelectorAll<HTMLElement>(".fr-frame")].map((element) => ({ frame: Number(element.dataset.frame), rect: element.getBoundingClientRect() }));
  }
  private isOverTabStrip(at: Point): boolean {
    return this.listFrameRects().some(({ rect }) => at.x >= rect.left && at.x < rect.right && at.y >= rect.top && at.y < rect.top + STRIP_HEIGHT_PX);
  }
  /** The workspace's outer band: wins over the frame beneath, loses to a tab strip (frames.rs:1274). */
  private pickWorkspaceDropSide(at: Point): EdgeSide | null {
    const workspace = this.host.getBoundingClientRect();
    if (!contains(workspace, at) || this.layout.frames.size < 2 || this.isOverTabStrip(at)) return null;
    const sides: [EdgeSide, number][] = [["left", at.x - workspace.left], ["right", workspace.right - at.x], ["top", at.y - workspace.top], ["bottom", workspace.bottom - at.y]];
    const [side, distance] = sides.reduce((best, next) => (next[1] < best[1] ? next : best));
    return distance <= WORKSPACE_EDGE_PX ? side : null;
  }
  /** Where a dragged tab lands in a strip: the count of tab centres left of the pointer. */
  private pickTabLanding(at: Point): { frame: Id; index: number } | null {
    if (this.pickWorkspaceDropSide(at)) return null;
    const hit = this.listFrameRects().find(({ rect }) => contains(rect, at));
    if (!hit || pickDropSide(hit.rect, at) !== "tabs") return null;
    const index = [...this.host.querySelectorAll<HTMLElement>(`.fr-frame[data-frame="${hit.frame}"] .fr-tab`)]
      .filter((tab) => Number(tab.dataset.pane) !== this.drag?.pane)
      .filter((tab) => {
        const rect = tab.getBoundingClientRect();
        return rect.left + rect.width / 2 < at.x;
      }).length;
    return { frame: hit.frame, index };
  }

  private beginTabDrag(event: PointerEvent, pane: Id, tab: HTMLElement): void {
    const rect = tab.getBoundingClientRect();
    this.drag = { pane, grabX: event.clientX - rect.left, grabY: event.clientY - rect.top, startX: event.clientX, startY: event.clientY, active: false, landing: null, ghost: null, pointer: null };
    this.layout.focusPane(pane);
    this.renderWorkspace();
  }
  private handlePointerMove(event: PointerEvent): void {
    if (this.divider) return this.moveDivider(event);
    const drag = this.drag;
    if (!drag) return;
    if (!drag.active) {
      if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < DRAG_THRESHOLD_PX) return;
      drag.active = true;
      drag.ghost = document.createElement("div");
      drag.ghost.className = "fr-ghost";
      drag.ghost.textContent = this.layout.panes.get(drag.pane)?.title ?? "";
      document.body.append(drag.ghost);
      document.body.classList.add("fr-dragging");
    }
    drag.ghost!.style.left = `${event.clientX - drag.grabX}px`;
    drag.ghost!.style.top = `${event.clientY - drag.grabY}px`;
    drag.pointer = { x: event.clientX, y: event.clientY };
    const landing = this.pickTabLanding(drag.pointer);
    const changed = JSON.stringify(landing) !== JSON.stringify(drag.landing);
    drag.landing = landing;
    if (changed) this.renderWorkspace();
    else this.paintDropHints();
  }
  private handlePointerUp(event: PointerEvent): void {
    if (this.divider) {
      this.divider = null;
      document.body.classList.remove("fr-resizing");
      this.host.querySelector(".fr-divider.dragging")?.classList.remove("dragging");
      this.app.onLayoutChanged?.();
      return;
    }
    const drag = this.drag;
    if (!drag) return;
    this.drag = null;
    drag.ghost?.remove();
    document.body.classList.remove("fr-dragging");
    this.clearDropHints();
    if (drag.active) this.finishTabDrag(drag, { x: event.clientX, y: event.clientY });
    this.renderWorkspace();
    if (drag.active) this.app.onLayoutChanged?.();
  }
  private finishTabDrag(drag: TabDrag, at: Point): void {
    const edge = this.pickWorkspaceDropSide(at);
    if (edge) return this.layout.movePaneAgainstEdge(drag.pane, edge, DEFAULT_EDGE_SHARE);
    const hit = this.listFrameRects().find(({ rect }) => contains(rect, at));
    if (!hit) return; // released outside every frame: cancel
    const side = pickDropSide(hit.rect, at);
    if (!side) return;
    let before: Id | null = null;
    if (side === "tabs") {
      const index = drag.landing?.frame === hit.frame ? drag.landing.index : 0;
      before = this.layout.frames.get(hit.frame)!.panes.filter((pane) => pane !== drag.pane)[index] ?? null;
    }
    this.layout.movePaneToFrame(drag.pane, hit.frame, side, before);
  }

  /** Half the frame on the drop side, or 30% of the workspace against its edge, shrunk by 3. */
  private paintDropHints(): void {
    this.clearDropHints();
    const at = this.drag?.active ? this.drag.pointer : null;
    if (!at) return;
    const edge = this.pickWorkspaceDropSide(at);
    const area = edge ? this.host.getBoundingClientRect() : this.listFrameRects().find(({ rect }) => contains(rect, at))?.rect;
    const side = edge ?? (area ? pickDropSide(area, at) : null);
    if (!area || !side || side === "tabs") return;
    const share = edge ? 0.3 : 0.5;
    const width = area.width * share;
    const height = area.height * share;
    const box = side === "left" ? [area.left, area.top, width, area.height]
      : side === "right" ? [area.right - width, area.top, width, area.height]
      : side === "top" ? [area.left, area.top, area.width, height]
      : [area.left, area.bottom - height, area.width, height];
    const [left, top, boxWidth, boxHeight] = box as [number, number, number, number];
    const hint = document.createElement("div");
    hint.className = "fr-hint";
    Object.assign(hint.style, { left: `${left + 3}px`, top: `${top + 3}px`, width: `${boxWidth - 6}px`, height: `${boxHeight - 6}px` });
    document.body.append(hint);
    this.hints.push(hint);
  }
  private clearDropHints(): void {
    for (const hint of this.hints) hint.remove();
    this.hints = [];
  }

  /** A divider trades share between its two neighbours only (frames.rs:473). */
  private beginDividerDrag(event: PointerEvent, node: Extract<LayoutNode, { kind: "split" }>, path: number[], index: number, split: HTMLElement): void {
    event.preventDefault();
    const horizontal = node.direction === "row";
    const rect = split.getBoundingClientRect();
    const usable = Math.max((horizontal ? rect.width : rect.height) - DIVIDER_PX * (node.children.length - 1), 1);
    this.divider = { path, index, horizontal, usable, last: horizontal ? event.clientX : event.clientY };
    document.body.classList.add("fr-resizing");
    // Marked in place: a rebuild moves every pane, and a moved iframe (a review) reloads and flashes.
    (event.currentTarget as HTMLElement).classList.add("dragging");
  }
  private moveDivider(event: PointerEvent): void {
    const divider = this.divider!;
    const position = divider.horizontal ? event.clientX : event.clientY;
    const delta = position - divider.last;
    if (!delta) return;
    divider.last = position;
    const split = this.layout.findSplitAt(divider.path);
    if (!split) return;
    const sizes = [...split.sizes];
    sizes[divider.index] = (sizes[divider.index] ?? 0) + delta / divider.usable;
    sizes[divider.index + 1] = (sizes[divider.index + 1] ?? 0) - delta / divider.usable;
    this.layout.setSplitSizes(divider.path, sizes);
    // Sizes change in place: no rebuild, so terminals do not reflow on every pixel.
    const wraps = this.findSplitElement(divider.path)?.querySelectorAll<HTMLElement>(":scope > .fr-child");
    const next = this.layout.findSplitAt(divider.path)?.sizes ?? [];
    wraps?.forEach((wrap, at) => (wrap.style.flexGrow = String(next[at] ?? 1)));
  }
  private findSplitElement(path: number[]): HTMLElement | null {
    let element = this.host.firstElementChild as HTMLElement | null;
    for (const index of path) element = (element?.querySelectorAll<HTMLElement>(":scope > .fr-child")[index]?.firstElementChild as HTMLElement | null) ?? null;
    return element;
  }
}

/**
 * A moved element also forgets how far it was scrolled: the board would jump back to its first
 * column whenever a pane opens or comes forward. Returns what scrolls them all back.
 */
function captureScrollsInside(host: HTMLElement): () => void {
  const scrolled = [...host.querySelectorAll<HTMLElement>("*")]
    .filter((element) => element.scrollTop !== 0 || element.scrollLeft !== 0)
    .map((element) => ({ element, top: element.scrollTop, left: element.scrollLeft }));
  return () => {
    for (const { element, top, left } of scrolled) {
      if (!element.isConnected) continue;
      element.scrollTop = top;
      element.scrollLeft = left;
    }
  };
}

/**
 * Rebuilding the tree moves every pane's element, and a moved element loses the keyboard:
 * a note or title being typed would stop taking keys. Returns what puts focus, caret and scroll back.
 */
function captureFocusInside(host: HTMLElement): () => void {
  const focused = document.activeElement;
  if (!(focused instanceof HTMLElement) || focused === host || !host.contains(focused)) return () => undefined;
  const field = focused instanceof HTMLTextAreaElement || focused instanceof HTMLInputElement ? focused : null;
  const selection = field ? [field.selectionStart, field.selectionEnd, field.selectionDirection] as const : null;
  const restoreEditorSelection = focused.isContentEditable ? captureDomSelection() : null;
  const { scrollTop, scrollLeft } = focused;
  return () => {
    if (!focused.isConnected || document.activeElement === focused) return;
    focused.focus({ preventScroll: true });
    focused.scrollTop = scrollTop;
    focused.scrollLeft = scrollLeft;
    restoreEditorSelection?.();
    if (field && selection && selection[0] !== null && selection[1] !== null) {
      try {
        field.setSelectionRange(selection[0], selection[1], selection[2] ?? undefined);
      } catch {
        // Inputs such as type=number have no caret to put back.
      }
    }
  };
}

/** An editor's caret is the page's selection: WebKit puts it at the text's start on focus. */
function captureDomSelection(): (() => void) | null {
  const selection = document.getSelection();
  if (!selection?.anchorNode || !selection.focusNode) return null;
  const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
  return () => {
    if (anchorNode.isConnected && focusNode.isConnected) selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
  };
}

// The tree of frames and the tabs (panes) in each, with no DOM: a port of egui_frames'
// layout.rs. Ids come from one counter shared by frames and panes, never reused.

import { TabHistory } from "./tab_history.js";

export type Id = number;
export type Direction = "row" | "column";
export type DropSide = "tabs" | "left" | "right" | "top" | "bottom";
export type EdgeSide = Exclude<DropSide, "tabs">;
export type LayoutNode =
  | { kind: "frame"; frame: Id }
  | { kind: "split"; direction: Direction; children: LayoutNode[]; sizes: number[] };

export interface Frame {
  id: Id;
  panes: Id[];
  activePane: Id | null;
}

export const MIN_SPLIT_FRACTION = 0.1;
export const DEFAULT_EDGE_SHARE = 0.35;

/** Invariants: one frame at least; no empty frame but the last; no split of fewer than two. */
export class FramesLayout<P> {
  root: LayoutNode;
  frames = new Map<Id, Frame>();
  panes = new Map<Id, P>();
  activeFrame: Id;
  private nextId = 1;
  private history = new TabHistory();

  constructor() {
    const id = this.createFrame();
    this.root = { kind: "frame", frame: id };
    this.activeFrame = id;
  }

  listFrameIds(): Id[] {
    return collectFrameIds(this.root);
  }
  findPrimaryFrame(): Id {
    return this.listFrameIds()[0] ?? this.activeFrame;
  }
  findFrameOfPane(pane: Id): Id | null {
    for (const frame of this.frames.values()) if (frame.panes.includes(pane)) return frame.id;
    return null;
  }

  addPane(frame: Id, payload: P, before: Id | null = null): Id {
    const id = this.nextId++;
    this.putPane(frame, id, payload, before);
    return id;
  }
  addPaneBeside(frame: Id, side: EdgeSide, payload: P): Id {
    const id = this.nextId++;
    this.putPaneBeside(frame, side, id, payload);
    return id;
  }
  addPaneAgainstEdge(side: EdgeSide, share: number, payload: P): Id {
    const id = this.nextId++;
    this.putPaneAgainstEdge(side, share, id, payload);
    return id;
  }

  focusPane(pane: Id): void {
    const frame = this.findFrameOfPane(pane);
    if (frame === null) return;
    this.frames.get(frame)!.activePane = pane;
    this.setActiveFrame(frame);
  }
  setActiveFrame(frame: Id): void {
    const activated = this.frames.get(frame);
    if (!activated) return;
    this.activeFrame = frame;
    if (activated.activePane !== null) this.history.recordVisit(activated.activePane);
  }

  /** Closes a pane; an emptied frame goes with it, except the last (layout.rs:464). */
  closePane(pane: Id): P | null {
    const frameId = this.findFrameOfPane(pane);
    if (frameId === null) return null;
    const frame = this.frames.get(frameId)!;
    const closedAt = frame.panes.indexOf(pane);
    frame.panes = frame.panes.filter((candidate) => candidate !== pane);
    this.history.forgetPane(pane);
    // Focus goes to the frame's last visited tab, else the one that slid into the closed one's place, else the one before it.
    if (frame.activePane === pane) {
      frame.activePane = this.history.findLastVisited(frame.panes) ?? frame.panes[closedAt] ?? frame.panes[frame.panes.length - 1] ?? null;
      if (frameId === this.activeFrame) this.setActiveFrame(frameId);
    }
    const closed = this.panes.get(pane) ?? null;
    this.panes.delete(pane);
    if (frame.panes.length === 0 && this.frames.size > 1) this.removeFrame(frameId);
    return closed;
  }

  movePaneToFrame(pane: Id, frame: Id, side: DropSide, before: Id | null): void {
    const source = this.findFrameOfPane(pane);
    if (source === null) return;
    if (side === "tabs") {
      if (source === frame) return this.reorderPane(frame, pane, before);
      const taken = this.takePane(pane);
      if (taken !== null) this.putPane(frame, pane, taken, before);
      return;
    }
    if (source === frame && this.frames.get(source)!.panes.length === 1) return; // a lone tab on its own edge
    const taken = this.takePane(pane);
    if (taken !== null) this.putPaneBeside(frame, side, pane, taken);
  }
  movePaneAgainstEdge(pane: Id, side: EdgeSide, share: number): void {
    if (this.frames.size === 1 && this.panes.size === 1) return;
    const taken = this.takePane(pane);
    if (taken !== null) this.putPaneAgainstEdge(side, share, pane, taken);
  }

  setSplitSizes(path: number[], sizes: number[]): void {
    this.root = applySplitSizes(this.root, path, sizes);
  }
  findSplitAt(path: number[]): Extract<LayoutNode, { kind: "split" }> | null {
    let node: LayoutNode | undefined = this.root;
    for (const index of path) node = node?.kind === "split" ? node.children[index] : undefined;
    return node?.kind === "split" ? node : null;
  }

  /** Removes a pane to put it back elsewhere: same as closing it, kept as its own verb. */
  private takePane(pane: Id): P | null {
    return this.closePane(pane);
  }
  private createFrame(): Id {
    const id = this.nextId++;
    this.frames.set(id, { id, panes: [], activePane: null });
    return id;
  }
  private putPane(frame: Id, id: Id, payload: P, before: Id | null): void {
    const target = this.frames.get(frame);
    if (!target) return;
    let at = before === null ? -1 : target.panes.indexOf(before);
    if (at < 0) at = target.panes.length;
    target.panes.splice(at, 0, id);
    target.activePane = id;
    this.panes.set(id, payload);
    this.setActiveFrame(frame);
  }
  private putPaneBeside(frame: Id, side: EdgeSide, id: Id, payload: P): void {
    const newFrame = this.createFrame();
    this.root = insertFrameBeside(this.root, frame, newFrame, directionOfSide(side), offsetOfSide(side));
    this.putPane(newFrame, id, payload, null);
  }
  private putPaneAgainstEdge(side: EdgeSide, share: number, id: Id, payload: P): void {
    const direction = directionOfSide(side);
    const clamped = Math.min(Math.max(share, MIN_SPLIT_FRACTION), 1 - MIN_SPLIT_FRACTION);
    const newFrame = this.createFrame();
    const leaf: LayoutNode = { kind: "frame", frame: newFrame };
    const atEnd = offsetOfSide(side) === 1;
    const root = this.root;
    if (root.kind === "split" && root.direction === direction) {
      // A split already running that way takes one more child; the others give up a part.
      const sizes = root.sizes.map((size) => size * (1 - clamped));
      if (atEnd) {
        root.children.push(leaf);
        sizes.push(clamped);
      } else {
        root.children.unshift(leaf);
        sizes.unshift(clamped);
      }
      root.sizes = sizes;
    } else {
      this.root = atEnd
        ? { kind: "split", direction, children: [root, leaf], sizes: [1 - clamped, clamped] }
        : { kind: "split", direction, children: [leaf, root], sizes: [clamped, 1 - clamped] };
    }
    this.putPane(newFrame, id, payload, null);
  }
  private reorderPane(frameId: Id, pane: Id, before: Id | null): void {
    const frame = this.frames.get(frameId)!;
    frame.panes = frame.panes.filter((candidate) => candidate !== pane);
    let at = before === null ? -1 : frame.panes.indexOf(before);
    if (at < 0) at = frame.panes.length;
    frame.panes.splice(at, 0, pane);
    frame.activePane = pane;
    this.setActiveFrame(frameId);
  }
  private removeFrame(frame: Id): void {
    this.frames.delete(frame);
    this.root = removeFrameNode(this.root, frame);
    if (this.frames.has(this.activeFrame)) return;
    // The focus goes to the frame of the last visited tab, else to the first frame.
    const lastVisited = this.history.findLastVisited(this.panes.keys());
    this.setActiveFrame((lastVisited === null ? null : this.findFrameOfPane(lastVisited)) ?? this.findPrimaryFrame());
  }
}

function collectFrameIds(node: LayoutNode): Id[] {
  return node.kind === "frame" ? [node.frame] : node.children.flatMap(collectFrameIds);
}
function directionOfSide(side: EdgeSide): Direction {
  return side === "left" || side === "right" ? "row" : "column";
}
function offsetOfSide(side: EdgeSide): 0 | 1 {
  return side === "left" || side === "top" ? 0 : 1;
}
function rescaleSizesToOne(sizes: number[]): number[] {
  const total = sizes.reduce((sum, size) => sum + size, 0);
  return total <= 0 ? sizes.map(() => 1 / Math.max(sizes.length, 1)) : sizes.map((size) => size / total);
}
function removeFrameNode(node: LayoutNode, frame: Id): LayoutNode {
  if (node.kind !== "split") return node;
  const at = node.children.findIndex((child) => child.kind === "frame" && child.frame === frame);
  if (at < 0) return { ...node, children: node.children.map((child) => removeFrameNode(child, frame)) };
  const children = node.children.filter((_, index) => index !== at);
  const sizes = node.sizes.filter((_, index) => index !== at);
  if (children.length === 1) return children[0]!; // a split of one collapses into its child
  return { ...node, children, sizes: rescaleSizesToOne(sizes) };
}
function insertFrameBeside(node: LayoutNode, target: Id, newFrame: Id, direction: Direction, offset: 0 | 1): LayoutNode {
  const leaf: LayoutNode = { kind: "frame", frame: newFrame };
  if (node.kind === "frame") {
    if (node.frame !== target) return node;
    return { kind: "split", direction, children: offset === 0 ? [leaf, node] : [node, leaf], sizes: [0.5, 0.5] };
  }
  const at = node.children.findIndex((child) => child.kind === "frame" && child.frame === target);
  if (at < 0 || node.direction !== direction) {
    return { ...node, children: node.children.map((child) => insertFrameBeside(child, target, newFrame, direction, offset)) };
  }
  // Same direction: the new frame becomes a sibling and takes half of the target's share.
  const children = [...node.children];
  const sizes = [...node.sizes];
  const half = (sizes[at] ?? 0.5) / 2;
  sizes[at] = half;
  children.splice(at + offset, 0, leaf);
  sizes.splice(at + offset, 0, half);
  return { ...node, children, sizes };
}
function applySplitSizes(node: LayoutNode, path: number[], sizes: number[]): LayoutNode {
  if (node.kind !== "split") return node;
  if (path.length === 0) return { ...node, sizes: rescaleSizesToOne(sizes.map((size) => Math.max(size, MIN_SPLIT_FRACTION))) };
  const [index, ...rest] = path;
  return { ...node, children: node.children.map((child, at) => (at === index ? applySplitSizes(child, rest, sizes) : child)) };
}

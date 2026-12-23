// The tree of frames and the tabs (panes) in each, with no DOM: a port of egui_frames'
// layout.rs. Ids come from one counter shared by frames and panes, never reused.
import { TabHistory } from "./tab_history.js";
export const MIN_SPLIT_FRACTION = 0.1;
export const DEFAULT_EDGE_SHARE = 0.35;
/** Invariants: one frame at least; no empty frame but the last; no split of fewer than two. */
export class FramesLayout {
    root;
    frames = new Map();
    panes = new Map();
    activeFrame;
    nextId = 1;
    history = new TabHistory();
    constructor() {
        const id = this.createFrame();
        this.root = { kind: "frame", frame: id };
        this.activeFrame = id;
    }
    listFrameIds() {
        return collectFrameIds(this.root);
    }
    findPrimaryFrame() {
        return this.listFrameIds()[0] ?? this.activeFrame;
    }
    findFrameOfPane(pane) {
        for (const frame of this.frames.values())
            if (frame.panes.includes(pane))
                return frame.id;
        return null;
    }
    addPane(frame, payload, before = null) {
        const id = this.nextId++;
        this.putPane(frame, id, payload, before);
        return id;
    }
    addPaneBeside(frame, side, payload) {
        const id = this.nextId++;
        this.putPaneBeside(frame, side, id, payload);
        return id;
    }
    addPaneAgainstEdge(side, share, payload) {
        const id = this.nextId++;
        this.putPaneAgainstEdge(side, share, id, payload);
        return id;
    }
    focusPane(pane) {
        const frame = this.findFrameOfPane(pane);
        if (frame === null)
            return;
        this.frames.get(frame).activePane = pane;
        this.setActiveFrame(frame);
    }
    setActiveFrame(frame) {
        const activated = this.frames.get(frame);
        if (!activated)
            return;
        this.activeFrame = frame;
        if (activated.activePane !== null)
            this.history.recordVisit(activated.activePane);
    }
    /** Closes a pane; an emptied frame goes with it, except the last (layout.rs:464). */
    closePane(pane) {
        const frameId = this.findFrameOfPane(pane);
        if (frameId === null)
            return null;
        const frame = this.frames.get(frameId);
        const closedAt = frame.panes.indexOf(pane);
        frame.panes = frame.panes.filter((candidate) => candidate !== pane);
        this.history.forgetPane(pane);
        // Focus goes to the frame's last visited tab, else the one that slid into the closed one's place, else the one before it.
        if (frame.activePane === pane) {
            frame.activePane = this.history.findLastVisited(frame.panes) ?? frame.panes[closedAt] ?? frame.panes[frame.panes.length - 1] ?? null;
            if (frameId === this.activeFrame)
                this.setActiveFrame(frameId);
        }
        const closed = this.panes.get(pane) ?? null;
        this.panes.delete(pane);
        if (frame.panes.length === 0 && this.frames.size > 1)
            this.removeFrame(frameId);
        return closed;
    }
    movePaneToFrame(pane, frame, side, before) {
        const source = this.findFrameOfPane(pane);
        if (source === null)
            return;
        if (side === "tabs") {
            if (source === frame)
                return this.reorderPane(frame, pane, before);
            const taken = this.takePane(pane);
            if (taken !== null)
                this.putPane(frame, pane, taken, before);
            return;
        }
        if (source === frame && this.frames.get(source).panes.length === 1)
            return; // a lone tab on its own edge
        const taken = this.takePane(pane);
        if (taken !== null)
            this.putPaneBeside(frame, side, pane, taken);
    }
    movePaneAgainstEdge(pane, side, share) {
        if (this.frames.size === 1 && this.panes.size === 1)
            return;
        const taken = this.takePane(pane);
        if (taken !== null)
            this.putPaneAgainstEdge(side, share, pane, taken);
    }
    setSplitSizes(path, sizes) {
        this.root = applySplitSizes(this.root, path, sizes);
    }
    findSplitAt(path) {
        let node = this.root;
        for (const index of path)
            node = node?.kind === "split" ? node.children[index] : undefined;
        return node?.kind === "split" ? node : null;
    }
    /** Removes a pane to put it back elsewhere: same as closing it, kept as its own verb. */
    takePane(pane) {
        return this.closePane(pane);
    }
    createFrame() {
        const id = this.nextId++;
        this.frames.set(id, { id, panes: [], activePane: null });
        return id;
    }
    putPane(frame, id, payload, before) {
        const target = this.frames.get(frame);
        if (!target)
            return;
        let at = before === null ? -1 : target.panes.indexOf(before);
        if (at < 0)
            at = target.panes.length;
        target.panes.splice(at, 0, id);
        target.activePane = id;
        this.panes.set(id, payload);
        this.setActiveFrame(frame);
    }
    putPaneBeside(frame, side, id, payload) {
        const newFrame = this.createFrame();
        this.root = insertFrameBeside(this.root, frame, newFrame, directionOfSide(side), offsetOfSide(side));
        this.putPane(newFrame, id, payload, null);
    }
    putPaneAgainstEdge(side, share, id, payload) {
        const direction = directionOfSide(side);
        const clamped = Math.min(Math.max(share, MIN_SPLIT_FRACTION), 1 - MIN_SPLIT_FRACTION);
        const newFrame = this.createFrame();
        const leaf = { kind: "frame", frame: newFrame };
        const atEnd = offsetOfSide(side) === 1;
        const root = this.root;
        if (root.kind === "split" && root.direction === direction) {
            // A split already running that way takes one more child; the others give up a part.
            const sizes = root.sizes.map((size) => size * (1 - clamped));
            if (atEnd) {
                root.children.push(leaf);
                sizes.push(clamped);
            }
            else {
                root.children.unshift(leaf);
                sizes.unshift(clamped);
            }
            root.sizes = sizes;
        }
        else {
            this.root = atEnd
                ? { kind: "split", direction, children: [root, leaf], sizes: [1 - clamped, clamped] }
                : { kind: "split", direction, children: [leaf, root], sizes: [clamped, 1 - clamped] };
        }
        this.putPane(newFrame, id, payload, null);
    }
    reorderPane(frameId, pane, before) {
        const frame = this.frames.get(frameId);
        frame.panes = frame.panes.filter((candidate) => candidate !== pane);
        let at = before === null ? -1 : frame.panes.indexOf(before);
        if (at < 0)
            at = frame.panes.length;
        frame.panes.splice(at, 0, pane);
        frame.activePane = pane;
        this.setActiveFrame(frameId);
    }
    removeFrame(frame) {
        this.frames.delete(frame);
        this.root = removeFrameNode(this.root, frame);
        if (this.frames.has(this.activeFrame))
            return;
        // The focus goes to the frame of the last visited tab, else to the first frame.
        const lastVisited = this.history.findLastVisited(this.panes.keys());
        this.setActiveFrame((lastVisited === null ? null : this.findFrameOfPane(lastVisited)) ?? this.findPrimaryFrame());
    }
}
function collectFrameIds(node) {
    return node.kind === "frame" ? [node.frame] : node.children.flatMap(collectFrameIds);
}
function directionOfSide(side) {
    return side === "left" || side === "right" ? "row" : "column";
}
function offsetOfSide(side) {
    return side === "left" || side === "top" ? 0 : 1;
}
function rescaleSizesToOne(sizes) {
    const total = sizes.reduce((sum, size) => sum + size, 0);
    return total <= 0 ? sizes.map(() => 1 / Math.max(sizes.length, 1)) : sizes.map((size) => size / total);
}
function removeFrameNode(node, frame) {
    if (node.kind !== "split")
        return node;
    const at = node.children.findIndex((child) => child.kind === "frame" && child.frame === frame);
    if (at < 0)
        return { ...node, children: node.children.map((child) => removeFrameNode(child, frame)) };
    const children = node.children.filter((_, index) => index !== at);
    const sizes = node.sizes.filter((_, index) => index !== at);
    if (children.length === 1)
        return children[0]; // a split of one collapses into its child
    return { ...node, children, sizes: rescaleSizesToOne(sizes) };
}
function insertFrameBeside(node, target, newFrame, direction, offset) {
    const leaf = { kind: "frame", frame: newFrame };
    if (node.kind === "frame") {
        if (node.frame !== target)
            return node;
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
function applySplitSizes(node, path, sizes) {
    if (node.kind !== "split")
        return node;
    if (path.length === 0)
        return { ...node, sizes: rescaleSizesToOne(sizes.map((size) => Math.max(size, MIN_SPLIT_FRACTION))) };
    const [index, ...rest] = path;
    return { ...node, children: node.children.map((child, at) => (at === index ? applySplitSizes(child, rest, sizes) : child)) };
}

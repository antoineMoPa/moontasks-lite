// Paints the window in its workspace color, as moon's Palette::of_workspace: every surface moves
// by the step from the plain ground to the color's ground, so the ladder of surfaces keeps its
// distances and inks stay as they are. Dark grounds only: lite has moon's dark palette.

import type { WorkspaceColor } from "../../board_types.js";

/** moon's dark grounds (src/native/workspace_color.rs GROUNDS). */
export const WORKSPACE_GROUNDS: Record<WorkspaceColor, number> = {
  plain: 0x10141c,
  ember: 0x28161c,
  amber: 0x26201c,
  moss: 0x10221c,
  teal: 0x102426,
  ocean: 0x101a30,
  indigo: 0x1a1632,
  plum: 0x24142c,
  rose: 0x2c1422,
};

/** The surface tokens each stylesheet declares, with the value it declares: what the step moves. */
const SURFACES: Array<{ selector: string; tokens: Record<string, number> }> = [
  { selector: ":root", tokens: {
    "--bg": 0x0f1115, "--panel": 0x171a21, "--panel-2": 0x1f2430,
    "--fr-bg": 0x10141c, "--fr-frame-fill": 0x171d27, "--fr-tab-fill": 0x121822, "--fr-active-tab-fill": 0x202938,
  } },
  { selector: ".web-pane", tokens: { "--wp-panel": 0x171d27 } },
  { selector: ".file-tab", tokens: { "--ft-panel": 0x171d27, "--ft-active": 0x202938, "--ft-hover": 0x212834, "--ft-code-bg": 0x0d121a, "--ft-control": 0x121822 } },
];

/** The review page's tokens (review/review.css), in its own document. */
const REVIEW_SURFACES: Array<{ selector: string; tokens: Record<string, number> }> = [
  { selector: ":root", tokens: {
    "--bg": 0x10141c, "--panel": 0x171d27, "--header-bg": 0x10141c, "--control-bg": 0x121822, "--control-active-bg": 0x202938,
    "--row-hover-bg": 0x212834, "--code-bg": 0x0d121a, "--composer-bg": 0x1b2330, "--batch-bg": 0x202938,
  } },
];

const STYLE_ID = "workspace-color";

/** The color `hex` moves to when the ground moves from plain to `color`, each channel clamped. */
export function shiftSurfaceColor(hex: number, color: WorkspaceColor): string {
  const from = WORKSPACE_GROUNDS.plain;
  const to = WORKSPACE_GROUNDS[color];
  const channels = [16, 8, 0].map((shift) => {
    const step = ((to >> shift) & 0xff) - ((from >> shift) & 0xff);
    return Math.max(0, Math.min(255, ((hex >> shift) & 0xff) + step));
  });
  return `#${channels.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

/** The CSS a ground of `hex` paints, for a swatch. */
export function describeGroundCss(color: WorkspaceColor): string {
  return `#${WORKSPACE_GROUNDS[color].toString(16).padStart(6, "0")}`;
}

function paintSurfaces(surfaces: typeof SURFACES, color: WorkspaceColor): void {
  document.getElementById(STYLE_ID)?.remove();
  if (color === "plain") return;
  const rules = surfaces.map(({ selector, tokens }) =>
    `${selector} { ${Object.entries(tokens).map(([name, hex]) => `${name}: ${shiftSurfaceColor(hex, color)};`).join(" ")} }`);
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = rules.join("\n");
  document.head.append(style);
}

/** Paints the board page in `color`. */
export function paintWorkspaceColor(color: WorkspaceColor): void {
  paintSurfaces(SURFACES, color);
  document.documentElement.dataset.workspaceColor = color;
}

/** Paints the review page in `color`. */
export function paintReviewWorkspaceColor(color: WorkspaceColor): void {
  paintSurfaces(REVIEW_SURFACES, color);
}

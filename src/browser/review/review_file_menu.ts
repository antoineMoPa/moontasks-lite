// moon's file menu (review/sidebar.rs): a right-click on a file of the review opens it, stages
// it, or discards it. Discarding asks in the menu itself: the first press arms it, the second acts.
// Every row stays on one line, and the menu keeps its width when the question takes its place.

import type { DiffFile } from "../../board_types.js";
import { createElement, showError } from "../dom_helpers.js";

export interface FileMenuActions {
  openFile(file: DiffFile): void;
  setFileStage(file: DiffFile, stage: boolean): void;
  discardFile(file: DiffFile): void;
}

const WINDOW_MARGIN_PX = 8;
let closeOpenMenu: (() => void) | null = null;

/** On macOS a ctrl-click can send a click after the menu it opened: that click is not for the row. */
export function isFileMenuOpen(): boolean {
  return closeOpenMenu !== null;
}

export function showFileMenu(event: MouseEvent, file: DiffFile, fullPath: string, actions: FileMenuActions): void {
  event.preventDefault();
  closeOpenMenu?.();
  const menu = createElement("div", { class: "menu file-menu", role: "menu" });

  const closeMenu = () => {
    menu.remove();
    closeOpenMenu = null;
    window.removeEventListener("pointerdown", closeOnPressOutside, true);
    window.removeEventListener("keydown", closeOnEscape, true);
    window.removeEventListener("wheel", closeOnPressOutside, true);
    window.removeEventListener("blur", closeMenu);
    window.removeEventListener("resize", closeMenu);
  };
  const closeOnPressOutside = (press: Event) => {
    if (!menu.contains(press.target as Node)) closeMenu();
  };
  const closeOnEscape = (key: KeyboardEvent) => {
    if (key.key !== "Escape") return;
    key.preventDefault();
    key.stopPropagation();
    closeMenu();
  };
  const renderItem = (label: string, hover: string, act: () => void, warns = false) => {
    const item = createElement("button", { class: `menu__item${warns ? " menu__item--warn" : ""}`, role: "menuitem", title: hover }, label);
    item.addEventListener("click", act);
    return item;
  };
  const renderClosingItem = (label: string, hover: string, act: () => void) => renderItem(label, hover, () => {
    closeMenu();
    act();
  });
  const renderRule = () => createElement("div", { class: "file-menu__rule" });

  if (file.status !== "deleted") menu.append(renderClosingItem("open the file", "Open the file in a tab (⌘-click)", () => actions.openFile(file)));
  menu.append(renderClosingItem("copy path", `Copy ${fullPath}`, () => void navigator.clipboard.writeText(fullPath).catch(showError)));

  // A commit, and a page of every review, have no index behind them: only the file itself is left.
  if (file.stage) {
    menu.append(renderRule());
    if (file.stage !== "staged") menu.append(renderClosingItem("stage the whole file", "Put every change of the file in the next commit", () => actions.setFileStage(file, true)));
    if (file.stage !== "unstaged") menu.append(renderClosingItem("unstage the whole file", "Take the file out of the next commit; its changes stay", () => actions.setFileStage(file, false)));
    const discard = renderItem("discard the whole file", describeDiscard(file), () => {
      const confirm = renderItem("[really discard the whole file]", `${describeDiscard(file)}. This cannot be undone`, () => undefined, true);
      confirm.addEventListener("click", (click) => {
        // The second click of a double-click is not an answer to the question.
        if (click.detail > 1) return;
        closeMenu();
        actions.discardFile(file);
      });
      discard.replaceWith(confirm, renderClosingItem("[keep]", "Leave it alone", () => undefined));
      placeMenu(menu, event);
    }, true);
    menu.append(renderRule(), discard);
  }

  document.body.append(menu);
  placeMenu(menu, event);
  closeOpenMenu = closeMenu;
  window.addEventListener("pointerdown", closeOnPressOutside, true);
  window.addEventListener("keydown", closeOnEscape, true);
  window.addEventListener("wheel", closeOnPressOutside, true);
  window.addEventListener("blur", closeMenu);
  window.addEventListener("resize", closeMenu);
}

function describeDiscard(file: DiffFile): string {
  if (file.movedFrom) return `Undo the move: put the file back at ${file.movedFrom}, and throw its changes away`;
  if (file.movedTo) return `Undo the move: put the file back here, and delete ${file.movedTo}`;
  if (file.status === "added") return "Delete this new file";
  if (file.status === "deleted") return "Bring the deleted file back";
  return "Throw every change in the file away, staged ones too";
}

/** At the pointer, moved in as needed to stand whole inside the window. */
function placeMenu(menu: HTMLElement, pointer: MouseEvent): void {
  menu.style.left = `${Math.max(WINDOW_MARGIN_PX, Math.min(pointer.clientX, window.innerWidth - menu.offsetWidth - WINDOW_MARGIN_PX))}px`;
  menu.style.top = `${Math.max(WINDOW_MARGIN_PX, Math.min(pointer.clientY, window.innerHeight - menu.offsetHeight - WINDOW_MARGIN_PX))}px`;
}

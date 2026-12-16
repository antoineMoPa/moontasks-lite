// The menu bar classic moon draws inside its window on Linux (src/native/menu/linux.rs): egui's
// MenuBar on the header ground, plain words that open a popup of items, shortcut text on the
// right, submenus that open on hover. Once one menu is open, hovering another word opens that one.

import { createElement } from "../dom_helpers.js";
import "./menu_bar.css";

export type MenuEntry =
  | { kind: "item"; label: string; shortcut?: string; disabled?: boolean; run: () => void }
  | { kind: "submenu"; label: string; entries: () => MenuEntry[] }
  | { kind: "note"; label: string }
  | { kind: "separator" };

export interface MenuDefinition {
  title: string;
  /** Built each time the menu opens, so it shows what the project says now. */
  entries: () => MenuEntry[];
}

/** How long the pointer may cross another item before a submenu it left closes. */
const SUBMENU_CLOSE_DELAY_MS = 180;

export function createMenuBar(menus: MenuDefinition[]): HTMLElement {
  const bar = createElement("nav", { class: "mb-bar", role: "menubar" });
  let openMenu: { button: HTMLElement; popup: HTMLElement } | null = null;

  const closeMenus = () => {
    if (!openMenu) return;
    openMenu.button.classList.remove("open");
    openMenu.popup.remove();
    openMenu = null;
    document.removeEventListener("pointerdown", closeOnOutsidePointer, true);
    document.removeEventListener("keydown", closeOnEscape, true);
  };
  const closeOnOutsidePointer = (event: PointerEvent) => {
    // A press on a bar word is its own toggle; one inside a popup is an item's click.
    if (event.target instanceof Element && event.target.closest(".mb-popup, .mb-button")) return;
    closeMenus();
  };
  const closeOnEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    closeMenus();
  };

  const openMenuOf = (button: HTMLElement, menu: MenuDefinition) => {
    closeMenus();
    const popup = buildMenuPopup(menu.entries(), closeMenus);
    const box = button.getBoundingClientRect();
    popup.style.left = `${box.left}px`;
    popup.style.top = `${box.bottom + 2}px`;
    document.body.append(popup);
    button.classList.add("open");
    openMenu = { button, popup };
    document.addEventListener("pointerdown", closeOnOutsidePointer, true);
    document.addEventListener("keydown", closeOnEscape, true);
  };

  for (const menu of menus) {
    const button = createElement("button", { class: "mb-button", type: "button", role: "menuitem" }, menu.title);
    button.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      if (openMenu?.button === button) closeMenus();
      else openMenuOf(button, menu);
    });
    button.addEventListener("pointerenter", () => {
      if (openMenu && openMenu.button !== button) openMenuOf(button, menu);
    });
    bar.append(button);
  }
  return bar;
}

function buildMenuPopup(entries: MenuEntry[], closeMenus: () => void): HTMLElement {
  const popup = createElement("div", { class: "mb-popup", role: "menu" });
  let openSubmenu: { row: HTMLElement; popup: HTMLElement } | null = null;
  let closeTimer: ReturnType<typeof setTimeout> | null = null;
  const closeSubmenu = () => {
    if (closeTimer) clearTimeout(closeTimer);
    closeTimer = null;
    openSubmenu?.row.classList.remove("open");
    openSubmenu?.popup.remove();
    openSubmenu = null;
  };

  for (const entry of entries) {
    if (entry.kind === "separator") {
      popup.append(createElement("div", { class: "mb-separator" }));
      continue;
    }
    if (entry.kind === "note") {
      popup.append(createElement("div", { class: "mb-note" }, entry.label));
      continue;
    }
    const row = createElement("button", { class: "mb-item", type: "button", role: "menuitem" },
      createElement("span", { class: "mb-label" }, entry.label),
      entry.kind === "submenu"
        ? createElement("span", { class: "mb-arrow" }, "⏵")
        : entry.shortcut ? createElement("span", { class: "mb-shortcut" }, entry.shortcut) : null);
    if (entry.kind === "item") {
      if (entry.disabled) row.classList.add("disabled");
      row.addEventListener("pointerenter", () => {
        if (openSubmenu && !closeTimer) closeTimer = setTimeout(closeSubmenu, SUBMENU_CLOSE_DELAY_MS);
      });
      row.addEventListener("click", () => {
        if (entry.disabled) return;
        closeMenus();
        entry.run();
      });
    } else {
      row.addEventListener("pointerenter", () => {
        if (closeTimer) clearTimeout(closeTimer);
        closeTimer = null;
        if (openSubmenu?.row === row) return;
        closeSubmenu();
        const child = buildMenuPopup(entry.entries(), closeMenus);
        const box = row.getBoundingClientRect();
        child.style.left = `${box.right + 2}px`;
        child.style.top = `${box.top - 4}px`;
        child.addEventListener("pointerenter", () => {
          if (closeTimer) clearTimeout(closeTimer);
          closeTimer = null;
        });
        popup.append(child);
        row.classList.add("open");
        openSubmenu = { row, popup: child };
      });
    }
    popup.append(row);
  }
  return popup;
}

// The Project Settings pane, as moon's src/native/project_pane.rs: the targets the Project menu
// builds and runs (names down the left, the picked one's boxes on the right), saved to the repo's
// `.moontasks.json` as they are typed, and the workspace color swatches, kept per person in
// `~/.moontasks/settings.json`. Indentation and the day's end stay in the file as they are.

import { WORKSPACE_COLORS, type BuildTarget } from "../../board_types.js";
import { createElement, showError } from "../dom_helpers.js";
import type { FramesLayout, Id } from "../frames/frames_layout.js";
import type { FramePane, FramesView } from "../frames/frames_view.js";
import { OPEN_PROJECT_SETTINGS_EVENT, readProject, refreshProject, saveProjectTargets, setWorkspaceColor, watchProject } from "./project_state.js";
import { describeGroundCss } from "./workspace_paint.js";
import "./project_pane.css";

/** Typing pauses this long before the file is written. */
const SAVE_PAUSE_MS = 400;

/** moon's boxes: what each command box is for, said above it and hinted inside it. */
const COMMAND_BOXES: Array<{ key: "build" | "run"; label: string; hint: string }> = [
  { key: "build", label: "build command", hint: "the command that builds this target" },
  { key: "run", label: "run command", hint: "the command that runs this target" },
];

export interface ProjectPaneHost {
  layout: FramesLayout<FramePane>;
  frames: FramesView;
  openSidePane(payload: FramePane): Id;
}

export function openProjectSettings(): void {
  document.dispatchEvent(new CustomEvent(OPEN_PROJECT_SETTINGS_EVENT));
}

export function installProjectPane(host: ProjectPaneHost): void {
  let open: { paneId: Id; pane: ProjectPane } | null = null;
  document.addEventListener(OPEN_PROJECT_SETTINGS_EVENT, () => {
    if (open && host.layout.panes.has(open.paneId)) return host.frames.focusFramePane(open.paneId);
    const pane = new ProjectPane();
    const paneId = host.openSidePane({
      title: "Project Settings",
      hover: "the repo's .moontasks.json, and this window's color",
      element: pane.element,
      closable: true,
      onPaneClosed: () => {
        pane.disposeProjectPane();
        open = null;
      },
    });
    open = { paneId, pane };
  });
}

class ProjectPane {
  readonly element = createElement("div", { class: "project-pane" });
  private targets: BuildTarget[] = [];
  private selected = 0;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly stopWatching: () => void;

  constructor() {
    this.takeTargetsFromProject();
    this.stopWatching = watchProject(() => {
      // Typing wins over a refetch: the pending save is the newer word.
      if (this.saveTimer || this.element.contains(document.activeElement)) return this.renderProjectPane(false);
      this.takeTargetsFromProject();
    });
    void refreshProject();
  }

  disposeProjectPane(): void {
    this.stopWatching();
    if (this.saveTimer) this.saveTargetsNow();
  }

  private takeTargetsFromProject(): void {
    this.targets = readProject().targets.map((target) => ({ ...target }));
    this.selected = Math.min(this.selected, Math.max(0, this.targets.length - 1));
    this.renderProjectPane(true);
  }

  private saveTargetsSoon(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.saveTargetsNow(), SAVE_PAUSE_MS);
  }

  private saveTargetsNow(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    saveProjectTargets(this.targets).catch(showError);
  }

  /** `rebuildBoxes` false keeps the boxes (and the caret in them) and redraws the rest. */
  private renderProjectPane(rebuildBoxes: boolean): void {
    const project = readProject();
    if (!rebuildBoxes && this.element.childElementCount) {
      this.element.querySelector(".project-colors")?.replaceWith(this.buildColorRow());
      return;
    }
    const problem = project.fileProblem
      ? [createElement("div", { class: "project-problem" }, `${project.fileProblem}: fix it by hand, moon would refuse the file`)]
      : [];
    this.element.replaceChildren(
      createElement("div", { class: "project-title" }, "Project Settings"),
      createElement("div", { class: "project-divider" }),
      ...problem,
      createElement("div", { class: "project-heading" }, "targets"),
      createElement("div", { class: "project-targets" }, this.buildTargetList(), this.buildTargetBoxes()),
      this.buildColorRow(),
    );
  }

  private buildTargetList(): HTMLElement {
    const list = createElement("div", { class: "project-target-list" });
    this.targets.forEach((target, place) => {
      const row = createElement("button", { class: `project-target${place === this.selected ? " selected" : ""}`, type: "button", title: "right-click to remove" },
        target.name.trim() ? target.name : createElement("i", { class: "subtle" }, "no name"));
      row.addEventListener("click", () => {
        this.selected = place;
        this.renderProjectPane(true);
      });
      row.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        this.removeTarget(place);
      });
      list.append(row);
    });
    const add = createElement("button", { class: "project-target add", type: "button" }, "+ add target");
    add.addEventListener("click", () => {
      this.targets.push({ name: "" });
      this.selected = this.targets.length - 1;
      this.renderProjectPane(true);
      this.element.querySelector<HTMLInputElement>(".project-box[data-key=name]")?.focus();
    });
    list.append(add);
    return list;
  }

  private removeTarget(place: number): void {
    this.targets.splice(place, 1);
    this.selected = Math.max(0, Math.min(this.selected, this.targets.length - 1));
    this.renderProjectPane(true);
    this.saveTargetsNow();
  }

  private buildTargetBoxes(): HTMLElement {
    const boxes = createElement("div", { class: "project-boxes" });
    const target = this.targets[this.selected];
    if (!target) {
      boxes.append(createElement("div", { class: "project-note" }, "no targets: the Project menu has nothing to build"));
      return boxes;
    }
    const duplicate = createElement("div", { class: "project-note warn hidden" }, "another target has this name: the menu runs the first");
    const showDuplicate = () => duplicate.classList.toggle("hidden",
      !this.targets.some((other, place) => place !== this.selected && other.name.trim() && other.name.trim() === target.name.trim()));
    showDuplicate();
    const box = (key: "name" | "build" | "run", label: string, hint: string) => {
      const input = createElement("input", { class: "project-box", "data-key": key, placeholder: hint, spellcheck: "false", autocomplete: "off" });
      input.value = target[key] ?? "";
      input.addEventListener("input", () => {
        if (key === "name") {
          target.name = input.value;
          showDuplicate();
          const row = this.element.querySelectorAll(".project-target")[this.selected];
          if (row) row.textContent = input.value.trim() || "no name";
        } else target[key] = input.value;
        this.saveTargetsSoon();
      });
      return [createElement("div", { class: "project-label" }, label), input];
    };
    boxes.append(...box("name", "name", "what the Project menu calls it"), duplicate);
    for (const { key, label, hint } of COMMAND_BOXES) boxes.append(...box(key, label, hint));
    const remove = createElement("button", { class: "project-remove", type: "button" }, "remove target");
    remove.addEventListener("click", () => this.removeTarget(this.selected));
    boxes.append(remove);
    return boxes;
  }

  private buildColorRow(): HTMLElement {
    const current = readProject().workspaceColor;
    const swatches = createElement("div", { class: "project-swatches" });
    for (const color of WORKSPACE_COLORS) {
      const swatch = createElement("button", { class: `project-swatch${color === current ? " current" : ""}`, type: "button", title: color, "aria-label": color });
      swatch.style.background = describeGroundCss(color);
      swatch.addEventListener("click", () => setWorkspaceColor(color));
      swatches.append(swatch);
    }
    return createElement("div", { class: "project-colors" },
      createElement("div", { class: "project-heading" }, "workspace color"),
      swatches,
      createElement("div", { class: "project-note" }, current),
    );
  }
}

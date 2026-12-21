// Drag a swimlane by its bar: it follows the pointer, the other lanes slide aside to open the
// place it would land in, and on release it glides into that place (as columns do sideways).

const DRAG_THRESHOLD_PX = 4;

export interface LaneDragHandlers {
  onDragStarted(): void;
  /** The lanes' new order, top to bottom; the DOM already shows it. */
  onDropped(order: string[]): void;
  /** Let go where it started. */
  onCanceled(): void;
}

/** `rows` holds the `.lane-row`s, each named by its `data-lane`. */
export function attachLaneDrag(rows: HTMLElement, handlers: LaneDragHandlers): void {
  rows.addEventListener("pointerdown", (down) => {
    const bar = (down.target as HTMLElement).closest<HTMLElement>(".lane-bar.movable");
    if (!bar || down.button !== 0 || (down.target as HTMLElement).closest("button, input, .inline-edit")) return;
    const lanes = [...rows.querySelectorAll<HTMLElement>(":scope > .lane-row")];
    const row = bar.closest<HTMLElement>(".lane-row");
    if (!row) return;
    const from = lanes.indexOf(row);
    const rects = lanes.map((element) => element.getBoundingClientRect());
    const gap = lanes.length > 1 ? rects[1]!.top - rects[0]!.bottom : 0;
    const step = rects[from]!.height + gap;
    let dragging = false;
    let target = from;

    const moveLane = (move: PointerEvent) => {
      const dy = move.clientY - down.clientY;
      if (!dragging) {
        if (Math.abs(dy) < DRAG_THRESHOLD_PX) return;
        dragging = true;
        row.classList.add("lane-row-dragging");
        document.body.classList.add("lane-drag-on");
        handlers.onDragStarted();
      }
      row.style.transform = `translateY(${dy}px)`;
      const center = rects[from]!.top + rects[from]!.height / 2 + dy;
      target = lanes.filter((_other, index) => index !== from && rects[index]!.top + rects[index]!.height / 2 < center).length;
      lanes.forEach((other, index) => {
        if (index === from) return;
        const shift = index > from && index <= target ? -step : index < from && index >= target ? step : 0;
        other.style.transform = shift ? `translateY(${shift}px)` : "";
      });
    };

    const finishDrag = () => {
      window.removeEventListener("pointermove", moveLane);
      window.removeEventListener("pointerup", finishDrag);
      window.removeEventListener("pointercancel", finishDrag);
      if (!dragging) return;
      document.body.classList.remove("lane-drag-on");
      // A drag is not a click on the bar: it would fold the lane. The click, if any, comes now.
      const swallowClick = (click: MouseEvent) => click.stopPropagation();
      window.addEventListener("click", swallowClick, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallowClick, { capture: true }));
      const releasedTop = row.getBoundingClientRect().top;
      for (const element of lanes) {
        element.classList.add("lane-no-transition");
        element.style.transform = "";
      }
      const order = lanes.filter((element) => element !== row);
      order.splice(target, 0, row);
      rows.insertBefore(row, order[target + 1] ?? lanes[lanes.length - 1]!.nextElementSibling);
      glideIntoPlace(row, releasedTop);
      requestAnimationFrame(() => lanes.forEach((element) => element.classList.remove("lane-no-transition")));
      if (target !== from) handlers.onDropped(order.map((element) => element.dataset.lane!));
      else handlers.onCanceled();
    };

    // The bar is a thin strip: a quick drag leaves it before it passes the threshold.
    window.addEventListener("pointermove", moveLane);
    window.addEventListener("pointerup", finishDrag);
    window.addEventListener("pointercancel", finishDrag);
  });
}

/** The dropped lane starts where it was let go and slides into its slot. */
function glideIntoPlace(row: HTMLElement, releasedTop: number): void {
  row.style.transform = `translateY(${releasedTop - row.getBoundingClientRect().top}px)`;
  row.getBoundingClientRect();
  requestAnimationFrame(() => {
    row.classList.remove("lane-no-transition");
    row.style.transform = "";
    row.addEventListener("transitionend", () => row.classList.remove("lane-row-dragging"), { once: true });
    setTimeout(() => row.classList.remove("lane-row-dragging"), 400);
  });
}

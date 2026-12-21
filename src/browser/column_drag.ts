// Drag a column by its heading: it follows the pointer, and the other columns slide aside to
// open the place it would land in, so the drop changes nothing that is not already on screen.

const DRAG_THRESHOLD_PX = 4;

export interface ColumnDragHandlers {
  onDragStarted(): void;
  /** The new order, left to right; the DOM already shows it. */
  onDropped(orderedIds: string[]): void;
  onCanceled(): void;
  /** Elements that slide with a column: its cells in each swimlane. */
  listFollowers?(columnId: string): HTMLElement[];
}

export function attachColumnDrag(heading: HTMLElement, column: HTMLElement, handlers: ColumnDragHandlers): void {
  heading.addEventListener("pointerdown", (down) => {
    if (down.button !== 0 || (down.target as HTMLElement).closest("button, input")) return;
    const board = column.parentElement;
    if (!board) return;
    const columns = [...board.querySelectorAll<HTMLElement>(":scope > .column[data-column-id]")];
    const from = columns.indexOf(column);
    const rects = columns.map((element) => element.getBoundingClientRect());
    const step = columns.length > 1 ? rects[1]!.left - rects[0]!.left : rects[0]!.width;
    let dragging = false;
    let target = from;
    const followers = columns.map((element) => handlers.listFollowers?.(element.dataset.columnId ?? "") ?? []);
    const shiftColumn = (index: number, transform: string) => {
      for (const element of [columns[index]!, ...followers[index]!]) element.style.transform = transform;
    };

    const moveColumn = (move: PointerEvent) => {
      const dx = move.clientX - down.clientX;
      if (!dragging) {
        if (Math.abs(dx) < DRAG_THRESHOLD_PX) return;
        dragging = true;
        heading.setPointerCapture(down.pointerId);
        column.classList.add("column-dragging");
        handlers.onDragStarted();
      }
      shiftColumn(from, `translateX(${dx}px)`);
      const center = rects[from]!.left + rects[from]!.width / 2 + dx;
      target = columns.filter((other, index) => index !== from && rects[index]!.left + rects[index]!.width / 2 < center).length;
      columns.forEach((other, index) => {
        if (index === from) return;
        const shift = index > from && index <= target ? -step : index < from && index >= target ? step : 0;
        shiftColumn(index, shift ? `translateX(${shift}px)` : "");
      });
    };

    const finishDrag = (canceled: boolean) => {
      heading.removeEventListener("pointermove", moveColumn);
      heading.removeEventListener("pointerup", dropColumn);
      heading.removeEventListener("pointercancel", cancelDrag);
      if (!dragging) return;
      for (const element of [...columns, ...followers.flat()]) {
        element.classList.add("column-no-transition");
        element.style.transform = "";
      }
      column.classList.remove("column-dragging");
      // A drag is not a click on whatever is under the pointer when it ends.
      heading.addEventListener("click", (click) => click.stopPropagation(), { capture: true, once: true });
      if (canceled || target === from) {
        handlers.onCanceled();
      } else {
        const order = columns.filter((element) => element !== column);
        order.splice(target, 0, column);
        const anchor = order[target + 1] ?? board.querySelector(":scope > :not(.column[data-column-id])");
        board.insertBefore(column, anchor ?? null);
        handlers.onDropped(order.map((element) => element.dataset.columnId!));
      }
      requestAnimationFrame(() => [...columns, ...followers.flat()].forEach((element) => element.classList.remove("column-no-transition")));
    };
    const dropColumn = () => finishDrag(false);
    const cancelDrag = () => finishDrag(true);

    heading.addEventListener("pointermove", moveColumn);
    heading.addEventListener("pointerup", dropColumn);
    heading.addEventListener("pointercancel", cancelDrag);
  });
}

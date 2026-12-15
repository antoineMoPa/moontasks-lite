// A click is a press and a release on the same element. A render that swaps the element out
// between the two eats the click: the first click into the review iframe focuses its window,
// the focus reload rebuilds the header, and [commit] needed a second click. Renders that a
// press can race wait here until the release has landed.

let pointerIsDown = false;
const waitingWork = new Set<() => void>();

window.addEventListener("pointerdown", () => { pointerIsDown = true; }, true);
window.addEventListener("pointerup", releasePointerHold, true);
window.addEventListener("pointercancel", releasePointerHold, true);
// A release outside the window never reaches it: a window losing focus ends the press too.
window.addEventListener("blur", releasePointerHold);

function releasePointerHold(): void {
  pointerIsDown = false;
  if (!waitingWork.size) return;
  // The click fires after pointerup: run once it has gone through.
  setTimeout(runWaitingWork, 0);
}

function runWaitingWork(): void {
  if (pointerIsDown) return;
  const work = [...waitingWork];
  waitingWork.clear();
  for (const run of work) run();
}

/** Runs now, or, while a mouse button is held, once its click has landed (once per function). */
export function runWhenPointerIsUp(work: () => void): void {
  if (!pointerIsDown) return void work();
  waitingWork.add(work);
}

export function isPointerDown(): boolean {
  return pointerIsDown;
}

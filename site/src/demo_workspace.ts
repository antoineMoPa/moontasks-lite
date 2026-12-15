// The demo's opening layout, made the way a person would make it: click the card in progress,
// then open its agent's terminal, which joins the task pane's frame as a tab in front. It
// drives the real app through its DOM, so it uses no hook of the app's own.

const DEMO_TASK_ID = "fix-hourly-timezone";

/** Resolves once `find` gives an element, or with null after `timeoutMs`. */
function waitForElement<T extends Element>(find: () => T | null, timeoutMs = 5000): Promise<T | null> {
  return new Promise((resolve) => {
    const startedAt = performance.now();
    const check = () => {
      const found = find();
      if (found) return resolve(found);
      if (performance.now() - startedAt > timeoutMs) return resolve(null);
      requestAnimationFrame(check);
    };
    check();
  });
}

function waitFor(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Board | one side frame: the task pane's tab, and the agent's terminal typing in front. */
export async function arrangeDemoWorkspace(): Promise<void> {
  const card = await waitForElement(() => document.querySelector<HTMLElement>(`.card[data-task-id="${DEMO_TASK_ID}"]`));
  if (!card) return;
  card.click();
  const runButton = await waitForElement(() => document.querySelector<HTMLButtonElement>(".task-pane .run-name.running_here"));
  if (!runButton) return;
  await waitFor(500);
  runButton.click();
}

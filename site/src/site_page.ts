// The marketing page: the live demo in an iframe on wide screens (a still on narrow ones),
// its reset button, and the copy button of the install command.

const WIDE_ENOUGH_FOR_DEMO = "(min-width: 760px)";
const DEMO_URL = "demo/index.html";

function mountDemoFrame(host: HTMLElement): HTMLIFrameElement {
  const frame = document.createElement("iframe");
  frame.className = "demo-iframe";
  frame.title = "moontasks-lite live demo";
  frame.src = DEMO_URL;
  host.querySelector("iframe")?.remove();
  host.append(frame);
  host.classList.add("live");
  return frame;
}

function installDemo(): void {
  const host = document.querySelector<HTMLElement>("[data-demo-frame]");
  const reset = document.querySelector<HTMLButtonElement>("[data-reset-demo]");
  if (!host) return;
  const wide = window.matchMedia(WIDE_ENOUGH_FOR_DEMO);
  // A phone keeps the still: the demo is a desktop app, and loads its WASM only when shown.
  const mountWhenWide = () => {
    if (wide.matches && !host.querySelector("iframe")) mountDemoFrame(host);
  };
  mountWhenWide();
  wide.addEventListener("change", mountWhenWide);
  reset?.addEventListener("click", () => {
    if (wide.matches) mountDemoFrame(host).focus();
  });
}

function installCopyButtons(): void {
  for (const button of document.querySelectorAll<HTMLButtonElement>("[data-copy]")) {
    const text = button.dataset.copy ?? "";
    button.addEventListener("click", async () => {
      const label = button.querySelector(".copy-label");
      try {
        await navigator.clipboard.writeText(text);
        if (label) label.textContent = "Copied";
        window.setTimeout(() => {
          if (label) label.textContent = "Copy";
        }, 1800);
      } catch {
        window.prompt("Copy the install command:", text);
      }
    });
  }
}

installDemo();
installCopyButtons();

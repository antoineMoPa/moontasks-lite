// Turns the system's text correction off in every text field of the page.

const EDITABLE = "input, textarea, [contenteditable]:not([contenteditable=false])";

/**
 * macOS and the browser otherwise rewrite words as they are typed: autocorrect, capitals, inline
 * predictions. It is done as a field takes the focus, so fields that libraries create (the
 * editor's search box) and fields added later are covered too.
 */
export function disableTextCorrectionOnFocus(): void {
  document.addEventListener("focusin", (event) => {
    if (event.target instanceof HTMLElement && event.target.matches(EDITABLE)) disableTextCorrectionOf(event.target);
  }, { capture: true });
}

function disableTextCorrectionOf(field: HTMLElement): void {
  field.setAttribute("autocorrect", "off");
  field.setAttribute("autocapitalize", "off");
  field.setAttribute("spellcheck", "false");
  field.setAttribute("writingsuggestions", "false");
}

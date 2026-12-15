// The passphrase question of an encrypted tab (moon's encrypted.rs): asked before the text is
// shown, and asked twice before every save. What is typed is read once, sent with the one
// request it is for, and the fields are emptied; the tab keeps no passphrase.

import { createElement } from "../dom_helpers.js";

export type PassphraseAskKind = "opening" | "saving";

export interface PassphraseAskHooks {
  /** Resolves when the request is done; rejects with the reason to show under the fields. */
  onPassphraseGiven(passphrase: string): Promise<void>;
  onAskCancelled(): void;
}

/** One question, drawn into a fresh element; `element` is what the tab puts on screen. */
export class PassphraseAsk {
  readonly element: HTMLElement;
  private readonly typed: HTMLInputElement;
  private readonly repeated: HTMLInputElement | null;
  private readonly refusal: HTMLElement;
  private readonly actions: HTMLElement;
  private trying = false;

  constructor(readonly kind: PassphraseAskKind, private readonly hooks: PassphraseAskHooks) {
    this.typed = createPassphraseField("passphrase");
    this.repeated = kind === "saving" ? createPassphraseField("passphrase again") : null;
    this.refusal = createElement("div", { class: "file-passphrase-refusal" });
    this.actions = createElement("div", { class: "file-passphrase-actions" });
    this.element = createElement(
      "div",
      { class: "file-passphrase" },
      createElement("div", { class: "file-passphrase-question" }, kind === "opening"
        ? "This file is encrypted. Type its passphrase to open it."
        : "Type the passphrase to encrypt this file with, twice."),
      this.typed,
      this.repeated,
      this.actions,
      this.refusal,
    );
    for (const field of [this.typed, this.repeated]) {
      field?.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          void this.submitPassphrase();
        }
        if (event.key === "Escape" && this.kind === "saving") {
          event.preventDefault();
          this.cancelAsk();
        }
      });
    }
    this.drawAskActions();
  }

  focusAsk(): void {
    setTimeout(() => this.typed.focus());
  }

  private drawAskActions(): void {
    if (this.kind === "opening") {
      this.actions.replaceChildren(this.trying
        ? createElement("span", { class: "file-spinner", title: "decrypting" })
        : createQuietButton("[open]", "", () => void this.submitPassphrase()));
      return;
    }
    this.actions.replaceChildren(
      createQuietButton(this.trying ? "encrypting…" : "[encrypt and save]", "", () => void this.submitPassphrase()),
      createQuietButton("[cancel]", "", () => this.cancelAsk()),
    );
  }

  private cancelAsk(): void {
    this.wipeFields();
    this.hooks.onAskCancelled();
  }

  private wipeFields(): void {
    this.typed.value = "";
    if (this.repeated) this.repeated.value = "";
  }

  private async submitPassphrase(): Promise<void> {
    if (this.trying) return;
    if (!this.typed.value) {
      if (this.kind === "saving") this.refusal.textContent = "type a passphrase";
      return;
    }
    if (this.repeated && this.typed.value !== this.repeated.value) {
      this.refusal.textContent = "the two passphrases differ";
      this.repeated.value = "";
      this.repeated.focus();
      return;
    }
    // Read once, then the fields are emptied: the request is the only holder from here.
    const passphrase = this.typed.value;
    this.wipeFields();
    this.trying = true;
    this.refusal.textContent = "";
    this.drawAskActions();
    try {
      await this.hooks.onPassphraseGiven(passphrase);
    } catch (error) {
      this.refusal.textContent = error instanceof Error ? error.message : String(error);
      this.typed.focus();
    } finally {
      this.trying = false;
      this.drawAskActions();
    }
  }
}

function createPassphraseField(hint: string): HTMLInputElement {
  const field = createElement("input", {
    class: "file-passphrase-field",
    type: "password",
    placeholder: hint,
    autocomplete: "new-password",
    spellcheck: "false",
    "data-lpignore": "true",
  });
  return field;
}

/** moon's quiet_button: a `[label]` with no frame. */
export function createQuietButton(label: string, hover: string, onClick: () => void): HTMLButtonElement {
  const button = createElement("button", { class: "quiet-button", type: "button" }, label);
  if (hover) button.title = hover;
  button.addEventListener("click", (event) => {
    event.preventDefault();
    onClick();
  });
  return button;
}

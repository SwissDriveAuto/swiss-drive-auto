/**
 * A modal yes / no question over everything (the 3D view and the map). Enter,
 * Space or the pad's A take the button with the golden mark (box-choice.ts): Yes at
 * first, or No when a Yes loses something; Escape, Backspace or the pad's B answer
 * no; the arrows, W A S D, Tab, the left stick and the d-pad move the mark. While it is open it takes every key press (key
 * releases pass, so nothing stays held) and main.ts pauses the other pad
 * input and the map.
 */
import { inputHeld } from './input-hold.ts';
import { BoxChoice } from './box-choice.ts';
import type { PadState } from './gamepad.ts';
import { t } from './locale.ts';

export interface ConfirmOptions {
  yes?: string;
  no?: string;
  /** Only one dialog at a time: a second `ask` replaces the first, which counts as dismissed. */
  onNo?(): void;
  /** No does something of its own: dismissing the question (Escape, the pad's B) then does nothing instead. */
  keepOnDismiss?: boolean;
  /** A Yes loses something (a race, an object, unsaved work): No has the mark at first. */
  loses?: boolean;
}

/** The places of the two buttons. */
const [YES, NO] = [0, 1];

export class ConfirmDialog {
  readonly root: HTMLDivElement;
  private readonly text: HTMLParagraphElement;
  private readonly yesButton: HTMLButtonElement;
  private readonly noButton: HTMLButtonElement;
  private onYes: (() => void) | undefined;
  private onNo: (() => void) | undefined;
  private keepOnDismiss = false;
  private readonly choice: BoxChoice;
  /** Aborted by `dispose`: removes the window listener. */
  private readonly listening = new AbortController();

  /** `pads`: the browser's gamepads (tests pass their own). */
  constructor(pads?: () => readonly (PadState | null)[]) {
    this.choice = new BoxChoice({ deaf: 300, pads });
    this.root = document.createElement('div');
    this.root.className = 'confirm-dialog';
    this.root.hidden = true;
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-modal', 'true');
    const box = document.createElement('div');
    box.className = 'confirm-box';
    this.text = document.createElement('p');
    this.yesButton = this.makeButton(() => this.answer(true));
    this.noButton = this.makeButton(() => this.answer(false));
    const buttons = document.createElement('div');
    buttons.className = 'confirm-buttons';
    buttons.append(this.yesButton, this.noButton);
    box.append(this.text, buttons);
    this.root.append(box);
    this.choice.show([this.yesButton, this.noButton]);
    // a click on the backdrop is no answer; it only keeps the click from reaching what lies below
    this.root.addEventListener('pointerdown', (e) => e.stopPropagation());
    window.addEventListener('keydown', (e) => this.key(e), { capture: true, signal: this.listening.signal });
  }

  /** Stops listening to the keyboard and takes the dialog off the page. */
  dispose(): void {
    this.listening.abort();
    this.root.remove();
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  /** Shows the question; `onYes` runs when it is answered yes. */
  ask(question: string, onYes: () => void, opts: ConfirmOptions = {}): void {
    if (this.isOpen) this.dismiss();
    this.text.textContent = question;
    this.yesButton.textContent = opts.yes ?? t('game.confirm.yes');
    this.noButton.textContent = opts.no ?? t('game.confirm.no');
    this.onYes = onYes;
    this.onNo = opts.onNo;
    this.keepOnDismiss = !!opts.keepOnDismiss;
    this.root.hidden = false;
    this.choice.open();
    this.choice.choose(opts.loses ? NO : YES);
  }

  /** Per frame: the gamepads. */
  update(covered = false): void {
    if (!this.isOpen) return;
    const pressed = this.choice.update(covered);
    if (pressed === 'press') this.answer(this.choice.index === YES);
    else if (pressed === 'back') this.dismiss();
  }

  private key(e: KeyboardEvent): void {
    if (!this.isOpen || inputHeld(this.root)) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    if (e.repeat) return;
    if (e.key === 'Enter' || e.key === ' ') this.answer(this.choice.index === YES);
    else if (e.key === 'Escape' || e.key === 'Backspace') this.dismiss();
    else if (e.key === 'Tab') this.choice.choose(this.choice.index === YES ? NO : YES);
    else this.choice.key(e);
  }

  /** Closes without an answer: as No, unless the question says that No does something of its own. */
  private dismiss(): void {
    if (this.keepOnDismiss) this.onNo = undefined;
    this.answer(false);
  }

  private answer(yes: boolean): void {
    const run = yes ? this.onYes : this.onNo;
    this.onYes = this.onNo = undefined;
    this.root.hidden = true;
    (document.activeElement as HTMLElement | null)?.blur?.();
    run?.();
  }

  private makeButton(onClick: () => void): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }
}

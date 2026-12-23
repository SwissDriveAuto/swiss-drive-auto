/**
 * A modal yes / no question over everything (the 3D view and the map). Enter,
 * Space or the pad's A (button 0, bottom) answer yes; Escape, Backspace or
 * the pad's B (button 1, right) answer no; the arrows, Tab and the d-pad move
 * between the two buttons. While it is open it takes every key press (key
 * releases pass, so nothing stays held) and main.ts pauses the other pad
 * input and the map.
 */
import { inputHeld } from './input-hold.ts';
import { BUTTON, choosePad, type PadState } from './gamepad.ts';
import { t } from './locale.ts';

export interface ConfirmOptions {
  yes?: string;
  no?: string;
  /** Only one dialog at a time: a second `ask` replaces the first, which counts as dismissed. */
  onNo?(): void;
  /** No does something of its own: dismissing the question (Escape, the pad's B) then does nothing instead. */
  keepOnDismiss?: boolean;
}

const PAD = { yes: BUTTON.south, no: BUTTON.east, left: BUTTON.left, right: BUTTON.right } as const;

export class ConfirmDialog {
  readonly root: HTMLDivElement;
  private readonly text: HTMLParagraphElement;
  private readonly yesButton: HTMLButtonElement;
  private readonly noButton: HTMLButtonElement;
  private onYes: (() => void) | undefined;
  private onNo: (() => void) | undefined;
  private keepOnDismiss = false;
  /** The pad's buttons as last seen: a press counts on its way down only (the one that opened the dialog is still held). */
  private padDown = new Set<number>();
  /** The browser's gamepads (tests pass their own). */
  private readonly pads: () => readonly (PadState | null)[];
  /** Aborted by `dispose`: removes the window listener. */
  private readonly listening = new AbortController();

  constructor(pads: () => readonly (PadState | null)[] = () => (navigator.getGamepads?.() ?? []) as readonly (PadState | null)[]) {
    this.pads = pads;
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
    this.padDown = this.pressed();
    this.root.hidden = false;
    this.yesButton.focus();
  }

  /** Per frame: the pad's A, B and d-pad. */
  update(covered = false): void {
    if (!this.isOpen) return;
    const now = this.pressed();
    if (covered) {
      this.padDown = now;
      return;
    }
    const went = (b: number) => now.has(b) && !this.padDown.has(b);
    this.padDown = now;
    if (went(PAD.yes)) this.answer(document.activeElement !== this.noButton);
    else if (went(PAD.no)) this.dismiss();
    else if (went(PAD.left)) this.yesButton.focus();
    else if (went(PAD.right)) this.noButton.focus();
  }

  private pressed(): Set<number> {
    const pad = choosePad(this.pads());
    const out = new Set<number>();
    pad?.buttons.forEach((b, i) => b.pressed && out.add(i));
    return out;
  }

  private key(e: KeyboardEvent): void {
    if (!this.isOpen || inputHeld(this.root)) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    if (e.repeat) return;
    if (e.key === 'Enter' || e.key === ' ') this.answer(document.activeElement !== this.noButton);
    else if (e.key === 'Escape' || e.key === 'Backspace') this.dismiss();
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') this.yesButton.focus();
    else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') this.noButton.focus();
    else if (e.key === 'Tab') (document.activeElement === this.yesButton ? this.noButton : this.yesButton).focus();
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

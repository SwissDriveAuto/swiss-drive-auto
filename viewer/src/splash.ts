/**
 * The start screen: the logo and a loading bar over the scene while it loads, so the half-built world (tiles still
 * arriving, the camera not yet placed) is never seen. It fades out once the first view is ready.
 */
import { t } from './locale.ts';

/** The pending hide of a screen's last `done` (a game started again reuses the element and cancels it). */
const pendingHide = new WeakMap<HTMLElement, () => void>();

export class Splash {
  private readonly bar: HTMLElement;
  private readonly text: HTMLElement;
  /** The overall share done, 0…1; it never goes back. */
  private shown = 0;

  private readonly el: HTMLElement;

  constructor(el: HTMLElement) {
    this.el = el;
    this.bar = el.querySelector<HTMLElement>('.splash-fill')!;
    this.text = el.querySelector<HTMLElement>('.splash-status')!;
    // shown again from the start (a game started again after `dispose` reuses the screen)
    pendingHide.get(el)?.();
    el.hidden = false;
    el.classList.remove('splash-out', 'splash-error');
    this.bar.style.width = '0%';
  }

  /**
   * One loading step: `label` for the line under the bar, and the share done within the step (0…1, or undefined while
   * it is unknown) mapped onto the step's span `[from, to]` of the whole bar.
   */
  step(label: string, from: number, to: number, share?: number): void {
    this.text.textContent = label;
    const f = share === undefined ? from : from + (to - from) * Math.min(1, Math.max(0, share));
    this.shown = Math.max(this.shown, f);
    this.bar.style.width = `${(this.shown * 100).toFixed(1)}%`;
  }

  /** Fills the bar and fades the screen out. */
  done(): void {
    this.step(t('game.splash.ready'), 1, 1);
    this.el.classList.add('splash-out');
    const hide = () => {
      pendingHide.delete(this.el);
      this.el.hidden = true;
    };
    this.el.addEventListener('transitionend', hide, { once: true });
    // a hidden tab gets no transition events: hide it in any case
    const timer = setTimeout(hide, 1500);
    pendingHide.set(this.el, () => {
      clearTimeout(timer);
      this.el.removeEventListener('transitionend', hide);
      pendingHide.delete(this.el);
    });
  }

  /** Stays up with the reason the scene could not load. */
  fail(message: string): void {
    this.text.textContent = t('game.loadFailed', { message });
    this.el.classList.add('splash-error');
  }
}

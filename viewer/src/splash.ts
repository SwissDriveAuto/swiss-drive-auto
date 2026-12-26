/**
 * The start screen: the logo and a loading bar over the scene while it loads, so the half-built world (tiles still
 * arriving, the camera not yet placed) is never seen. It fades out once the first view is ready.
 */
import type { JumpScreen } from './jump-wait.ts';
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
    this.show();
  }

  /** Shows the screen from the start, also again: after a jump, or for a game started again after `dispose`. */
  private show(): void {
    pendingHide.get(this.el)?.();
    this.shown = 0;
    this.el.hidden = false;
    this.el.classList.remove('splash-out', 'splash-error');
    this.bar.style.width = '0%';
  }

  /** The same screen while a jump waits for the world, or for what `text` says. */
  jump(place: string, text?: string): JumpScreen {
    this.show();
    const label = text ?? (place ? t('map.teleport.loadingTo', { place }) : t('map.teleport.loading'));
    this.step(label, 0, 1);
    return { progress: (share) => this.step(label, 0, 1, share), done: () => this.done() };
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

  /** Fills the bar and fades the screen out; resolves when it is gone (or shown again). */
  done(): Promise<void> {
    this.step(t('game.splash.ready'), 1, 1);
    this.el.classList.add('splash-out');
    return new Promise((gone) => {
      const stop = () => {
        clearTimeout(timer);
        this.el.removeEventListener('transitionend', faded);
        pendingHide.delete(this.el);
        gone();
      };
      const hide = () => {
        stop();
        this.el.hidden = true;
      };
      // (the bar's own transition ends earlier, and is heard here too)
      const faded = (ev: Event) => ev.target === this.el && hide();
      this.el.addEventListener('transitionend', faded);
      // a hidden tab gets no transition events: hide it in any case
      const timer = setTimeout(hide, 1500);
      pendingHide.set(this.el, stop);
    });
  }

  /** Stays up with the reason the scene could not load. */
  fail(message: string): void {
    this.text.textContent = t('game.loadFailed', { message });
    this.el.classList.add('splash-error');
  }
}

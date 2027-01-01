/**
 * Writes to the page and sizes read from it, for what is shown while the game runs: a text that is written again, also
 * the same one, makes the browser lay out the page once more, and a size that is asked for makes it do so at once, in
 * the middle of the frame (1 to 2 ms each time, also for one number).
 */

/** Writes `text` into `el` when it is not there already. */
export function writeText(el: Pick<Node, 'textContent'>, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}

/** Hides or shows `el` when it is not so already. */
export function hide(el: Pick<HTMLElement, 'hidden'>, hidden: boolean): void {
  if (el.hidden !== hidden) el.hidden = hidden;
}

/** The size at which an element is shown, in CSS pixels: the browser tells it when it changes. */
export class ShownSize {
  private readonly el: Pick<Element, 'clientWidth' | 'clientHeight'>;
  private seen: { width: number; height: number } | undefined;

  constructor(el: Pick<Element, 'clientWidth' | 'clientHeight'>) {
    this.el = el;
    if (typeof ResizeObserver === 'undefined') return;
    new ResizeObserver(() => (this.seen = this.read())).observe(el as Element);
  }

  private read(): { width: number; height: number } {
    return { width: this.el.clientWidth, height: this.el.clientHeight };
  }

  /** 0 × 0 while it is not shown. (Asked for each time until it has a size: it may have been shown in this frame.) */
  get now(): { width: number; height: number } {
    if (!this.seen?.width) this.seen = this.read();
    return this.seen;
  }
}

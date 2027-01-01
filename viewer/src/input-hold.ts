/**
 * A host's hold of the game's input while its own screen is open (`GameHandle.holdInput`, viewer/ENGINE.md): counts the
 * holds; the game pauses its inputs as for a panel of its own while there is one.
 */

/** The game's container has this class while the input is held. */
export const HELD_CLASS = 'input-held';

/** Whether `el` belongs to a game whose input is held: its dialogs and panels then ignore keys and the pad. */
export const inputHeld = (el: Element): boolean => !!el.closest?.(`.${HELD_CLASS}`);

export class InputHold {
  private count = 0;
  /** Released, and no frame has read the pad since. */
  private released = false;
  private readonly changed: (held: boolean) => void;

  /** `changed` is called with true at the first hold, and with false when the last one is released. */
  constructor(changed: (held: boolean) => void) {
    this.changed = changed;
  }

  get held(): boolean {
    return this.count > 0;
  }

  /** Whether more than one holds it: a screen of a host besides a jump. */
  get several(): boolean {
    return this.count > 1;
  }

  /** Holds the input; returns the release of this hold (calling it again does nothing). */
  hold(): () => void {
    let live = true;
    if (++this.count === 1) this.changed(true);
    return () => {
      if (!live) return;
      live = false;
      if (--this.count > 0) return;
      this.released = true;
      this.changed(false);
    };
  }

  /**
   * Once per frame: whether the pad must act on nothing, that is while held and until one frame has read it
   * (`readsPad`) after the release, so what is still down then waits for a new press.
   */
  padSilent(readsPad: boolean): boolean {
    const silent = this.held || this.released;
    if (readsPad) this.released = false;
    return silent;
  }
}

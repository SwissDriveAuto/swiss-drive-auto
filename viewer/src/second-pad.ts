/** Finds out that two gamepads are in use while one person plays: they may not know that two can play. */
import { buttonsDown, type PadState } from './gamepad.ts';

export class SecondPad {
  private readonly used = new Set<number>();
  private before = new Map<number, string>();
  private told = false;

  /**
   * Once for each visit true: a button was pressed, two gamepads have been used, and it is `free()` (there is a use in
   * saying so now; else at the next press). One gamepad that the browser shows twice presses the same buttons on both: that is one.
   */
  update(pads: readonly (PadState | null)[], free: () => boolean): boolean {
    if (this.told) return false;
    const down = new Map<number, string>();
    pads.forEach((p, i) => p?.connected && down.set(i, buttonsDown(p).join(' ')));
    let press = false;
    for (const [i, now] of down) {
      // (the first sight counts: browsers show a gamepad only when a button is pressed)
      if (!now || now === this.before.get(i) || [...down].some(([other, same]) => other !== i && same === now)) continue;
      this.used.add(i);
      press = true;
    }
    this.before = down;
    return (this.told = press && this.used.size > 1 && free());
  }
}

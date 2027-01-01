/**
 * The automatic resolution (a setting): it draws fewer pixels while the game runs slowly, and more again when there is
 * time. Pure: `frame` takes the time of each frame and says when another share of the chosen render resolution should
 * be drawn. Tested in auto-resolution.test.ts.
 *
 * - **Down** a step after a second under 45 frames per second, two after one under 25.
 * - **Up** a step after some seconds at 55 or more. When that turns out too much, it goes back down and waits twice as
 *   long before it tries again, so the picture does not swing between two steps.
 * - **Not for nothing:** where fewer pixels do not make the frames shorter (the processor is what is slow, or the
 *   browser saves energy and draws 30 frames per second), it goes back to where it began and waits.
 */

/** The shares of the chosen resolution, from all of it to half (a quarter of the pixels). */
export const AUTO_SHARES: readonly number[] = [1, 0.85, 0.7, 0.6, 0.5];

/** Frames count as slow or very slow from this mean, and as quick up to that, ms. */
const SLOW = 1000 / 45;
const VERY_SLOW = 1000 / 25;
const QUICK = 1000 / 55;
/** Frames are judged a second at a time, ms; after a change, the first ones do not count (new picture buffers). */
const WINDOW = 1000;
const SETTLE = 400;
/** How long all is quick before it tries more, and the longest that it waits, ms. */
const PATIENCE = 4000;
const LONGEST = 120_000;
/** A step up is a good one after this time, ms. */
const PROOF = 8000;
/** Fewer pixels helped when the frames became this much shorter. */
const HELPS = 0.96;
/** A longer frame is a pause of the browser, not a slow frame, ms. */
const BREAK = 400;

export class AutoResolution {
  private step = 0;
  private sum = 0;
  private count = 0;
  private settle = 0;
  /** How long it has been quick, and how long it must be. */
  private quick = 0;
  private patience = PATIENCE;
  /** The time since the last step up, while it is not proven. */
  private trial = Infinity;
  /** The step and the mean frame time before it went down, and how often that did not help. */
  private before: { step: number; ms: number } | undefined;
  private rest = 0;

  /** The share of the chosen resolution to draw with now. */
  get share(): number {
    return AUTO_SHARES[this.step]!;
  }

  /** Back to the whole resolution, with nothing learnt. */
  reset(): void {
    Object.assign(this, new AutoResolution());
  }

  /** Takes the time of a frame, ms; whether the share changed. */
  frame(ms: number): boolean {
    if (!(ms > 0) || ms > BREAK) return false;
    this.trial += ms;
    if (this.settle > 0) {
      this.settle -= ms;
      return false;
    }
    this.sum += ms;
    this.count++;
    if (this.sum < WINDOW) return false;
    const mean = this.sum / this.count;
    const passed = this.sum;
    this.sum = this.count = 0;
    return this.judge(mean, passed);
  }

  private judge(mean: number, passed: number): boolean {
    if (this.rest > 0) {
      this.rest -= passed;
      return false;
    }
    const { before } = this;
    if (before) {
      this.before = undefined;
      if (mean > SLOW && mean > before.ms * HELPS) {
        // fewer pixels are no help here
        this.rest = LONGEST;
        return this.go(before.step);
      }
    }
    if (mean > SLOW) {
      this.quick = 0;
      if (this.step === AUTO_SHARES.length - 1) return false;
      // (the step up was too much: longer until the next one)
      if (this.trial < PROOF) this.patience = Math.min(LONGEST, this.patience * 2);
      this.trial = Infinity;
      this.before = { step: this.step, ms: mean };
      return this.go(this.step + (mean > VERY_SLOW ? 2 : 1));
    }
    if (this.trial >= PROOF && this.trial < Infinity) {
      this.trial = Infinity;
      this.patience = PATIENCE;
    }
    this.quick = mean <= QUICK ? this.quick + passed : 0;
    if (!this.step || this.quick < this.patience) return false;
    this.trial = 0;
    return this.go(this.step - 1);
  }

  private go(step: number): boolean {
    const to = Math.min(AUTO_SHARES.length - 1, Math.max(0, step));
    if (to === this.step) return false;
    this.step = to;
    this.quick = 0;
    this.settle = SETTLE;
    return true;
  }
}

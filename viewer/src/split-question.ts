/** "Teleport too?": the question to one person on the split screen when the other one has teleported. The countdown only: no page here, tested under `node:test`. */

/** The person has this long to answer, s, and then sees the 0 this long. */
const SECONDS = 5;
const ZERO = 0.4;

export class SplitQuestion {
  /** Seconds that are left; undefined: nothing is asked. */
  private left: number | undefined;

  /** Asks, from the beginning when the question is still open. */
  ask(): void {
    this.left = SECONDS;
  }

  drop(): void {
    this.left = undefined;
  }

  get open(): boolean {
    return this.left !== undefined;
  }

  /** 5 to 0. */
  get count(): number {
    return Math.max(0, Math.ceil(this.left ?? 0));
  }

  /** Whether an answer still counts: at 0 it is a no. */
  get answerable(): boolean {
    return (this.left ?? 0) > 0;
  }

  /** `dt` seconds in which the person could see the question. */
  update(dt: number): void {
    if (this.left === undefined) return;
    this.left -= dt;
    if (this.left <= -ZERO) this.left = undefined;
  }
}

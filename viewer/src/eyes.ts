/** What stands on the ground is there around everybody at the screen: the nearest of their cameras counts. No rendering here. */

/** The place of a camera in plan. */
export interface Eye {
  readonly x: number;
  readonly z: number;
}

/** Distance in plan from (x, z) to the nearest of `eyes`, m (Infinity without any). */
export function nearestEye(eyes: readonly Eye[], x: number, z: number): number {
  let d = Infinity;
  for (let i = 0; i < eyes.length; i++) d = Math.min(d, Math.hypot(x - eyes[i]!.x, z - eyes[i]!.z));
  return d;
}

/** Where the eyes were when something was last placed around them, so that it is placed again only after one of them has moved. */
export class LastEyes {
  private readonly at: { x: number; z: number }[] = [];

  /** Whether one of them is now farther than `far` m from its place, or one came or went. */
  moved(eyes: readonly Eye[], far: number): boolean {
    if (eyes.length !== this.at.length) return true;
    for (let i = 0; i < eyes.length; i++) if (!(Math.hypot(eyes[i]!.x - this.at[i]!.x, eyes[i]!.z - this.at[i]!.z) <= far)) return true;
    return false;
  }

  /** They are looked at now. */
  take(eyes: readonly Eye[]): void {
    this.at.length = Math.min(this.at.length, eyes.length);
    for (let i = 0; i < eyes.length; i++) {
      const at = (this.at[i] ??= { x: 0, z: 0 });
      at.x = eyes[i]!.x;
      at.z = eyes[i]!.z;
    }
  }

  /** Where they were then; a list of its own, for work that goes on in later frames. */
  get places(): Eye[] {
    return this.at.map(({ x, z }) => ({ x, z }));
  }

  /** The next `moved` is true. */
  forget(): void {
    this.at.length = 0;
  }
}

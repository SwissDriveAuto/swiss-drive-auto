/**
 * When a vehicle on the ground takes off outside a race: one rule for the car and the motorbike (pure, no rendering).
 *
 * The body rises and sinks with the ground, softened by the springs (`TAKE_OFF.springs`). Let go now, it would fly on
 * with that vertical speed and fall with gravity. It leaves the ground where the ground falls away below that flight by
 * more than `TAKE_OFF.clearance`: so a bump lifts it uphill, on the flat and downhill alike, and the small unevenness of
 * a real road does not. All limits are lengths and times, never one step of the physics.
 *
 * In a race the vehicles keep the rule that all race times were driven with (`DriveVehicle.raceRules`).
 */
export const TAKE_OFF = {
  /** The body's vertical speed follows the ground's within this time, s: a short bump at a very high speed throws it less. */
  springs: 0.05,
  /** The flight must come at least this high over the ground, m; a smaller one is no jump: the springs take it. */
  clearance: 0.2,
  /** How far ahead the flight is looked at, and how often, s. */
  ahead: 0.5,
  every: 0.05,
  /** The ground this far below the flight at once is an edge (a kerb, the end of a deck): the vehicle falls off it, m. */
  edge: 0.05,
} as const;

export class TakeOff {
  /** The body's vertical speed, m/s; undefined: as the ground's at the next step (after a placement or a landing). */
  private lift: number | undefined;

  /** The vehicle stands or lands: its body moves with the ground again. */
  reset(): void {
    this.lift = undefined;
  }

  /** The vehicle followed the ground for `dt` s with the vertical speed `vy`. */
  follow(vy: number, dt: number): void {
    this.lift = this.lift === undefined ? vy : this.lift + (vy - this.lift) * (1 - Math.exp(-dt / TAKE_OFF.springs));
  }

  /**
   * The vertical speed to take off with, or undefined to stay on the ground. `y`: the height now, `ground`: that of the
   * ground after this step of `dt` s, `gravity`: that of the flight, `groundIn`: the ground under the vehicle `t` s after
   * this step when it flies on, for a vehicle at height `y`.
   */
  leaves(y: number, ground: number, dt: number, gravity: number, groundIn: (t: number, y: number) => number | undefined): number | undefined {
    const vy = this.lift;
    if (vy === undefined) return undefined;
    const at = (t: number) => y + vy * t - (gravity * t * t) / 2;
    const gap = at(dt) - ground;
    if (gap <= 0) return undefined;
    if (gap >= TAKE_OFF.edge) return vy;
    for (let t = TAKE_OFF.every; t < TAKE_OFF.ahead + 1e-9; t += TAKE_OFF.every) {
      const height = at(dt + t);
      const below = groundIn(t, height);
      if (below === undefined || height <= below) return undefined;
      if (height - below >= TAKE_OFF.clearance) return vy;
    }
    return undefined;
  }
}

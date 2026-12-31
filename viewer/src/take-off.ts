/**
 * When a vehicle on the ground takes off outside a race: one rule for the car and the motorbike (pure, no rendering).
 *
 * The body climbs and sinks as the ground does, softened by the springs (`TAKE_OFF.springs`). Let go now, it would fly
 * on with that climb and fall with gravity. It leaves the ground where the ground falls away below that flight by
 * more than `TAKE_OFF.clearance`: so a bump lifts it uphill, on the flat and downhill alike, and the small unevenness of
 * a real road does not. All limits are lengths and times, never one step of the physics.
 *
 * In a race the vehicles keep the rule that all race times were driven with (`DriveVehicle.raceRules`).
 */
export const TAKE_OFF = {
  /** The body takes on the climb of the ground within this time, s: a short bump at a very high speed throws it less. */
  springs: 0.07,
  /** The flight must come at least this high over the ground, m; a smaller one is no jump: the springs take it. */
  clearance: 0.2,
  /** How far ahead the flight is looked at, and how often, s. */
  ahead: 0.5,
  every: 0.02,
  /** The ground this far below the flight at once is an edge (a kerb, the end of a deck): the vehicle falls off it, m. */
  edge: 0.03,
} as const;

export class TakeOff {
  /** How steeply the body climbs, rise over run; undefined: as the ground at the next step (after a placement or a landing). */
  private climb: number | undefined;

  /** The vehicle stands or lands: its body moves with the ground again. */
  reset(): void {
    this.climb = undefined;
  }

  /** The ground is gone from under the vehicle: it leaves it now, also right after a landing. */
  release(): void {
    this.climb ??= 0;
  }

  /** The vehicle followed the ground for `dt` s at `speed` over the ground and `vy` up, m/s. */
  follow(vy: number, speed: number, dt: number): void {
    const now = vy / Math.max(1, speed);
    this.climb = this.climb === undefined ? now : this.climb + (now - this.climb) * (1 - Math.exp(-dt / TAKE_OFF.springs));
  }

  /**
   * The vertical speed to take off with, or undefined to stay on the ground. `y`: the height now, `speed`:
   * over the ground, `ground`: its height after this step of `dt` s, `gravity`: that of the flight, `groundIn`: the ground under the vehicle `t` s after
   * this step when it flies on, for a vehicle at height `y`.
   */
  leaves(y: number, speed: number, ground: number, dt: number, gravity: number, groundIn: (t: number, y: number) => number | undefined): number | undefined {
    if (this.climb === undefined) return undefined;
    const vy = this.climb * Math.max(1, speed);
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

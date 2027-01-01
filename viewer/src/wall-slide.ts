/**
 * How a vehicle comes along a wall, a rail or a trunk that it hit, in a race (pure, no rendering): vehicle.ts `collideBody`
 * asks it. Without it the tyres press the nose into the wall at every step and take all the speed, and a vehicle that stands
 * cannot turn away.
 *
 * - The hit takes the speed into the wall and a part of the rest, the more the steeper it is, but the vehicle still slides
 *   at walking pace.
 * - The nose turns along the wall. Slow and nearly square to the wall, it turns to the side that the driver steers to.
 * - The hit is no brake that wins time: the speed it took is paid back. Until then the engine drives no faster than the
 *   slide, for as long as a good driver would have lost by braking before the wall.
 */

export const SLIDE = {
  /** In a free drive too; off: only in races. */
  freeDriving: false,
  /** Friction never makes a slide slower than this, and the engine drives no faster while a hit is paid back, m/s. */
  speed: 5,
  /** The part of the speed along the wall that a hit takes, × the sine of its angle. */
  friction: 2,
  /** How fast the nose turns along the wall, rad/s. */
  turn: 2.5,
  /** It goes on turning for so long after the last touch, s: a long body swings its nose off the wall with the first turn. */
  turns: 0.15,
  /** From this angle to the wall (the sine of it) the driver chooses the side by steering. */
  square: 0.7,
  /** How much of the lost speed is paid back in a second, m/s: twice what good brakes take, as a hit at full speed wins half the time that braking takes. */
  payBack: 7,
  /** So much is given to everybody, m/s: a light touch costs only what it took. */
  free: 2,
  /** And how hard the vehicle brakes meanwhile down to the slide, as with the pedal (1: all of it). */
  brake: 1,
  /** A rider slides along, and is not thrown, when the hit is less steep than this (the sine of 45°). */
  thrownFrom: 0.7,
} as const;

/** What turns and moves: the vehicle, as far as its slide needs it. */
interface Body {
  yaw: number;
  vx: number;
  vz: number;
  /** The angle of the front wheels, rad: to the right positive. */
  readonly steer: number;
}

/** The slide of one vehicle. */
export class WallSlide {
  /** The speed that hits took and that is not paid back, m/s. */
  private owed = 0;
  /** The way out of what it touched last, and for how long it still turns along that, s. */
  private nx = 0;
  private nz = 0;
  private turns = 0;
  /** The side to which it turns, +1 left: in a corner it keeps to one, or its two walls would turn it to and fro. */
  private side = 0;
  /** The driver chose that side, and it stays: who corrects the steering all the time would hold the nose in a narrow gap. */
  private chosen = false;

  reset(): void {
    this.owed = this.turns = this.side = 0;
    this.chosen = false;
  }

  /**
   * Before a step of `dt` s with the speed `vf` ahead: turns the nose along the wall, and returns what the engine gets of `throttle`.
   * `on`: it slides at all; who ends a race at a wall drives on freely at once.
   */
  step(v: Body, throttle: number, vf: number, dt: number, on: boolean): number {
    if (!on) {
      this.reset();
      return throttle;
    }
    if (this.turns > 0) {
      this.turns -= dt;
      // (who goes back has the wall behind: the tail turns along it)
      this.turnAlong(v, vf < -0.5 || (throttle < 0 && vf < 0.5) ? -1 : 1, dt);
    } else {
      this.side = 0;
      this.chosen = false;
    }
    if (!this.owed) return throttle;
    this.owed = Math.max(0, this.owed - SLIDE.payBack * dt);
    return this.owed > SLIDE.free && vf > SLIDE.speed ? Math.min(throttle, -SLIDE.brake) : throttle;
  }

  /**
   * The vehicle moves into something whose way out is (nx, nz), at the speed `vn` < 0 along it: what it keeps.
   * `bounce`: the part of `vn` that it springs back with.
   */
  hit(v: Body, nx: number, nz: number, vn: number, bounce: number): void {
    const before = Math.hypot(v.vx, v.vz);
    const [tx, tz] = [v.vx - vn * nx, v.vz - vn * nz];
    const along = Math.hypot(tx, tz);
    const keep = along * Math.max(0, 1 - (SLIDE.friction * -vn) / Math.max(before, 1e-6));
    const k = along < 1e-6 ? 0 : Math.max(keep, Math.min(along, SLIDE.speed)) / along;
    v.vx = tx * k - bounce * vn * nx;
    v.vz = tz * k - bounce * vn * nz;
    this.owed += Math.max(0, before - Math.hypot(v.vx, v.vz));
    this.nx = nx;
    this.nz = nz;
    this.turns = SLIDE.turns;
  }

  /** `way`: 1 ahead, −1 back. */
  private turnAlong(v: Body, way: 1 | -1, dt: number): void {
    const { nx, nz } = this;
    const [fx, fz] = [-Math.sin(v.yaw) * way, -Math.cos(v.yaw) * way];
    const into = -(fx * nx + fz * nz);
    // (away from the wall, or already along it)
    if (into <= 0) return;
    const slow = Math.hypot(v.vx, v.vz) < SLIDE.speed;
    if (slow && !this.chosen && into > SLIDE.square && Math.abs(v.steer) > 0.05) {
      this.side = -Math.sign(v.steer) * way;
      this.chosen = true;
    } else if (!slow || !this.side) {
      // the shorter way along the wall (straight ahead there is none: the driver says)
      const shorter = fz * nx - fx * nz;
      this.side = Math.abs(shorter) < 1e-3 ? 0 : Math.sign(shorter);
    }
    // (up to the wall's own direction, when that is the shorter way)
    v.yaw += this.side * Math.min(into < SLIDE.square ? Math.asin(into) : Infinity, SLIDE.turn * dt);
  }
}

/**
 * When a race on the split screen shows who has won: everybody is at the finish or has given up, and nobody who finished
 * is in a jump, or just before one on a ramp that stands behind the line. No page here, tested under `node:test`.
 */
import { isPad, rampLocal, type Ramp } from './ramp.ts';

/** So long all wheels must be on the ground again, s: a bump or a bounce is no landing. */
const STEADY = 0.3;
/** A ramp counts when its foot is at most this far ahead, m. */
const NEAR = 60;
/** So long after their finish somebody can drive towards a ramp, s. */
const RAMP_TIME = 6;
/** Slower than this nobody jumps any more, m/s. */
const STOPPED = 3;
/** Cosine of the angle to the way to the ramp from which on somebody turns away or drives past (45°). */
const TOWARDS = Math.SQRT1_2;
/** The vehicle has left the ramp when its middle is this far behind the top edge, m. */
const PAST = 3;
/** So long after the last finish the result comes in any case, s. */
export const LONGEST_WAIT = 20;

/** One person after a frame. */
export interface Lander {
  /** At the finish. */
  finished: boolean;
  /** Has given up: nobody waits for them. */
  out: boolean;
  /** Sits in the vehicle (not: flies without it). */
  drives: boolean;
  grounded: boolean;
  x: number;
  z: number;
  vx: number;
  vz: number;
}

/** Whether a vehicle at (x, z) is on its way up `ramp`, or towards its foot. */
export function drivesTo(ramp: Ramp, { x, z, vx, vz }: Pick<Lander, 'x' | 'z' | 'vx' | 'vz'>): boolean {
  const speed = Math.hypot(vx, vz);
  if (isPad(ramp) || speed < STOPPED) return false;
  const [hx, hz] = [-Math.sin(ramp.yaw), -Math.cos(ramp.yaw)];
  if ((vx * hx + vz * hz) / speed < TOWARDS) return false;
  const { u, v } = rampLocal(ramp, x, z);
  const half = ramp.width / 2;
  if (u >= 0) return u <= ramp.length + PAST && Math.abs(v) <= half;
  // to the nearest point of its foot
  const side = Math.max(-half, Math.min(half, v));
  const [dx, dz] = [ramp.x + Math.cos(ramp.yaw) * side - x, ramp.z - Math.sin(ramp.yaw) * side - z];
  const away = Math.hypot(dx, dz);
  return away <= NEAR && vx * dx + vz * dz >= speed * away * TOWARDS;
}

export class Landings {
  /** The result can come; it stays so, whoever jumps again. */
  done = false;
  /** Whom the game waits for: they still race, or are in a jump at the finish. */
  waitsFor: readonly number[] = [];
  private readonly ramps: readonly Ramp[];
  private readonly people: { onGround: number; sinceFinish: number }[] = [];
  private sinceLast = 0;

  constructor(ramps: readonly Ramp[]) {
    this.ramps = ramps;
  }

  /** The vehicles have moved for `dt` s. */
  look(dt: number, people: readonly Lander[]): void {
    if (this.done) return;
    this.waitsFor = people.flatMap((p, i) => {
      const own = (this.people[i] ??= { onGround: STEADY, sinceFinish: 0 });
      own.onGround = p.grounded ? own.onGround + dt : 0;
      if (p.out) return [];
      if (!p.finished) return [i];
      own.sinceFinish += dt;
      if (!p.drives) return [];
      const jumps = own.onGround < STEADY || (own.sinceFinish <= RAMP_TIME && this.ramps.some((r) => drivesTo(r, p)));
      return jumps ? [i] : [];
    });
    this.done = !this.waitsFor.length;
    if (people.every((p) => p.finished || p.out)) this.wait(dt);
  }

  /** `dt` s after the last finish: the longest wait goes on also while the map loads and everybody stands still. */
  wait(dt: number): void {
    this.sinceLast += dt;
    if (this.sinceLast >= LONGEST_WAIT) this.done = true;
  }
}

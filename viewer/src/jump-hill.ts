/**
 * The little hill that a player puts in front of the vehicle, to jump from any side (pure, no rendering): its numbers, its
 * shape and what it does with a vehicle. Where it goes and when it goes away is in jump-hills.ts, how it looks in jump-hill-mesh.ts.
 *
 * A round dome on the ground, whatever that does under it. A vehicle that comes up it forwards gets speed (`boost`, along its
 * own heading; much from a crawl, nothing at speed), and near the top it is thrown up. How high does not come from the dome
 * and the physics, where each metre per second and each wheelbase would jump differently, but from the numbers below: so the jump is
 * the same from every side, and bounded at every speed. Backwards or sideways the dome is only a bump.
 *
 * Nothing of it exists in a race (`JumpHills` takes them all away at its start).
 */
import type { DriveVehicle } from './vehicle.ts';

/** ALL numbers of the hill. Lengths in m, speeds in km/h, times in s. After a change: `node --test viewer/src/jump-hill.test.ts` prints the table of the jumps. */
export const JUMP_HILL = {
  /** Half of its width: 3 is a hill of 6 × 6 m. Under 2.5 a car hardly fits on it. */
  radius: 3,
  /** How high the middle is. With the radius it gives the steepest place: 0.5 m on 3 m are 15°. */
  height: 0.5,

  /** The speed that a vehicle gets which arrives almost at a standstill. */
  boost: 32,
  /** From this speed on there is no boost; from the standstill to here it gets steadily smaller. Keep it well over `boost`, or a slow vehicle would leave faster than a quick one. */
  boostUntil: 90,

  /** How high a jump goes, over the ground where it began. */
  jumpHeight: 1.4,
  /** No jump is longer than about this: a faster vehicle is thrown up less. */
  longest: 38,

  /** The jump begins this far before the middle: the front wheels of a car are then on the top, and its underbody never touches the hill. */
  liftOff: 1.3,
  /** Who drives over the hill beside its middle by up to this much has the whole boost and jump; from here to the edge both get smaller. */
  fullWidth: 1.2,

  /** How far in front of the vehicle the hill appears: at a standstill, `nearest`; at speed as far as one drives in `ahead` seconds, at most `farthest`. */
  nearest: 20,
  ahead: 1.6,
  farthest: 50,

  /** The key takes a hill away that is at most this far, and at most this many degrees beside the middle of the view. */
  removeWithin: 80,
  removeAngle: 35,
  /** The hill of the other player only when one looks straight at it: side by side, each can still put their own. */
  removeAngleOther: 4,
} as const;

/** A hill in the world: its middle, and the height of the ground there. */
export interface JumpHill {
  readonly x: number;
  readonly z: number;
  /** (It follows the ground, which gets finer as the map loads.) */
  y: number;
}

/** Another ground so far over or under that of the hill has no hill (the road on a bridge, the one below it), m. */
const LEVEL = 2.5;
/** The boost begins when the middle of the vehicle is this far from the edge: its front wheels are on the hill, m. */
const NOSE = 0.6;
/** Further out than this the vehicle has left the hill, m. */
const LEFT = 1.5;

/** How high the hill is over the ground, `r` m from its middle: it begins and ends level, so no wheel meets an edge. */
export function domeRise(r: number): number {
  const { radius, height } = JUMP_HILL;
  return r >= radius ? 0 : (height / 2) * (1 + Math.cos((Math.PI * r) / radius));
}

/** How much `hill` lifts the ground `ground` at (x, z), m. */
export const hillRise = (hill: JumpHill, x: number, z: number, ground: number): number => (Math.abs(ground - hill.y) > LEVEL ? 0 : domeRise(Math.hypot(x - hill.x, z - hill.z)));

/** What the hill makes of an arriving speed, m/s; `share`: 0…1, less beside its middle. */
export function boostedSpeed(speed: number, share = 1): number {
  const { boost, boostUntil } = JUMP_HILL;
  return speed + Math.max(0, 1 - (speed * 3.6) / boostUntil) * (boost / 3.6) * share;
}

/** How fast a vehicle goes up from the hill, m/s, over ground that falls with `gravity`. */
export function jumpSpeed(speed: number, gravity: number, share = 1): number {
  const { jumpHeight, longest } = JUMP_HILL;
  return Math.min(Math.sqrt(2 * gravity * jumpHeight), (gravity * longest) / (2 * Math.max(1, speed))) * share;
}

/** One vehicle on the hills, step by step. */
export class HillRide {
  /** The hill that it is on. */
  private on: JumpHill | undefined;
  /** It has jumped from it: the hill is no ground for it any more, until it is off. */
  private jumped = false;
  /** The speed that the boost goes up to, m/s. */
  private target = 0;
  /** How much of the boost and the jump it gets: all of it over the middle. */
  private share = 0;

  /** Whether `hill` is ground for this vehicle. */
  carries(hill: JumpHill): boolean {
    return !(this.jumped && this.on === hill);
  }

  /** The hills are other ones, or the vehicle was put somewhere. */
  reset(): void {
    this.on = undefined;
    this.jumped = false;
  }

  /** After a step of the vehicle; `slope`: how much the ground without hills rises per metre along (dx, dz). `boosted`: it got speed. */
  step(v: DriveVehicle, hills: readonly JumpHill[], slope: (x: number, z: number, dx: number, dz: number) => number, boosted?: () => void): void {
    const { radius, liftOff, fullWidth } = JUMP_HILL;
    const p = v.position;
    const far = (h: JumpHill) => Math.hypot(p.x - h.x, p.z - h.z);
    if (this.on && (!hills.includes(this.on) || far(this.on) > radius + LEFT)) this.reset();
    if (this.on && this.jumped) return;
    const hill = this.on ?? hills.find((h) => far(h) < radius + NOSE && Math.abs(p.y - h.y) < LEVEL);
    if (!hill) return;
    // (above it in a jump: nothing before it stands)
    if (!this.on && !v.grounded) return;
    const speed = v.speed;
    const over = Math.hypot(v.vx, v.vz);
    if (over < 0.05) return;
    const [dx, dz] = [v.vx / over, v.vz / over];
    const up = (gravity: number, at: number, share: number) => jumpSpeed(at, gravity, share) + slope(p.x, p.z, dx, dz) * at;
    // backwards or sideways it is a bump: no boost, and never higher than a jump
    if (speed < over * 0.8) {
      this.on = hill;
      if (v.grounded) return;
      this.jumped = true;
      v.jump((gravity) => Math.min(v.vy, up(gravity, over, 1)));
      return;
    }
    const before = (hill.x - p.x) * dx + (hill.z - p.z) * dz;
    if (!this.on) {
      this.on = hill;
      const beside = Math.abs((hill.x - p.x) * dz - (hill.z - p.z) * dx);
      this.share = Math.max(0, Math.min(1, (radius - beside) / (radius - fullWidth)));
      // (never over its own top speed: it would crash at the landing)
      this.target = before > 0 ? Math.min(boostedSpeed(speed, this.share), Math.max(speed, v.topSpeed)) : speed;
      if (this.target > speed + 0.5) {
        v.startBoost(this.target, (2 * Math.max(0.5, before - liftOff)) / (speed + this.target));
        boosted?.();
      }
    }
    // near the top, or where the dome alone threw it up before
    if (before > liftOff && v.grounded) return;
    this.jumped = true;
    if (before < -liftOff) return;
    // the whole boost, however far it was: the jump of who crawls is always the same
    const k = v.boost ? Math.max(1, this.target / speed) : 1;
    v.vx *= k;
    v.vz *= k;
    v.boost = undefined;
    v.jump((gravity) => up(gravity, over * k, this.share));
  }
}

/**
 * The little hill that a player puts in front of the vehicle, to jump from any side (pure, no rendering): its numbers, its
 * shape and what it does with a vehicle. Where it goes and when it goes away is in jump-hills.ts, how it looks in jump-hill-mesh.ts.
 *
 * A round dome on the ground, whatever that does under it. A vehicle that comes up it forwards gets speed (`boost`, along its
 * own heading; most from a crawl, less at speed), and near the top it is thrown up. How high does not come from the dome
 * and the physics, where each metre per second and each wheelbase would jump differently, but from the numbers below: so the jump is
 * the same from every side, and who comes faster flies farther. Backwards or sideways the dome is only a bump.
 *
 * Nothing of it exists in a race (`JumpHills` takes them all away at its start).
 */
import type { DriveVehicle } from './vehicle.ts';

/** The numbers that all hills share; those that a player chooses are in `HILL_STRENGTHS`. Lengths in m, speeds in km/h, times in s. After a change: `node --test viewer/src/jump-hill.test.ts` prints the table of the jumps. */
export const JUMP_HILL = {
  /** Half of its width: 3.2 is a hill of 6.4 × 6.4 m. Under 2.5 a car hardly fits on it. */
  radius: 3.2,
  /** How high the middle is. With the radius it gives the steepest place (`steepest`): 1 m on 3.2 m are 26°. */
  height: 1,

  /** From a standstill to this speed the boost goes steadily from `boost` to `boostAtSpeed` of the strength. */
  boostUntil: 80,
  /** The boost goes over the top speed of the vehicle by at most this much, ×. A vehicle that lands faster than `AIR.landing` (vehicle.ts) crashes: keep it under that. */
  overTop: 1.15,

  /** Up to `fast` a vehicle leaves with the `angle` of the strength, from there on less and less steeply, down to `angleFast` at `fastest`. */
  fast: 120,
  fastest: 200,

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

/** How strong a hill is. */
export interface HillStrength {
  /** The speed that a vehicle gets which arrives almost at a standstill, km/h. */
  readonly boost: number;
  /** What it gets from the speed `boostUntil` on. (`boost` − `boostAtSpeed` stays under `boostUntil`, or a slow vehicle would leave faster than a quick one.) */
  readonly boostAtSpeed: number;
  /** How steeply a vehicle leaves the hill, degrees, over the ground around it, when it arrives with up to `fast`. */
  readonly angle: number;
  /** The same at `fastest`. Over that it goes up no quicker, but still farther: who comes faster always flies farther. (Too small a number takes that away.) */
  readonly angleFast: number;
  /** No jump is lower than this, m, over the place on the hill where it began (over the ground it is about 0.6 m more): who comes slowly leaves more steeply than `angle`. */
  readonly jumpHeight: number;
}

/** The strengths that a player can choose, the weakest first (option `hillStrength`: the index; their names are its choices). */
export const HILL_STRENGTHS: readonly HillStrength[] = [
  { boost: 50, boostAtSpeed: 30, angle: 20, angleFast: 15, jumpHeight: 3.4 },
  { boost: 62, boostAtSpeed: 35, angle: 23, angleFast: 18, jumpHeight: 5 },
  { boost: 75, boostAtSpeed: 40, angle: 27, angleFast: 22, jumpHeight: 8 },
  { boost: 90, boostAtSpeed: 50, angle: 32, angleFast: 28, jumpHeight: 14 },
  { boost: 110, boostAtSpeed: 60, angle: 38, angleFast: 33, jumpHeight: 30 },
];

/** The steepest place of the hill, degrees. */
export const steepest = (): number => (Math.atan((Math.PI * JUMP_HILL.height) / (2 * JUMP_HILL.radius)) * 180) / Math.PI;

/** How the roof under a hill rises along x and z, rise over run. */
export interface RoofSlope {
  readonly alongX: number;
  readonly alongZ: number;
}

/** Where a hill stands: its middle, and the height of the ground there. */
export interface HillPlace {
  readonly x: number;
  readonly z: number;
  /** (It follows the ground, which gets finer as the map loads.) */
  y: number;
  /** On a roof (roofs.ts): it is ground only for who drives up there; one without it only for who drives on the ground. */
  readonly roof?: RoofSlope;
}

/** A hill in the world. */
export interface JumpHill extends HillPlace {
  strength: HillStrength;
}

/** Another ground so far over or under that of the hill has no hill (the road on a bridge, the one below it), m. */
const LEVEL = 2.5;
/** The same for a hill on a roof, over or under the slope of that: another roof can be close below. */
const ROOF_LEVEL = 0.6;
/** The boost begins when the middle of the vehicle is this far from the edge: its front wheels come onto the hill, m. */
const NOSE = 1.3;
/** Who leaves faster than this leaves much less steeply than the hill is: tilted as the hill, the rear wheels would go through its top, m/s. */
const SNUG_UNTIL = 160 / 3.6;
/** Further out than this the vehicle has left the hill, m. */
const LEFT = 1.9;

/** How high the hill is over the ground, `r` m from its middle: it begins and ends level, so no wheel meets an edge. */
export function domeRise(r: number): number {
  const { radius, height } = JUMP_HILL;
  return r >= radius ? 0 : (height / 2) * (1 + Math.cos((Math.PI * r) / radius));
}

/** How steeply the hill rises at (`x`, `z`) from its middle, along x and along z, rise over run. */
export function domeSlope(x: number, z: number): [number, number] {
  const { radius, height } = JUMP_HILL;
  const r = Math.hypot(x, z);
  if (r >= radius || r < 1e-6) return [0, 0];
  const k = (-(height / 2) * (Math.PI / radius) * Math.sin((Math.PI * r) / radius)) / r;
  return [k * x, k * z];
}

/** The height of the roof of `hill` at (x, z), as if its slope went on; without a roof that of its middle. */
export const heightAround = ({ x: hx, y, z: hz, roof }: HillPlace, x: number, z: number): number => (roof ? y + roof.alongX * (x - hx) + roof.alongZ * (z - hz) : y);

/** Whether something at height `y` over (x, z) is on the ground or the roof of `hill`. */
const onLevel = (hill: HillPlace, x: number, z: number, y: number): boolean => Math.abs(y - heightAround(hill, x, z)) <= (hill.roof ? ROOF_LEVEL : LEVEL);

/** How much `hill` lifts the ground `ground` at (x, z), m. */
export const hillRise = (hill: HillPlace, x: number, z: number, ground: number): number => (onLevel(hill, x, z, ground) ? domeRise(Math.hypot(x - hill.x, z - hill.z)) : 0);

/** What the hill makes of an arriving speed, m/s; `share`: 0…1, less beside its middle. */
export function boostedSpeed(speed: number, { boost, boostAtSpeed }: HillStrength, share = 1): number {
  const { boostUntil } = JUMP_HILL;
  return speed + ((boostAtSpeed + Math.max(0, 1 - (speed * 3.6) / boostUntil) * (boost - boostAtSpeed)) / 3.6) * share;
}

/** How fast a vehicle goes up that leaves the hill with `speed` (the boost is in it), m/s; it falls with `gravity`. */
export function jumpSpeed(speed: number, gravity: number, { angle, angleFast, boostAtSpeed, jumpHeight }: HillStrength, share = 1): number {
  const { fast, fastest } = JUMP_HILL;
  const most = (fastest + boostAtSpeed) / 3.6;
  const quick = Math.max(0, Math.min(1, 1 - ((most - speed) * 3.6) / (fastest - fast)));
  const steep = ((angle + quick * (angleFast - angle)) * Math.PI) / 180;
  return Math.max(Math.sqrt(2 * gravity * jumpHeight), Math.min(speed, most) * Math.tan(steep)) * share;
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
  /** The strength when it came: another one counts from the next ride on. */
  private strength: HillStrength | undefined;
  /** The boost that this hill gave: it ends with the hill. */
  private boost: DriveVehicle['boost'];

  /** It is on a hill that has not thrown it up yet: `step` must know when that hill goes. */
  get waits(): boolean {
    return !!this.on && !this.jumped;
  }

  /** It is on a hill that stands on a roof. */
  get onRoof(): boolean {
    return !!this.on?.roof;
  }

  /** Whether `hill` is ground for this vehicle. */
  carries(hill: JumpHill): boolean {
    return !(this.jumped && this.on === hill);
  }

  /** The hills are other ones, or the vehicle was put somewhere. */
  reset(): void {
    this.on = undefined;
    this.jumped = false;
    this.boost = undefined;
  }

  /** After a step of the vehicle; `slope`: how much the ground without hills rises per metre along (dx, dz). `boosted`: it got speed. */
  step(v: DriveVehicle, hills: readonly JumpHill[], slope: (x: number, z: number, dx: number, dz: number) => number, boosted?: (from: number, to: number) => void): void {
    this.ride(v, hills, slope, boosted);
    v.snug = !!this.on && !this.jumped && this.target < SNUG_UNTIL;
  }

  private ride(v: DriveVehicle, hills: readonly JumpHill[], slope: (x: number, z: number, dx: number, dz: number) => number, boosted?: (from: number, to: number) => void): void {
    const { radius, liftOff, fullWidth } = JUMP_HILL;
    const p = v.position;
    const far = (h: JumpHill) => Math.hypot(p.x - h.x, p.z - h.z);
    if (this.on && !hills.includes(this.on)) {
      if (this.boost && v.boost === this.boost) v.boost = undefined;
      this.reset();
    }
    if (this.on && far(this.on) > radius + LEFT) this.reset();
    if (this.on && this.jumped) return;
    const hill = this.on ?? hills.find((h) => !!h.roof === v.roof.carried && far(h) < radius + NOSE && onLevel(h, p.x, p.z, p.y - (h.roof ? domeRise(far(h)) : 0)));
    if (!hill) return;
    // (above it in a jump: nothing before it stands)
    if (!this.on && !v.grounded) return;
    const speed = v.speed;
    const over = Math.hypot(v.vx, v.vz);
    if (over < 0.05) return;
    const [dx, dz] = [v.vx / over, v.vz / over];
    const beside = Math.abs((hill.x - p.x) * dz - (hill.z - p.z) * dx);
    // (it passes the hill: at most its wheels touch the edge)
    if (!this.on && beside >= radius) return;
    if (!this.on) this.strength = hill.strength;
    const strength = this.strength ?? hill.strength;
    const up = (gravity: number, at: number, share: number) => jumpSpeed(at, gravity, strength, share) + slope(p.x, p.z, dx, dz) * at;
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
      this.share = Math.max(0, Math.min(1, (radius - beside) / (radius - fullWidth)));
      this.target = before > 0 ? Math.min(boostedSpeed(speed, strength, this.share), Math.max(speed, v.topSpeed * JUMP_HILL.overTop)) : speed;
      if (this.target > speed + 0.5) {
        v.startBoost(this.target, (2 * Math.max(0.5, before - liftOff)) / (speed + this.target));
        this.boost = v.boost;
        boosted?.(speed, this.target);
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

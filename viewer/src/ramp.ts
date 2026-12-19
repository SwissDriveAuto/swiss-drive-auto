/**
 * Ramps of a race (pure): a wedge with a flat, rising top, `length` m long
 * in plan, `width` m wide, rising at `angle` degrees from its foot (the
 * position) in the heading's direction, so its top edge stands
 * length · tan(angle) above the ground. The car drives up its top surface
 * (it is ground, like a road), leaves the top edge and flies; the sides and
 * the back are walls. A boost, off by default, speeds the car up once per
 * pass as it drives up: by a percentage, to a target speed, or by an added
 * speed. At 0° a ramp is a flat boost pad lying on the road: no jump, only
 * its boost when driven over in its direction.
 */
import type { Checkpoint as Pose } from './race.ts';
import type { Problems } from './race-model.ts';

export type BoostMode = 'off' | 'percent' | 'target' | 'add';

/** `value`: percent for `percent`, km/h for `target` and `add`. */
export interface Boost {
  mode: BoostMode;
  value: number;
}

export interface Ramp extends Pose {
  /** Length in plan, m. */
  length: number;
  width: number;
  /** Rise, degrees. */
  angle: number;
  boost: Boost;
}

export const RAMP_LIMITS = {
  length: { min: 2, max: 80 },
  width: { min: 1, max: 30 },
  angle: { min: 0, max: 70 },
  boost: { percent: { min: 0, max: 2000 }, target: { min: 0, max: 2000 }, add: { min: 0, max: 2000 } },
} as const;

/** The default value of each boost mode (percent, km/h, km/h). */
export const BOOST_DEFAULTS: Readonly<Record<Exclude<BoostMode, 'off'>, number>> = { percent: 50, target: 100, add: 50 };

export const DEFAULT_RAMP = { length: 10, width: 5, angle: 15, boost: { mode: 'off', value: BOOST_DEFAULTS.percent } } as const satisfies Omit<Ramp, keyof Pose>;

/** No boost takes the car faster than this, m/s (2000 km/h; the vehicles cut their steps finer at speed, vehicle.ts `stepParts`). */
export const MAX_BOOST_SPEED = 2000 / 3.6;
/** A boost is reached over this time, s (smooth for the physics, still "at once" for the player). */
export const BOOST_TIME = 0.25;

/** How far above the car's wheels a ramp's surface still counts as ground (driving onto it from its foot), m; steeper ramps add to it (`rampReach`). */
export const RAMP_REACH = 1.5;
/** The run over which a ramp's rise adds to its reach, m: a vehicle's front wheels are this far up the ramp from its middle (the car's half wheelbase and a little). */
const REACH_RUN = 1.5;
/** How far past its top edge a ramp's plane goes on for wheels already on it, m: the vehicle leaves from the lip itself, not with its middle still a wheelbase below it. */
export const RAMP_LIP = 1.5;

const isNum = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

export function checkRamp(v: unknown, path: string, p: Problems): void {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return p.add(path, 'not an object');
  const r = v as Record<string, unknown>;
  const c = 1_000_000;
  if (!isNum(r.x, -c, c)) p.add(`${path}.x`, 'not a coordinate');
  if (!isNum(r.z, -c, c)) p.add(`${path}.z`, 'not a coordinate');
  if (!isNum(r.yaw, -100, 100)) p.add(`${path}.yaw`, 'not an angle in radians');
  for (const k of ['length', 'width', 'angle'] as const) {
    const lim = RAMP_LIMITS[k];
    if (!isNum(r[k], lim.min, lim.max)) p.add(`${path}.${k}`, `not ${lim.min}–${lim.max}`);
  }
  const b = r.boost as Record<string, unknown> | undefined;
  if (typeof b !== 'object' || b === null) return p.add(`${path}.boost`, 'not an object');
  if (b.mode === 'off') {
    if (!isNum(b.value, 0, 2000)) p.add(`${path}.boost.value`, 'not a number');
  } else if (b.mode === 'percent' || b.mode === 'target' || b.mode === 'add') {
    const lim = RAMP_LIMITS.boost[b.mode];
    if (!isNum(b.value, lim.min, lim.max)) p.add(`${path}.boost.value`, `not ${lim.min}–${lim.max}`);
  } else p.add(`${path}.boost.mode`, 'not off, percent, target or add');
}

/** A flat ramp (0°): a boost pad on the road, no jump. */
export const isPad = (r: Pick<Ramp, 'angle'>): boolean => r.angle === 0;

/** Height of the top edge over the foot, m. */
export const rampRise = (r: Pick<Ramp, 'length' | 'angle'>): number => r.length * Math.tan((r.angle * Math.PI) / 180);

/** (x, z) in the ramp's frame: `u` m up the ramp from its foot, `v` m to the right of its centre line. */
export function rampLocal(r: Pose, x: number, z: number): { u: number; v: number } {
  const dx = x - r.x;
  const dz = z - r.z;
  return { u: -dx * Math.sin(r.yaw) - dz * Math.cos(r.yaw), v: dx * Math.cos(r.yaw) - dz * Math.sin(r.yaw) };
}

/** Where a ramp stands: the ground height at its foot and under its top edge (the base runs straight between them). */
export interface RampBase {
  foot: number;
  top: number;
}

/** Rise over run of the ramp's top, the ground's slope under it included. */
export const rampGrade = (r: Ramp, base: RampBase): number => (base.top - base.foot + rampRise(r)) / r.length;

/** Height of the ramp's top plane `u` m up from its foot (also past its ends). */
const planeAt = (r: Ramp, base: RampBase, u: number): number => base.foot + rampGrade(r, base) * u;

/** The ramp's top surface at (x, z), or undefined outside its footprint. */
export function rampSurface(r: Ramp, base: RampBase, x: number, z: number): number | undefined {
  const { u, v } = rampLocal(r, x, z);
  if (u < 0 || u > r.length || Math.abs(v) > r.width / 2) return undefined;
  return planeAt(r, base, u);
}

/** How far above a vehicle's middle a ramp's surface is still ground for its wheels, m: more on a steeper ramp, whose surface under the front wheels stands higher as the vehicle drives onto it. */
export const rampReach = (r: Ramp): number => RAMP_REACH + REACH_RUN * Math.tan((r.angle * Math.PI) / 180);

/**
 * The ramp's surface as ground for wheels of a vehicle whose middle is near height `nearY`: only where it
 * is not far above them (`rampReach`; the high sides and the back are walls, not steps), and for wheels
 * already on it its plane goes on RAMP_LIP m past the top edge. A flat pad is never ground (it lies on the
 * road, which stays the car's ground).
 */
export function rampGround(r: Ramp, base: RampBase, x: number, z: number, nearY: number): number | undefined {
  if (isPad(r)) return undefined;
  const { u, v } = rampLocal(r, x, z);
  if (u < 0 || u > r.length + RAMP_LIP || Math.abs(v) > r.width / 2) return undefined;
  const h = planeAt(r, base, u);
  if (h > nearY + rampReach(r)) return undefined;
  // past the top edge: only for a vehicle on the ramp (not one flying over it)
  return u <= r.length || h >= nearY - 0.6 ? h : undefined;
}

/** How far below the ground under a ramp a vehicle no longer meets its walls (it passes under it, e.g. on a road below a bridge), m. */
const UNDER = 2;

/**
 * How far to push a vehicle's body circle (centre (x, z), radius `radius`, wheels at height `y`) out of a
 * ramp's sides and back: they are walls only where the surface is out of reach above the wheels (the rule
 * of `rampGround`, `rampReach`), so a vehicle driving on the ramp, or onto it at its foot or its low sides, never meets
 * them and leaves the top edge cleanly. Undefined when there is nothing to push; a flat pad has no walls.
 */
export function rampPush(r: Ramp, base: RampBase, x: number, y: number, z: number, radius: number): { x: number; z: number } | undefined {
  if (isPad(r)) return undefined;
  const { u, v } = rampLocal(r, x, z);
  const hw = r.width / 2;
  const cu = Math.max(0, Math.min(r.length, u));
  const cv = Math.max(-hw, Math.min(hw, v));
  const du = u - cu;
  const dv = v - cv;
  const d = Math.hypot(du, dv);
  if (d >= radius) return undefined;
  const ground = base.foot + ((base.top - base.foot) * cu) / r.length;
  if (planeAt(r, base, cu) <= y + rampReach(r) || y < ground - UNDER) return undefined;
  let pu: number;
  let pv: number;
  if (d > 1e-9) {
    pu = (du / d) * (radius - d);
    pv = (dv / d) * (radius - d);
  } else {
    // the centre is inside the wedge: out through the nearest edge
    const edges = [
      { dist: u, pu: -1, pv: 0 },
      { dist: r.length - u, pu: 1, pv: 0 },
      { dist: v + hw, pu: 0, pv: -1 },
      { dist: hw - v, pu: 0, pv: 1 },
    ];
    const e = edges.reduce((a, b) => (b.dist < a.dist ? b : a));
    pu = e.pu * (e.dist + radius);
    pv = e.pv * (e.dist + radius);
  }
  // back to world: u along the heading (−sin yaw, −cos yaw), v to its right (cos yaw, −sin yaw)
  const s = Math.sin(r.yaw);
  const c = Math.cos(r.yaw);
  return { x: -s * pu + c * pv, z: -c * pu - s * pv };
}

/** What a vehicle's motion looks like to `LaunchTracker`. */
export interface LaunchState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  grounded: boolean;
  /** The speed a boost in progress aims at, m/s: reached at once on a launch, so the whole boost goes into the flight. */
  boost?: number;
}

/** A launch: the vehicle's new velocity, m/s, and the ramp's index. */
export interface Launch {
  ramp: number;
  vx: number;
  vy: number;
  vz: number;
}

/**
 * Launches vehicles off ramps at the ramp's own angle: call every physics step after the vehicle moved.
 * While it is on a ramp nothing happens; in the step it leaves the ramp's top edge into the air, its speed
 * up the ramp is turned along the ramp's slope (forward speed · cos, up speed · sin of the angle, the
 * ground's slope under the ramp included), its speed across the ramp kept: a ballistic flight in the
 * ramp's direction at any angle and any speed. Leaving over a side, or going down it, is no launch.
 */
export class LaunchTracker {
  /** The ramp the vehicle was on in the last step, or −1. */
  private on = -1;

  update(ramps: readonly { ramp: Ramp; base: RampBase }[], s: LaunchState): Launch | undefined {
    if (s.grounded) {
      this.on = ramps.findIndex(({ ramp, base }) => {
        if (isPad(ramp)) return false;
        const { u, v } = rampLocal(ramp, s.x, s.z);
        return u >= 0 && u <= ramp.length + RAMP_LIP && Math.abs(v) <= ramp.width / 2 && Math.abs(planeAt(ramp, base, u) - s.y) < 0.6;
      });
      return undefined;
    }
    const i = this.on;
    this.on = -1;
    const on = ramps[i];
    if (!on) return undefined;
    const { ramp: r, base } = on;
    if (rampLocal(r, s.x, s.z).u < r.length - RAMP_LIP) return undefined;
    const fx = -Math.sin(r.yaw);
    const fz = -Math.cos(r.yaw);
    const hs = Math.hypot(s.vx, s.vz);
    const k = s.boost !== undefined && hs > 0 ? Math.max(1, s.boost / hs) : 1;
    const vx = s.vx * k;
    const vz = s.vz * k;
    const up = vx * fx + vz * fz;
    if (up <= 0) return undefined;
    const a = Math.atan(rampGrade(r, base));
    const forward = up * Math.cos(a);
    return { ramp: i, vx: vx + (forward - up) * fx, vz: vz + (forward - up) * fz, vy: up * Math.sin(a) };
  }

  reset(): void {
    this.on = -1;
  }
}

/** The speed a boost aims at for a car going `speed` m/s up the ramp (never slower, at most MAX_BOOST_SPEED; and never above the boost when the car is already faster than the cap). */
export function boostTarget(b: Boost, speed: number): number {
  if (b.mode === 'off' || speed <= 0) return speed;
  const want = b.mode === 'percent' ? speed * (1 + b.value / 100) : b.mode === 'target' ? Math.max(speed, b.value / 3.6) : speed + b.value / 3.6;
  return Math.max(speed, Math.min(MAX_BOOST_SPEED, want));
}

/** A short text for the boost ("+50 %", "to 100 km/h", "+50 km/h", "no boost"). */
export function boostLabel(b: Boost): string {
  return b.mode === 'percent' ? `+${b.value} %` : b.mode === 'target' ? `to ${b.value} km/h` : b.mode === 'add' ? `+${b.value} km/h` : 'no boost';
}

/**
 * Applies each ramp's boost once per pass: call every physics update with
 * the car's position and speed; returns the target speed when a boost starts
 * (the car's wheels are on the ramp and it moves up it).
 */
export class BoostTracker {
  private readonly on = new Set<number>();

  update(ramps: readonly Ramp[], x: number, z: number, vx: number, vz: number, speed: number, onRamp: (i: number) => boolean): { ramp: number; target: number } | undefined {
    let out: { ramp: number; target: number } | undefined;
    ramps.forEach((r, i) => {
      const { u, v } = rampLocal(r, x, z);
      const inside = u >= -1 && u <= r.length + 1 && Math.abs(v) <= r.width / 2 + 1;
      if (!inside) {
        this.on.delete(i);
        return;
      }
      if (this.on.has(i) || !onRamp(i)) return;
      // moving up the ramp: the velocity points along its heading
      const up = -vx * Math.sin(r.yaw) - vz * Math.cos(r.yaw);
      if (up <= 0.5) return;
      this.on.add(i);
      if (r.boost.mode !== 'off') out = { ramp: i, target: boostTarget(r.boost, speed) };
    });
    return out;
  }

  reset(): void {
    this.on.clear();
  }
}

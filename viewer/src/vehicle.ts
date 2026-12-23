/**
 * Arcade car for the driving mode: a pure model with no rendering, stepped
 * at a fixed rate so it behaves the same at any frame rate.
 *
 * - Longitudinal: engine force that fades out towards the surface's top
 *   speed, brakes, reverse, rolling resistance, air drag, and the slope's
 *   share of gravity.
 * - Steering: a bicycle model (yaw rate = v / wheelbase · tan steer) with
 *   less steering lock at speed, and the yaw rate capped by the surface grip
 *   (understeer). The velocity follows the heading through a lateral grip
 *   that the handbrake mostly takes away, so the car slides.
 * - Vertical: the four wheels sample the ground; the body takes their mean
 *   height, pitch and roll. Where the ground falls away faster than the
 *   suspension can follow (a crest at speed) the car leaves it and falls
 *   with gravity until it lands. In the air steering turns the car and its
 *   flight together, braking slows it and the throttle speeds it up under
 *   its top speed (arcade, as the motorbike, `AIR`); landing a jump far too
 *   fast stops it dead.
 * - Collision: three spheres along the body against the obstacle
 *   world (buildings and the house); a hit removes the speed into the wall
 *   and some of the rest, so the car stops or slides along. Steps of
 *   1/120 s move at most 0.3 m at top speed, well under the sphere radius,
 *   so it never tunnels.
 * - Boost (ramps of a race): `startBoost` raises the speed along the heading
 *   to a target over a short time, beyond the surface's top speed; while it
 *   lasts the ground does not brake the car for being over that speed.
 *
 * Frame: x east, y up, z south (`tools/map/README.md` "Frame"). `yaw` as the walker's: forward
 * is (−sin yaw, −cos yaw), right is (cos yaw, −sin yaw); positive yaw turns
 * left (counter-clockwise from above).
 */
import { Vector3 } from 'three';
import type { Level } from './roadnet.ts';
import type { RoadSurface } from '../../tools/map/types.ts';
import type { CollisionWorld } from './collider.ts';

/** What the car drives on: a road or path surface, or open ground. */
export type Surface = RoadSurface | 'off';

export interface SurfaceGrip {
  /** Speed at which the engine force has faded to nothing, m/s. */
  topSpeed: number;
  /** Fraction of the paved grip: braking, cornering and the lateral hold. */
  grip: number;
  /** Rolling resistance, m/s². */
  rolling: number;
}

export const SURFACES: Readonly<Record<Surface, SurfaceGrip>> = {
  paved: { topSpeed: 36, grip: 1, rolling: 0.15 },
  track: { topSpeed: 22, grip: 0.75, rolling: 0.5 },
  path: { topSpeed: 17, grip: 0.65, rolling: 0.7 },
  off: { topSpeed: 14, grip: 0.55, rolling: 1 },
};

export interface VehicleEnv {
  /** Ground height under (x, z) for a car whose wheels are near height `nearY`; undefined where there is no ground (outside the map). */
  groundAt(x: number, z: number, nearY: number, level?: Level, airborne?: boolean): number | undefined;
  /** The level at (x, z), y of a vehicle that was on `last` (in a tunnel or on the road over it); none away from tunnels. */
  levelAt?(x: number, z: number, y: number, last: Level | undefined, airborne: boolean): Level | undefined;
  /** A flat roof over a vehicle at (x, z), y on `level` (in a low tunnel): it stops a jump. */
  roofAt?(x: number, z: number, y: number, level: Level | undefined): number | undefined;
  surfaceAt(x: number, z: number): Surface;
  /** Soft walls evaluated at wheel height, below the building probes: bridge rails, and a race's ramp sides and backs. */
  railPush?(x: number, y: number, z: number, radius: number, dx: number, dz: number): { x: number; z: number } | undefined;
  /** Buildings and other obstacles, as for the walker. */
  obstacles?: Pick<CollisionWorld, 'pushOut'>;
}

/** The speed one physics step is made for, m/s (the built-in car's top speed: about 0.3 m per step). */
const STEP_SPEED = 120 / 3.6;

/**
 * How many parts a fixed step is cut into: a faster vehicle (a higher top
 * speed, or a boost far past it) takes shorter steps, so it still moves well
 * under its body radius per step and does not pass through walls or gates.
 */
export function stepParts(topSpeedScale: number, speed: number): number {
  return Math.max(1, Math.ceil(topSpeedScale), Math.ceil(Math.abs(speed) / STEP_SPEED));
}

export interface VehicleInput {
  /** +1 full throttle forward, −1 brake (and reverse once stopped). */
  throttle: number;
  /** +1 steers right, −1 left. */
  steer: number;
  handbrake: boolean;
  /** The motorbike's rider: +1 leans back (wheelie; nose up in the air), −1 forward. The car ignores it. */
  lean?: number;
}

/** The vehicles of the driving mode. */
export type VehicleKind = 'car' | 'bike';

/** Steepest ground rise (rise over run) a grounded vehicle follows as a slope. */
export const STEP_GRADE = 1;

/**
 * Vertical speed a grounded vehicle takes from the ground rising or falling
 * by `rise` m in one step of `dt` s at ground speed `speed` m/s. A rise
 * steeper than STEP_GRADE is a step (a kerb, a deck edge, a seam between
 * surfaces), not a slope: the body is put on it but keeps its own vertical
 * speed instead of being launched by it.
 */
export function groundFollow(rise: number, dt: number, speed: number, vy: number): number {
  if (rise > Math.abs(speed) * dt * STEP_GRADE + 0.05) return Math.min(vy, 0);
  return Math.max(-30, Math.min(30, rise / dt));
}

export const VEHICLE_KINDS: readonly VehicleKind[] = ['car', 'bike'];

/**
 * Control in the air (arcade, both vehicles): braking sheds forward speed at any speed (a fixed part and a
 * part growing with the speed, so even a 1000 km/h boost comes down within a few seconds); the throttle adds
 * speed with the engine's ground curve, so only under the top speed. Landing a real jump (`crashAfter` s in
 * the air or more) faster than `landing` × the top speed is a crash.
 */
export const AIR = { brake: 4, brakeRate: 0.35, landing: 1.2, crashAfter: 1 } as const;

/** The forward speed after `dt` s in the air with `throttle` (−1 full brake … 1 full throttle), m/s. */
export function airSpeed(vf: number, throttle: number, engine: number, top: number, dt: number): number {
  if (throttle > 0 && vf >= 0) return vf + engine * throttle * Math.max(0, 1 - (vf / top) ** 2) * dt;
  if (throttle < 0 && vf > 0) return Math.max(0, vf - (AIR.brake + AIR.brakeRate * vf) * -throttle * dt);
  return vf;
}

/** Whether landing after `airTime` s in the air at ground speed (vx, vz) is too fast for a vehicle whose top speed is `top` m/s. */
export const landsTooFast = (airTime: number, vx: number, vz: number, top: number): boolean => airTime >= AIR.crashAfter && Math.hypot(vx, vz) > top * AIR.landing;

/** Where a vehicle's model stands: its root's position and rotation (also what a race's ghost records). */
export interface VehiclePose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
}

/** What the driving mode, the races and the HUD use of a vehicle: the car below or the motorbike (bike.ts). */
export interface DriveVehicle {
  readonly kind: VehicleKind;
  readonly position: Vector3;
  yaw: number;
  vx: number;
  vz: number;
  vy: number;
  pitch: number;
  roll: number;
  steer: number;
  wheelSpin: number;
  grounded: boolean;
  braking: boolean;
  surface: Surface;
  hit: boolean;
  /** Seconds in the air so far (0 on the ground). */
  airTime: number;
  onStep: ((dt: number) => void) | undefined;
  boost: { target: number; rate: number; left: number } | undefined;
  topSpeedScale: number;
  readonly speed: number;
  place(x: number, z: number, yaw: number, nearY?: number, level?: Level): void;
  /** Over or in a tunnel: which of the two it is on (kept until it leaves the tunnel's outline). */
  level: Level | undefined;
  startBoost(target: number, seconds: number): void;
  update(dt: number, input: VehicleInput): number;
  /** The model's pose now. */
  pose(): VehiclePose;
}

export const NO_INPUT: VehicleInput = { throttle: 0, steer: 0, handbrake: false };

export const CAR = {
  /** Fixed physics step, s. */
  step: 1 / 120,
  wheelbase: 2.6,
  /** Distance between the left and right wheels, m. */
  track: 1.55,
  length: 4.2,
  width: 1.8,
  wheelRadius: 0.33,
  /** Steering lock at a standstill, rad; it shrinks with speed. */
  maxSteer: 0.6,
  /** Speed at which the lock is halved, m/s. */
  steerFade: 12,
  /** How fast the wheels turn to the wanted angle, rad/s. */
  steerRate: 2.5,
  engine: 6.5,
  reverseTop: 8,
  brake: 9.5,
  handbrake: 5,
  /** Air drag coefficient, 1/m (acceleration = drag · v²). */
  drag: 0.0004,
  gravity: 9.81,
  /** Extra downward acceleration the suspension can follow before the car leaves the ground, m/s². */
  suspension: 8,
  /** Yaw rate at full steer in the air, rad/s: the car turns with its flight, as the motorbike does (arcade). */
  airYaw: 1.1,
  /**
   * Collision spheres: radius, and the lowest point they reach above the
   * wheels' contact, m. Building parts lower than that (where the data puts a
   * building's top just above a road on a slope) do not stop the car; walls
   * that reach the sphere centres stop it at the full radius.
   */
  bodyRadius: 0.9,
  bodyLow: 1.0,
} as const;

/** Offsets of the collision capsules along the body, m. */
const BODY_CIRCLES = [-1.25, 0, 1.25];

export class Vehicle implements DriveVehicle {
  readonly kind = 'car' as const;
  readonly position = new Vector3();
  yaw = 0;
  /** World velocity on the ground plane, m/s. */
  vx = 0;
  vz = 0;
  vy = 0;
  /** Nose up positive, rad. */
  pitch = 0;
  /** Left side up positive, rad. */
  roll = 0;
  /** Current front wheel angle, rad (positive right). */
  steer = 0;
  /** Wheel rotation, rad. */
  wheelSpin = 0;
  grounded = true;
  level: Level | undefined;
  braking = false;
  surface: Surface = 'paved';
  /** Set when the last step touched an obstacle. */
  hit = false;
  /** Seconds in the air so far (0 on the ground). */
  airTime = 0;
  /** Called when the car lands a jump too fast (`landsTooFast`): it stops dead. */
  onCrash: (() => void) | undefined;
  /** Called after every physics step with its length, s (a race checks its gates and ramps per step). */
  onStep: ((dt: number) => void) | undefined;
  /** A boost in progress: the speed to reach (m/s), how fast (m/s²) and the time left (s). */
  boost: { target: number; rate: number; left: number } | undefined;
  private readonly env: VehicleEnv;
  private acc = 0;
  private readonly bottom = new Vector3();
  private readonly top = new Vector3();

  constructor(env: VehicleEnv) {
    this.env = env;
  }

  /** Puts the car at rest on the ground at (x, z), facing `yaw`. */
  place(x: number, z: number, yaw: number, nearY = Infinity, level?: Level): void {
    this.level = level;
    this.grounded = true;
    this.position.set(x, 0, z);
    this.yaw = yaw;
    this.vx = this.vz = this.vy = 0;
    this.steer = 0;
    this.acc = 0;
    this.boost = undefined;
    const g = this.wheelGround(nearY === Infinity ? 1e5 : nearY);
    this.position.y = g?.height ?? (Number.isFinite(nearY) ? nearY : 0);
    this.pitch = g?.pitch ?? 0;
    this.roll = g?.roll ?? 0;
    this.surface = this.env.surfaceAt(x, z);
  }

  /** Speeds the car up along its heading to `target` m/s within `seconds` (a ramp's boost). */
  startBoost(target: number, seconds: number): void {
    const gain = target - this.speed;
    if (gain <= 0) return;
    this.boost = { target, rate: gain / Math.max(seconds, 1e-3), left: seconds + 0.25 };
  }

  /** Signed speed along the heading, m/s. */
  get speed(): number {
    return this.vx * -Math.sin(this.yaw) + this.vz * -Math.cos(this.yaw);
  }

  pose(): VehiclePose {
    const p = this.position;
    return { x: p.x, y: p.y, z: p.z, yaw: this.yaw, pitch: this.pitch, roll: this.roll };
  }

  /** Scales every surface's top speed (1: the built-in car, about 120 km/h on paved roads). Air drag shrinks with it, so the car reaches the higher speed. */
  topSpeedScale = 1;

  /** Advances by `dt` seconds of frame time in fixed steps; returns the number of steps taken. */
  update(dt: number, input: VehicleInput): number {
    this.acc += Math.min(dt, 0.25);
    const parts = stepParts(this.topSpeedScale, this.speed);
    let n = 0;
    while (this.acc >= CAR.step - 1e-9) {
      this.acc -= CAR.step;
      for (let i = 0; i < parts; i++) {
        this.fixedStep(CAR.step / parts, input);
        this.onStep?.(CAR.step / parts);
      }
      n++;
    }
    return n;
  }

  private fixedStep(dt: number, input: VehicleInput): void {
    const p = this.position;
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    const rx = Math.cos(this.yaw);
    const rz = -Math.sin(this.yaw);
    let vf = this.vx * fx + this.vz * fz;
    let vr = this.vx * rx + this.vz * rz;
    const surface = (this.surface = this.env.surfaceAt(p.x, p.z));
    const s = SURFACES[surface];
    const throttle = Math.max(-1, Math.min(1, input.throttle));
    this.airTime = this.grounded ? 0 : this.airTime + dt;

    // steering: the lock shrinks with speed; the wheels turn at a limited rate
    const lock = CAR.maxSteer / (1 + Math.abs(vf) / CAR.steerFade);
    const want = Math.max(-1, Math.min(1, input.steer)) * lock;
    this.steer += Math.max(-CAR.steerRate * dt, Math.min(CAR.steerRate * dt, want - this.steer));

    this.braking = input.handbrake || (throttle < 0 && vf > 0.5) || (throttle > 0 && vf < -0.5);
    const top = s.topSpeed * this.topSpeedScale;
    if (this.grounded) {
      // longitudinal
      let a = 0;
      if (throttle > 0 && vf >= -0.5) a += CAR.engine * throttle * Math.max(0, 1 - (vf / top) ** 2);
      else if (throttle < 0 && vf <= 0.5) a += CAR.engine * 0.6 * throttle * Math.max(0, 1 - (vf / CAR.reverseTop) ** 2);
      // over the surface's top speed (e.g. leaving the road fast) the ground slows the car hard
      // (not while a boost lifts it over that speed)
      let resist = s.rolling + (CAR.drag / this.topSpeedScale ** 2) * vf * vf + (this.boost ? 0 : Math.max(0, Math.min(4, (Math.abs(vf) - top) * 0.5)));
      if (this.braking && !input.handbrake) resist += CAR.brake * Math.min(1, s.grip + 0.25) * Math.abs(throttle);
      if (input.handbrake) resist += CAR.handbrake * s.grip;
      // without throttle a crawling car comes to rest instead of creeping (an automatic's hold)
      if (throttle === 0 && Math.abs(vf) < 1) resist += 3;
      a -= CAR.gravity * Math.sin(this.pitch);
      vf += a * dt;
      // resistances slow the car down but never reverse it
      const slow = resist * dt;
      vf = Math.abs(vf) <= slow ? 0 : vf - Math.sign(vf) * slow;

      // yaw: bicycle model, capped by the grip (understeer)
      let yawRate = (-vf / CAR.wheelbase) * Math.tan(this.steer);
      const maxRate = (s.grip * CAR.gravity * 0.95) / Math.max(1, Math.abs(vf));
      yawRate = Math.max(-maxRate, Math.min(maxRate, yawRate));
      if (input.handbrake) yawRate *= 1.5;
      // the body turns; the velocity keeps its direction until the tyres pull it round
      const wx = vf * fx + vr * rx;
      const wz = vf * fz + vr * rz;
      this.yaw += yawRate * dt;
      const nfx = -Math.sin(this.yaw);
      const nfz = -Math.cos(this.yaw);
      vf = wx * nfx + wz * nfz;
      vr = wx * Math.cos(this.yaw) - wz * Math.sin(this.yaw);
      // lateral grip pulls the velocity onto the heading; the handbrake lets it slide
      const hold = s.grip * (input.handbrake ? 1.2 : 10);
      vr *= Math.exp(-hold * dt);
      this.wheelSpin += (vf / CAR.wheelRadius) * dt;
    } else {
      const k = Math.exp(-CAR.drag * Math.hypot(vf, vr) * dt);
      vf *= k;
      vr *= k;
      vf = airSpeed(vf, throttle, CAR.engine, SURFACES.paved.topSpeed * this.topSpeedScale, dt);
      // steering turns the car and its flight together (the velocity below is rebuilt along the new heading)
      this.yaw -= Math.max(-1, Math.min(1, input.steer)) * CAR.airYaw * dt;
      this.wheelSpin += (vf / CAR.wheelRadius) * dt;
    }

    if (this.boost) {
      const b = this.boost;
      vf = Math.min(b.target, vf + b.rate * dt);
      b.left -= dt;
      if (vf >= b.target - 1e-6 || b.left <= 0) this.boost = undefined;
    }

    // back to world velocity along the new heading
    const nfx = -Math.sin(this.yaw);
    const nfz = -Math.cos(this.yaw);
    const nrx = Math.cos(this.yaw);
    const nrz = -Math.sin(this.yaw);
    this.vx = vf * nfx + vr * nrx;
    this.vz = vf * nfz + vr * nrz;

    const ox = p.x;
    const oz = p.z;
    p.x += this.vx * dt;
    p.z += this.vz * dt;
    collideBody(this, this.env, ox, oz, this.bottom, this.top, CAR, BODY_CIRCLES, 0.15);

    this.level = this.env.levelAt?.(p.x, p.z, p.y, this.level, !this.grounded);
    const g = this.wheelGround(p.y);
    if (!g) {
      // the edge of the world: stay inside
      p.x = ox;
      p.z = oz;
      this.vx = this.vz = 0;
      return;
    }
    this.vertical(dt, g);
  }

  /** Mean height, pitch and roll of the ground under the four wheels. */
  private wheelGround(nearY: number): { height: number; pitch: number; roll: number } | undefined {
    const p = this.position;
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    const rx = Math.cos(this.yaw);
    const rz = -Math.sin(this.yaw);
    const hl = CAR.wheelbase / 2;
    const ht = CAR.track / 2;
    const at = (f: number, r: number) => this.env.groundAt(p.x + fx * f + rx * r, p.z + fz * f + rz * r, nearY, this.level, !this.grounded);
    const fl = at(hl, -ht);
    const fr = at(hl, ht);
    const rl = at(-hl, -ht);
    const rr = at(-hl, ht);
    if (fl === undefined || fr === undefined || rl === undefined || rr === undefined) return undefined;
    return {
      height: (fl + fr + rl + rr) / 4,
      pitch: Math.atan2((fl + fr - rl - rr) / 2, CAR.wheelbase),
      roll: Math.atan2((fl + rl - fr - rr) / 2, CAR.track),
    };
  }

  private vertical(dt: number, g: { height: number; pitch: number; roll: number }): void {
    const p = this.position;
    if (this.grounded) {
      const follow = (g.height - p.y) / dt;
      if (follow < this.vy - (CAR.gravity + CAR.suspension) * dt && g.height < p.y - 0.02) {
        // the ground falls away faster than the wheels can follow: airborne
        this.grounded = false;
        this.vy -= CAR.gravity * dt;
        p.y += this.vy * dt;
      } else {
        this.vy = groundFollow(g.height - p.y, dt, this.speed, this.vy);
        p.y = g.height;
        this.settle(dt, g, 15);
        return;
      }
    } else {
      this.vy -= CAR.gravity * dt;
      p.y += this.vy * dt;
    }
    underRoof(this, this.env, g.height);
    if (p.y <= g.height) {
      p.y = g.height;
      this.vy = 0;
      this.grounded = true;
      this.settle(dt, g, 25);
      if (landsTooFast(this.airTime, this.vx, this.vz, SURFACES.paved.topSpeed * this.topSpeedScale)) {
        this.vx = this.vz = 0;
        this.boost = undefined;
        this.onCrash?.();
      }
    } else {
      // in the air the nose drops slowly
      this.pitch += (-0.15 - this.pitch) * Math.min(1, dt * 0.8);
    }
  }

  private settle(dt: number, g: { pitch: number; roll: number }, rate: number): void {
    const k = Math.min(1, dt * rate);
    this.pitch += (g.pitch - this.pitch) * k;
    this.roll += (g.roll - this.roll) * k;
  }
}

/** Height of a vehicle with its driver, under a roof, m. */
const BODY_HEIGHT = 1.5;

/** Stops a jump at the flat roof of a low tunnel (never under the `ground`). */
export function underRoof(v: Pick<DriveVehicle, 'position' | 'vy' | 'level'>, env: VehicleEnv, ground: number): void {
  const p = v.position;
  const roof = env.roofAt?.(p.x, p.z, p.y, v.level);
  if (roof === undefined || p.y + BODY_HEIGHT <= roof) return;
  p.y = Math.max(ground, roof - BODY_HEIGHT);
  v.vy = Math.min(v.vy, 0);
}

/** Resolve the vehicle's overlapping body circles each fixed substep, before sampling wheels.
 * Returns the normal impact speed for the rider's crash check. */
export function collideBody(
  vehicle: DriveVehicle, env: VehicleEnv, ox: number, oz: number, bottom: Vector3, top: Vector3,
  body: { bodyLow: number; bodyRadius: number }, offsets: readonly number[], bounce: number,
): number {
  vehicle.hit = false;
  const world = env.obstacles;
  if (!world && !env.railPush) return 0;
  const p = vehicle.position;
  const fx = -Math.sin(vehicle.yaw);
  const fz = -Math.cos(vehicle.yaw);
  let obstacleHit = false;
  let nx = 0;
  let nz = 0;
  for (let iter = 0; iter < 3; iter++) {
    let moved = false;
    for (const off of offsets) {
      const cx = p.x + fx * off;
      const cz = p.z + fz * off;
      top.set(cx, p.y + body.bodyLow + body.bodyRadius, cz);
      bottom.set(cx, top.y - 0.01, cz);
      const rail = env.railPush?.(cx, p.y, cz, body.bodyRadius, iter === 0 ? p.x - ox : 0, iter === 0 ? p.z - oz : 0);
      const push = rail ?? world?.pushOut(bottom, top, body.bodyRadius);
      if (!push) continue;
      if (!rail) obstacleHit = true;
      p.x += push.x;
      p.z += push.z;
      nx += push.x;
      nz += push.z;
      moved = true;
    }
    if (!moved) break;
  }
  const len = Math.hypot(nx, nz);
  if (len < 1e-9) return 0;
  vehicle.hit = true;
  nx /= len;
  nz /= len;
  const vn = vehicle.vx * nx + vehicle.vz * nz;
  if (vn >= 0) return 0;
  // remove the speed into the wall (a little bounce) and lose some of the rest with the impact
  const tx = vehicle.vx - vn * nx;
  const tz = vehicle.vz - vn * nz;
  const speed = Math.hypot(vehicle.vx, vehicle.vz);
  // A sliding tyre can press against the rail for hundreds of substeps.
  // Scale friction with the normal impulse so repeated grazing contacts don't stop it.
  // Any building, wall or tree contact in the same call keeps the harsher wall friction.
  const incidence = -vn / Math.max(speed, 1e-6);
  const keep = obstacleHit ? Math.max(0, 0.95 - 0.6 * incidence) : 1 - 0.35 * incidence;
  vehicle.vx = tx * keep - bounce * vn * nx;
  vehicle.vz = tz * keep - bounce * vn * nz;
  return -vn;
}

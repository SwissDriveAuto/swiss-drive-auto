/**
 * Arcade car for the driving mode: a pure model with no rendering, stepped
 * at a fixed rate so it behaves the same at any frame rate. The go-kart is
 * the same model with its own table of values (car-specs.ts `KART`).
 *
 * - Longitudinal: engine force that fades out towards the surface's top
 *   speed, brakes, reverse, rolling resistance, air drag, and the slope's
 *   share of gravity. Only races are slow, and only on open ground (`raceRules`);
 *   outside them the vehicle stays fast there (car-specs.ts `openGround`).
 * - Steering: a bicycle model (yaw rate = v / wheelbase · tan steer) with
 *   less steering lock at speed, and the yaw rate capped by the surface grip
 *   (understeer). The velocity follows the heading through a lateral grip
 *   that the handbrake mostly takes away, so the car slides. A vehicle with
 *   `drift` (the go-kart) slides softly in every fast curve and keeps its speed.
 * - Vertical: the four wheels sample the ground; the body takes their mean
 *   height, pitch and roll. Where the ground falls away below the
 *   flight the car would make from there (a bump or a crest at speed, on
 *   any slope: take-off.ts; in a race an older rule, `raceRules`) it leaves
 *   the ground and falls with gravity until it lands. In the air steering turns the car and its
 *   flight together, braking slows it and the throttle speeds it up under
 *   its top speed (arcade, as the motorbike, `AIR`); landing a jump far too
 *   fast stops it dead.
 * - Collision: three spheres along the body against the obstacle
 *   world (buildings and the house); a hit removes the speed into the wall
 *   and some of the rest, so the car stops or slides along (in a race it
 *   always slides along: wall-slide.ts). Steps of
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
import { CAR, KART, onSlope, steepness, SURFACES, type Drift, type DriveSpecs, type Surface, type SurfaceGrip, type VehicleKind } from './car-specs.ts';
import type { CollisionWorld } from './collider.ts';
import type { PathBody, PathHold } from './path-rails.ts';
import { RoofRide, type RoofGround } from './roofs.ts';
import { StepMotion } from './step-motion.ts';
import { TakeOff } from './take-off.ts';
import { SLIDE, WallSlide } from './wall-slide.ts';

export { CAR, KART, SURFACES, type Surface, type SurfaceGrip, type VehicleKind };

export interface VehicleEnv {
  /** Ground height under (x, z) for a car whose wheels are near height `nearY`; undefined where there is no ground (outside the map). */
  groundAt(x: number, z: number, nearY: number, level?: Level, airborne?: boolean): number | undefined;
  /** The level at (x, z), y of a vehicle that was on `last` (in a tunnel or on the road over it); none away from tunnels. */
  levelAt?(x: number, z: number, y: number, last: Level | undefined, airborne: boolean): Level | undefined;
  /** A flat roof over a vehicle at (x, z), y on `level` (in a low tunnel): it stops a jump. */
  roofAt?(x: number, z: number, y: number, level: Level | undefined): number | undefined;
  /** `race`: by the rules of races, where squares and car parks count too and a track or a path has a margin (roadnet.ts `surfaceAt`). */
  surfaceAt(x: number, z: number, race: boolean): Surface;
  /** Soft walls evaluated at wheel height, below the building probes: bridge rails, and a race's ramp sides and backs. */
  railPush?(x: number, y: number, z: number, radius: number, dx: number, dz: number): { x: number; z: number } | undefined;
  /** The railings of a path's bridge, for the whole vehicle that moved from (ox, oz) to (x, z): how it is moved and turned (path-rails.ts). */
  pathHold?(ox: number, oz: number, x: number, y: number, z: number, body: PathBody, dt: number): PathHold | undefined;
  /** Where the wheel at (wx, wz) of a vehicle at (x, z), y stands when it is over such a railing. */
  pathWheel?(x: number, y: number, z: number, wx: number, wz: number): { x: number; z: number } | undefined;
  /** Buildings and other obstacles, as for the walker. */
  obstacles?: Pick<CollisionWorld, 'pushOut' | 'blocks'>;
  /** The buildings again, for a vehicle that lands on their roofs (roofs.ts); absent: no roof carries one. */
  roofs?: Pick<CollisionWorld, 'groundAt'>;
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
  /** The top speed on paved roads, m/s. */
  readonly topSpeed: number;
  /**
   * In a race (races.ts sets it, from before the vehicle stands on the line until the finish) the vehicle keeps the rules
   * of races: open ground beside the roads, tracks, paths and squares is slow (car-specs.ts `raceGround`), and it leaves the ground
   * only where that falls below its height. Off: it stays fast on every ground (car-specs.ts `openGround`) and takes off
   * by its flight (take-off.ts). It counts on the ground only, so a change during a flight does nothing before the
   * landing, and it changes how the vehicle speeds up and slows down, never its speed. It also slides along what it hits
   * (wall-slide.ts).
   */
  raceRules: boolean;
  readonly speed: number;
  /** The roof that carries it (roofs.ts). */
  readonly roof: RoofRide;
  place(x: number, z: number, yaw: number, nearY?: number, level?: Level): void;
  /** Over or in a tunnel: which of the two it is on (kept until it leaves the tunnel's outline). */
  level: Level | undefined;
  startBoost(target: number, seconds: number): void;
  /** On a hill to jump from the body tilts with the ground at once: springs would put its nose into the steep side. */
  snug: boolean;
  /** Throws the vehicle up with this speed, m/s, for the gravity that it flies with (a hill to jump from: jump-hill.ts). */
  jump(up: (gravity: number) => number): void;
  update(dt: number, input: VehicleInput): number;
  /** The model's pose at the last physics step. */
  pose(): VehiclePose;
  /** The vehicle as it is drawn: between the last two physics steps (step-motion.ts). For the picture only; read it anew every frame. */
  readonly drawn: DriveVehicle;
  /** How far `drawn` is behind the physics, s. */
  readonly drawnLag: number;
  /** The frame time that no physics step has used yet, s. */
  readonly pendingTime: number;
}

export const NO_INPUT: VehicleInput = { throttle: 0, steer: 0, handbrake: false };

/** The uneven ground that a vehicle with `bumps` feels at (x, z), −1 to 1: always the same at one place. */
const unevenness = (x: number, z: number): number => Math.sin(x * 4.3 + 1.7 * Math.sin(z * 0.9)) * Math.sin(z * 5.1 + 1.3 * Math.sin(x * 1.1));

/** What the models of the car and the go-kart show (car.ts, kart-model.ts `sync`). */
export type DrawnVehicle = Pick<Vehicle, 'position' | 'yaw' | 'pitch' | 'roll' | 'steer' | 'wheelSpin' | 'braking'>;

export class Vehicle implements DriveVehicle {
  readonly kind: 'car' | 'kart';
  private readonly specs: DriveSpecs;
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
  raceRules = false;
  private readonly takeOff = new TakeOff();
  private readonly slide = new WallSlide();
  readonly roof: RoofRide;
  private readonly env: VehicleEnv;
  private readonly motion: StepMotion<Vehicle>;
  private readonly bottom = new Vector3();
  private readonly top = new Vector3();

  constructor(env: VehicleEnv, kind: 'car' | 'kart' = 'car') {
    this.env = env;
    this.kind = kind;
    this.specs = kind === 'kart' ? KART : CAR;
    this.roof = new RoofRide(env.roofs, this.specs);
    this.motion = new StepMotion<Vehicle>(this);
  }

  /** Puts the car at rest on the ground at (x, z), facing `yaw`. */
  place(x: number, z: number, yaw: number, nearY = Infinity, level?: Level): void {
    this.level = level;
    this.grounded = true;
    this.position.set(x, 0, z);
    this.yaw = yaw;
    this.vx = this.vz = this.vy = 0;
    this.steer = 0;
    this.boost = undefined;
    this.takeOff.reset();
    this.slide.reset();
    const bare = this.wheelGround(nearY === Infinity ? 1e5 : nearY);
    const g = this.roof.place(this, nearY, bare?.height) ?? bare;
    this.position.y = g?.height ?? (Number.isFinite(nearY) ? nearY : 0);
    this.pitch = g?.pitch ?? 0;
    this.roll = g?.roll ?? 0;
    this.surface = this.surfaceHere();
    this.motion.reset();
  }

  /** A roof grips like a paved road. */
  private surfaceHere(): Surface {
    return this.roof.carried ? 'paved' : this.env.surfaceAt(this.position.x, this.position.z, this.raceRules);
  }

  get drawn(): Vehicle {
    return this.motion.drawn;
  }

  get drawnLag(): number {
    return this.motion.lag;
  }

  get pendingTime(): number {
    return this.motion.pending;
  }

  /** Speeds the car up along its heading to `target` m/s within `seconds` (a ramp's boost). */
  startBoost(target: number, seconds: number): void {
    const gain = target - this.speed;
    if (gain <= 0) return;
    this.boost = { target, rate: gain / Math.max(seconds, 1e-3), left: seconds + 0.25 };
  }

  jump(up: (gravity: number) => number): void {
    this.grounded = false;
    this.vy = up(CAR.gravity);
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
  snug = false;

  get topSpeed(): number {
    return this.specs.surfaces.paved.topSpeed * this.topSpeedScale;
  }

  /** Advances by `dt` seconds of frame time in fixed steps; returns the number of steps taken. */
  update(dt: number, input: VehicleInput): number {
    return this.motion.run(dt, stepParts(this.topSpeedScale, this.speed), (part) => {
      this.fixedStep(part, input);
      this.onStep?.(part);
    });
  }

  private fixedStep(dt: number, input: VehicleInput): void {
    const S = this.specs;
    const p = this.position;
    this.roof.comeFree(this, input.throttle, input.steer, dt);
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    const rx = Math.cos(this.yaw);
    const rz = -Math.sin(this.yaw);
    let vf = this.vx * fx + this.vz * fz;
    let vr = this.vx * rx + this.vz * rz;
    const surface = (this.surface = this.surfaceHere());
    const s = this.raceRules ? S.raceSurfaces[surface] : onSlope(S.openSurfaces[surface], S.surfaces[surface], steepness(this.pitch, this.roll));
    const throttle = this.slide.step(this, Math.max(-1, Math.min(1, input.throttle)), vf, dt, slides(this));
    this.airTime = this.grounded ? 0 : this.airTime + dt;

    // steering: the lock shrinks with speed; the wheels turn at a limited rate
    const lock = S.maxSteer / (1 + Math.abs(vf) / S.steerFade);
    const want = Math.max(-1, Math.min(1, input.steer)) * lock;
    this.steer += Math.max(-S.steerRate * dt, Math.min(S.steerRate * dt, want - this.steer));

    this.braking = input.handbrake || (throttle < 0 && vf > 0.5) || (throttle > 0 && vf < -0.5);
    const top = s.topSpeed * this.topSpeedScale;
    if (this.grounded) {
      // longitudinal
      let a = 0;
      if (throttle > 0 && vf >= -0.5) a += S.engine * throttle * Math.max(0, 1 - (vf / top) ** 2);
      else if (throttle < 0 && vf <= 0.5) a += S.engine * 0.6 * throttle * Math.max(0, 1 - (vf / S.reverseTop) ** 2);
      // over the surface's top speed (e.g. leaving the road fast in a race) the ground slows the car hard
      // (not while a boost lifts it over that speed)
      const hardOver = s.hardOver === undefined ? top : s.hardOver * this.topSpeedScale;
      let resist = s.rolling + (S.drag / this.topSpeedScale ** 2) * vf * vf + (this.boost ? 0 : Math.max(0, Math.min(4, (Math.abs(vf) - hardOver) * 0.5)));
      if (this.braking && !input.handbrake) resist += S.brake * Math.min(1, s.grip + 0.25) * Math.abs(throttle);
      if (input.handbrake) resist += S.handbrake * s.grip;
      // without throttle a crawling car comes to rest instead of creeping (an automatic's hold)
      if (throttle === 0 && Math.abs(vf) < 1) resist += 3;
      a -= CAR.gravity * Math.sin(this.pitch);
      vf += a * dt;
      // resistances slow the car down but never reverse it
      const slow = resist * dt;
      vf = Math.abs(vf) <= slow ? 0 : vf - Math.sign(vf) * slow;

      // yaw: bicycle model, capped by the grip (understeer)
      const maxRate = (s.grip * CAR.gravity * S.cornering) / Math.max(1, Math.abs(vf));
      let yawRate: number;
      if (S.drift) {
        const share = Math.max(-1, Math.min(1, this.steer / lock));
        const most = Math.min(maxRate, (Math.abs(vf) / S.wheelbase) * Math.tan(lock));
        yawRate = -Math.sign(vf) * share * most;
      } else {
        yawRate = (-vf / S.wheelbase) * Math.tan(this.steer);
        yawRate = Math.max(-maxRate, Math.min(maxRate, yawRate));
      }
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
      const hold = s.grip * (input.handbrake ? S.handbrakeHold : S.hold);
      if (S.drift) [vf, vr] = drift(S.drift, vf, vr, hold, dt);
      else vr *= Math.exp(-hold * dt);
      this.wheelSpin += (vf / S.wheelRadius) * dt;
    } else {
      const k = Math.exp(-S.drag * Math.hypot(vf, vr) * dt);
      vf *= k;
      vr *= k;
      vf = airSpeed(vf, throttle, S.engine, S.surfaces.paved.topSpeed * this.topSpeedScale, dt);
      // steering turns the car and its flight together (the velocity below is rebuilt along the new heading)
      this.yaw -= Math.max(-1, Math.min(1, input.steer)) * S.airYaw * dt;
      this.wheelSpin += (vf / S.wheelRadius) * dt;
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
    collideBody(this, this.env, ox, oz, this.bottom, this.top, S, S.bodyCircles, 0.15, this.roof.rise, slides(this) ? this.slide : undefined, dt);

    this.level = this.env.levelAt?.(p.x, p.z, p.y, this.level, !this.grounded);
    const g = this.wheelGround(p.y);
    if (!g) {
      // the edge of the world: stay inside
      p.x = ox;
      p.z = oz;
      this.vx = this.vz = 0;
      return;
    }
    const roof = this.roof.step(this, dt, g.height);
    this.vertical(dt, roof ?? g, roof);
    this.roof.carried = !!roof && this.grounded;
  }

  /** Mean height, pitch and roll of the ground under the four wheels, for the vehicle at (x, z). */
  private wheelGround(nearY: number, x = this.position.x, z = this.position.z): { height: number; pitch: number; roll: number } | undefined {
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    const rx = Math.cos(this.yaw);
    const rz = -Math.sin(this.yaw);
    const { wheelbase, track, bumps } = this.specs;
    const hl = wheelbase / 2;
    const ht = track / 2;
    const uneven = bumps?.[this.surface] ?? 0;
    const at = (f: number, r: number) => {
      const wx = x + fx * f + rx * r;
      const wz = z + fz * f + rz * r;
      const g = groundUnder(this.env, this, nearY, wx, wz, x, z);
      return uneven && g !== undefined ? g + uneven * unevenness(wx, wz) : g;
    };
    const fl = at(hl, -ht);
    const fr = at(hl, ht);
    const rl = at(-hl, -ht);
    const rr = at(-hl, ht);
    if (fl === undefined || fr === undefined || rl === undefined || rr === undefined) return undefined;
    return {
      height: (fl + fr + rl + rr) / 4,
      pitch: Math.atan2((fl + fr - rl - rr) / 2, wheelbase),
      roll: Math.atan2((fl + rl - fr - rr) / 2, track),
    };
  }

  private vertical(dt: number, g: { height: number; pitch: number; roll: number }, roof: RoofGround | undefined): void {
    const p = this.position;
    const groundIn = (t: number, y: number) => this.roof.heightAt(p.x + this.vx * t, y, p.z + this.vz * t) ?? this.wheelGround(y, p.x + this.vx * t, p.z + this.vz * t)?.height;
    if (this.grounded) {
      const vy = this.roof.carried
        ? this.roof.leaves(this, this.takeOff, g.height, dt, CAR.gravity, groundIn)
        : this.raceRules
        ? // the ground falls away faster than the wheels can follow
          (g.height - p.y) / dt < this.vy - (CAR.gravity + this.specs.suspension) * dt && g.height < p.y - 0.02
          ? this.vy
          : undefined
        : this.takeOff.leaves(p.y, Math.hypot(this.vx, this.vz), g.height, dt, CAR.gravity, groundIn);
      if (vy !== undefined) {
        // airborne
        this.grounded = false;
        this.vy = vy;
        this.vy -= CAR.gravity * dt;
        p.y += this.vy * dt;
      } else {
        this.vy = roof ? this.roof.follow(this, roof, dt) : groundFollow(g.height - p.y, dt, this.speed, this.vy);
        p.y = g.height;
        this.takeOff.follow(this.vy, Math.hypot(this.vx, this.vz), dt);
        this.settle(dt, g, this.snug ? 100 : 15);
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
      this.takeOff.reset();
      this.roof.land();
      this.settle(dt, g, 25);
      if (landsTooFast(this.airTime, this.vx, this.vz, this.topSpeed)) {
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

/** The speeds ahead and to the side after `dt` s of a soft slide: the tyres turn most of the sideways movement into speed ahead. */
function drift(d: Drift, vf: number, vr: number, hold: number, dt: number): [number, number] {
  const slow = d.from / Math.max(1, Math.abs(vf));
  const sideways = vr * vr;
  vr *= Math.exp(-hold * (1 + slow * slow) * dt);
  const forward = vf < 0 ? -1 : 1;
  vf = forward * Math.sqrt(vf * vf + d.keep * (sideways - vr * vr));
  const speed = Math.hypot(vf, vr);
  const most = Math.sin(d.most) * speed;
  if (Math.abs(vr) <= most) return [vf, vr];
  return [forward * Math.cos(d.most) * speed, Math.sign(vr) * most];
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

/** Walls that push a body further than this in one step stand too close together for it, or pushed it through one of them, m. */
const WEDGED = 0.3;

/** The ground under the point (wx, wz) of a vehicle at (x, z) with its wheels near `nearY`; a wheel over the railing of a path's bridge stands on the deck. */
export function groundUnder(env: VehicleEnv, v: Pick<DriveVehicle, 'position' | 'level' | 'grounded'>, nearY: number, wx: number, wz: number, x = v.position.x, z = v.position.z): number | undefined {
  // (who has fallen looks for the ground from 1 m over themselves)
  const y = Math.abs(nearY - v.position.y) <= 1.001 ? v.position.y : nearY;
  const on = env.pathWheel?.(x, y, z, wx, wz);
  return env.groundAt(on?.x ?? wx, on?.z ?? wz, nearY, v.level, !v.grounded);
}

/** Whether a vehicle slides along what it hits (wall-slide.ts). */
export const slides = (v: Pick<DriveVehicle, 'raceRules'>): boolean => v.raceRules || SLIDE.freeDriving;

/** Resolve the vehicle's overlapping body circles each fixed substep, before sampling wheels.
 * `rise`: how much the roof under the vehicle rises to a circle, which is lifted by it.
 * `along`: it slides along what it hits.
 * `dt`: how long this substep is, s.
 * Returns the normal impact speed for the rider's crash check. */
export function collideBody(
  vehicle: DriveVehicle, env: VehicleEnv, ox: number, oz: number, bottom: Vector3, top: Vector3,
  body: { bodyLow: number; bodyRadius: number }, offsets: readonly number[], bounce: number,
  rise?: (x: number, y: number, z: number) => number,
  along?: WallSlide,
  dt = 1 / 120,
): number {
  vehicle.hit = false;
  const world = env.obstacles;
  if (!world && !env.railPush && !env.pathHold) return 0;
  const p = vehicle.position;
  let pushed = 0;
  let nx = 0;
  let nz = 0;
  // the railings of a path's bridge come first, and have the last word after each push of something else
  let [hx, hz] = [ox, oz];
  const hold = (time: number) => {
    const held = env.pathHold?.(hx, hz, p.x, p.y, p.z, { yaw: vehicle.yaw, radius: body.bodyRadius, reach: Math.max(...offsets) }, time);
    if (held) {
      p.x += held.x;
      p.z += held.z;
      nx += held.x;
      nz += held.z;
      pushed += Math.hypot(held.x, held.z);
      vehicle.yaw += held.turn;
    }
    [hx, hz] = [p.x, p.z];
  };
  hold(dt);
  const fx = -Math.sin(vehicle.yaw);
  const fz = -Math.cos(vehicle.yaw);
  let obstacleHit = false;
  const [mx, mz] = [p.x, p.z];
  for (let iter = 0; iter < 3; iter++) {
    let moved = false;
    for (const off of offsets) {
      const cx = p.x + fx * off;
      const cz = p.z + fz * off;
      top.set(cx, p.y + (rise?.(cx, p.y, cz) ?? 0) + body.bodyLow + body.bodyRadius, cz);
      bottom.set(cx, top.y - 0.01, cz);
      const rail = env.railPush?.(cx, p.y, cz, body.bodyRadius, iter === 0 ? p.x - ox : 0, iter === 0 ? p.z - oz : 0);
      const push = rail ?? world?.pushOut(bottom, top, body.bodyRadius);
      if (!push) continue;
      if (!rail) obstacleHit = true;
      p.x += push.x;
      p.z += push.z;
      nx += push.x;
      nz += push.z;
      pushed += Math.hypot(push.x, push.z);
      moved = true;
    }
    if (!moved) break;
    hold(0);
  }
  const len = Math.hypot(nx, nz);
  if (pushed < 1e-9) return 0;
  vehicle.hit = true;
  const low = p.y + (rise?.(p.x, p.y, p.z) ?? 0) + body.bodyLow;
  const wallTo = (x: number, z: number, tx: number, tz: number) => !!world?.blocks?.(bottom.set(x, low, z), top.set(tx, low, tz));
  /** Walls (no trunks) on both sides, nearer than the body is wide. */
  const between = (dx: number, dz: number) => wallTo(mx, mz, mx + dx, mz + dz) && wallTo(mx, mz, mx - dx, mz - dz);
  const r = body.bodyRadius;
  if (obstacleHit && pushed > WEDGED && ((len < pushed / 2 && (between(-fz * r, fx * r) || between(fx * r, fz * r))) || wallTo(ox, oz, p.x, p.z))) {
    // two walls closer than the body push it to and fro, or through one of them: it moves on between them, never through
    [p.x, p.z] = [mx, mz];
    if (wallTo(ox, oz, mx, mz)) {
      [p.x, p.z] = [ox, oz];
      vehicle.vx = vehicle.vz = 0;
    }
    return 0;
  }
  if (len < 1e-9) return 0;
  nx /= len;
  nz /= len;
  const vn = vehicle.vx * nx + vehicle.vz * nz;
  if (vn >= 0) return 0;
  if (along) {
    along.hit(vehicle, nx, nz, vn, bounce);
    return -vn;
  }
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

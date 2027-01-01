/**
 * The motorbike of the driving mode (its looks are in bike-model.ts): a pure arcade model with no
 * rendering, stepped at the car's fixed rate (vehicle.ts) and used through
 * the same `DriveVehicle` interface, so the driving mode, races, ramps,
 * ghosts and the HUD work with either.
 *
 * - Single track: the bicycle model of the car with a shorter wheelbase, more
 *   lock and a higher grip cap (the bike leans), so it turns tighter. The
 *   visual lean (`roll`) follows the cornering: atan(v · yaw rate / g).
 * - Quicker acceleration, a lower top speed (about 100 km/h on paved roads,
 *   scaled by `topSpeedScale`), in races more grip off the road than the car.
 * - Lighter: the springs add a little to the take-off off a lip, and gravity
 *   in the air is a bit lower (an arcade float), so it flies further. When it
 *   takes off is one rule with the car (take-off.ts); in a race (`raceRules`)
 *   the suspension follows less of a falling ground than the car's.
 * - Wheelie: `wheelie` is the angle of the bike over the ground, pivoting
 *   about the rear contact (negative: a stoppie about the front). Leaning
 *   back with throttle sets a target angle (more of both, higher; less as
 *   the speed rises), which a damped spring follows. Past the balance point
 *   gravity pulls it over: held there it loops out (a crash). Releasing lets
 *   it fall back; braking brings it down. Steering on one wheel is weak.
 *   Leaning forward while braking hard lifts the rear (a stoppie).
 * - Air: leaning back or forward pitches the bike, steering turns and leans
 *   it a little, braking slows it and the throttle speeds it up under its top
 *   speed (vehicle.ts `AIR`). Landing too nose-down, too far back, sideways or leaned over,
 *   or a jump far over the top speed, is a crash; a good landing keeps the speed (on the rear wheel it lands in
 *   a wheelie).
 * - Crash (loop-out, stoppie over the bars, bad landing, a wall at speed): the
 *   rider is thrown, the bike slides and falls on its side; after
 *   `BIKE.crash.time` it is put back upright (`onRecover`, else in place).
 *   Slow knocks into walls just stop it, as for the car.
 *
 * Frame and signs as the car's (vehicle.ts): x east, y up, z south; forward
 * (−sin yaw, −cos yaw); pitch nose up positive; roll left side up positive.
 */
import { Euler, Vector3 } from 'three';
import type { Level } from './roadnet.ts';
import { onSlope, openGround, raceGround, steepness } from './car-specs.ts';
import { RoofRide, type RoofGround } from './roofs.ts';
import { StepMotion, wrapAngle } from './step-motion.ts';
import { TakeOff } from './take-off.ts';
import { airSpeed, CAR, collideBody, underRoof, landsTooFast, slides, stepParts, type DriveVehicle, type Surface, type SurfaceGrip, type VehicleEnv, type VehicleInput, type VehiclePose } from './vehicle.ts';
import { SLIDE, WallSlide } from './wall-slide.ts';

/** The bike on each surface as slow as it can be (car-specs.ts `SURFACES`): lower top speeds than the car on roads, more grip off them. */
export const BIKE_SURFACES: Readonly<Record<Surface, SurfaceGrip>> = {
  paved: { topSpeed: 29, grip: 1, rolling: 0.2 },
  track: { topSpeed: 25, grip: 0.92, rolling: 0.4 },
  path: { topSpeed: 22, grip: 0.88, rolling: 0.55 },
  off: { topSpeed: 20, grip: 0.82, rolling: 0.7 },
};

/** In races it is fast on tracks and paths too, outside them on every ground. */
const RACE_SURFACES = raceGround(BIKE_SURFACES);
const OPEN_SURFACES = openGround(BIKE_SURFACES);

/** The run over which the bike measures how steeply the ground rises at a wheel, m. */
const STEEP_BASE = 0.25;

export const BIKE = {
  wheelbase: 1.48,
  length: 2.2,
  width: 0.85,
  wheelRadius: 0.36,
  /** Steering lock at a standstill, rad; halved at `steerFade` m/s. */
  maxSteer: 0.7,
  steerFade: 8,
  steerRate: 4,
  engine: 9,
  reverseTop: 3,
  brake: 11,
  handbrake: 5.5,
  drag: 0.0006,
  /** Gravity in the air, m/s² (an arcade float; the car falls with 9.81). */
  airGravity: 8.3,
  /** In a race: extra downward acceleration the suspension follows before the bike leaves the ground (the car: 8). */
  suspension: 4,
  /** The springs' rebound: the upward speed off a lip is multiplied by this. */
  pop: 1.1,
  /**
   * The arcade kick in a race: the suspension keeps the fastest upward speed the ground gave it, losing this much a
   * second (m/s²), and a take-off at a crest leaves with what is left of it, so a bike ridden fast up a
   * bank or over a hump flies off the top instead of tipping over it.
   */
  kickDecay: 20,
  /** Steepest rise the bike rides up as a slope (rise over run, about 72°): banks beside roads launch it, walls and kerbs do not. */
  stepGrade: 3,
  /** The most the bike leans in a corner, rad (about 49°), and how fast it gets there, 1/s. */
  maxLean: 0.85,
  leanRate: 7,
  /** Collision spheres: radius and the lowest point above the wheels' contact, m; offsets along the bike. */
  bodyRadius: 0.45,
  bodyLow: 0.45,
  bodyCircles: [-0.5, 0.5],
  wheelie: {
    /** The target angle with full throttle and full lean back at a standstill, rad (past the balance point: held fully, a slow wheelie loops out). */
    reach: 1.2,
    /** Past this angle gravity pulls the bike over, rad (about 49°). */
    balance: 0.85,
    /** At this angle the bike loops out, rad (about 74°). */
    loopOut: 1.3,
    spring: 14,
    damping: 5,
    /** How hard gravity pulls past the balance point, 1/s². */
    over: 40,
    /** The share of the steering left on the rear wheel. */
    steerKeep: 0.15,
    /** Stoppie: the target angle with full front brake and full lean forward, rad; past `stoppieBalance` it goes over; at `stoppieLimit` the rider is thrown. */
    stoppieReach: 0.65,
    stoppieBalance: 0.5,
    stoppieLimit: 0.75,
    /** The wheelie counter counts above this angle, rad. */
    counts: 0.1,
  },
  air: {
    /** Pitch acceleration at full lean, rad/s², its damping, 1/s, and the yaw rate at full steer, rad/s. */
    pitch: 5.5,
    damping: 1.4,
    yaw: 1.1,
    /** Without lean the bike settles towards its flight path (1/s²), held between this far nose-down and nose-up, rad (so let go it lands on both wheels or the rear). */
    settle: 3,
    settleDown: 0,
    settleUp: 0.5,
  },
  /** Landing limits: nose down below the ground, nose up over it, sideways to the travel, leaned over (rad). */
  landing: { noseDown: 0.4, tail: 1.0, side: 0.6, roll: 0.75 },
  crash: {
    /** Seconds until the bike is put back upright. */
    time: 2.2,
    /** Speed into a wall that throws the rider, m/s (about 25 km/h). */
    wallSpeed: 7,
    /** How fast the fallen bike slides to a stop, m/s². */
    slide: 6,
  },
} as const;

/** The bike's built-in top speed on paved roads, km/h (`topSpeedScale` 1). */
export { BIKE_TOP_SPEED_KMH as BIKE_TOP_SPEED } from './settings.ts';

export type CrashCause = 'loop' | 'endo' | 'landing' | 'fast' | 'wall';

export interface BikeCrash {
  /** Seconds since the crash. */
  t: number;
  cause: CrashCause;
  /** The side the bike falls to: 1 right, −1 left. */
  side: 1 | -1;
  /** The thrown rider: position, velocity and tumble angle. */
  rider: { x: number; y: number; z: number; vx: number; vy: number; vz: number; spin: number };
}

/** A wheelie's time (s) and distance (m). */
export interface WheelieRun {
  time: number;
  distance: number;
}

/** What the model of the motorbike shows (bike-model.ts `sync`). */
export type DrawnBike = Pick<Bike, 'position' | 'yaw' | 'pitch' | 'roll' | 'steer' | 'wheelSpin' | 'speed' | 'braking' | 'grounded' | 'wheelie' | 'groundPitch' | 'compress' | 'crash'>;

/** `Bike.pose` */
export function bikePose({ position: p, yaw, pitch, roll, grounded, wheelie, groundPitch: g, crash }: Omit<DrawnBike, 'steer' | 'wheelSpin' | 'braking' | 'compress' | 'speed'>): VehiclePose {
  const out = { x: p.x, y: p.y, z: p.z, yaw, pitch, roll };
  if (grounded && wheelie !== 0) {
    const h = (BIKE.wheelbase / 2) * (wheelie > 0 ? 1 : -1);
    const t = g + wheelie;
    const dz = h * (Math.cos(g) - Math.cos(t));
    out.y += h * (Math.sin(t) - Math.sin(g));
    out.x += dz * Math.sin(yaw);
    out.z += dz * Math.cos(yaw);
  }
  if (crash) out.y += 0.3 * Math.abs(Math.sin(roll));
  return out;
}

export class Bike implements DriveVehicle {
  readonly kind = 'bike' as const;
  readonly position = new Vector3();
  yaw = 0;
  vx = 0;
  vz = 0;
  vy = 0;
  /** The body's pitch: the ground's plus the wheelie on the ground, its own in the air. */
  pitch = 0;
  /** The lean, left side up positive (leaning right). */
  roll = 0;
  steer = 0;
  wheelSpin = 0;
  grounded = true;
  level: Level | undefined;
  /** The upward speed the suspension holds for a take-off (see BIKE.kickDecay), m/s. */
  private kick = 0;
  braking = false;
  surface: Surface = 'paved';
  hit = false;
  /** Seconds in the air so far (0 on the ground). */
  airTime = 0;
  onStep: ((dt: number) => void) | undefined;
  boost: { target: number; rate: number; left: number } | undefined;
  topSpeedScale = 1;
  snug = false;
  raceRules = false;
  private readonly takeOff = new TakeOff();
  private readonly slide = new WallSlide();
  readonly roof: RoofRide;
  /** The ground's pitch under the wheels (smoothed), rad. */
  groundPitch = 0;
  /** How much the ground rises across the bike (smoothed), rad: read off the road outside races only, where steep ground holds it back. */
  private groundTilt = 0;
  /** Angle over the ground: positive a wheelie (about the rear contact), negative a stoppie (about the front), rad. */
  wheelie = 0;
  wheelieRate = 0;
  /** Pitch rate in the air, rad/s. */
  pitchRate = 0;
  /** Fork and shock compression for the model, 0…1 (set on landing, springs back). */
  compress = 0;
  /** The crash in progress. */
  crash: BikeCrash | undefined;
  /** The wheelie in progress, the last one and the best of this session. */
  wheelieRun: WheelieRun = { time: 0, distance: 0 };
  lastWheelie: WheelieRun | undefined;
  bestWheelie: WheelieRun | undefined;
  /** The last landing: its angle to the ground (rad) and whether it was clean (tests and the HUD). */
  lastLanding: { rel: number; ok: boolean } | undefined;
  /** Called when the rider is thrown. */
  onCrash: ((cause: CrashCause) => void) | undefined;
  /** Called when a crash is over, to put the bike back (default: upright where it lies). */
  onRecover: (() => void) | undefined;
  private readonly env: VehicleEnv;
  private readonly motion: StepMotion<Bike>;
  private readonly bottom = new Vector3();
  private readonly top = new Vector3();

  constructor(env: VehicleEnv) {
    this.env = env;
    this.roof = new RoofRide(env.roofs, BIKE);
    this.motion = new StepMotion<Bike>(this, ['groundPitch', 'wheelie', 'compress']);
  }

  place(x: number, z: number, yaw: number, nearY = Infinity, level?: Level): void {
    this.level = level;
    this.grounded = true;
    this.position.set(x, 0, z);
    this.yaw = yaw;
    this.vx = this.vz = this.vy = this.kick = 0;
    this.steer = 0;
    this.boost = undefined;
    this.crash = undefined;
    this.takeOff.reset();
    this.slide.reset();
    this.groundTilt = 0;
    this.wheelie = this.wheelieRate = this.pitchRate = 0;
    this.roll = 0;
    this.compress = 0;
    this.wheelieRun = { time: 0, distance: 0 };
    const bare = this.wheelGround(nearY === Infinity ? 1e5 : nearY);
    const g = this.roof.place(this, nearY, bare?.height) ?? bare;
    this.position.y = g?.height ?? (Number.isFinite(nearY) ? nearY : 0);
    this.groundPitch = this.pitch = g?.pitch ?? 0;
    this.surface = this.surfaceHere();
    this.motion.reset();
  }

  /** A roof grips like a paved road. */
  private surfaceHere(): Surface {
    return this.roof.carried ? 'paved' : this.env.surfaceAt(this.position.x, this.position.z, this.raceRules);
  }

  get drawn(): Bike {
    const view = this.motion.drawn;
    const c = this.crash;
    const lag = this.motion.lag;
    // the thrown rider moves on its own: back along its way by the same time
    view.crash = c && { ...c, rider: { ...c.rider, x: c.rider.x - c.rider.vx * lag, y: c.rider.y - c.rider.vy * lag, z: c.rider.z - c.rider.vz * lag } };
    return view;
  }

  get drawnLag(): number {
    return this.motion.lag;
  }

  get pendingTime(): number {
    return this.motion.pending;
  }

  startBoost(target: number, seconds: number): void {
    const gain = target - this.speed;
    if (gain <= 0) return;
    this.boost = { target, rate: gain / Math.max(seconds, 1e-3), left: seconds + 0.25 };
  }

  get topSpeed(): number {
    return BIKE_SURFACES.paved.topSpeed * this.topSpeedScale;
  }

  jump(up: (gravity: number) => number): void {
    if (this.grounded) this.leaveGround();
    this.vy = up(BIKE.airGravity);
  }

  /** The body keeps its pitch and turn rate into the air. */
  private leaveGround(): void {
    this.grounded = false;
    this.kick = 0;
    this.pitchRate = this.wheelieRate;
    this.wheelie = this.wheelieRate = 0;
    this.endWheelie();
  }

  get speed(): number {
    return this.vx * -Math.sin(this.yaw) + this.vz * -Math.cos(this.yaw);
  }

  /** The model's root: on the ground at the middle of the wheelbase, moved so a wheelie pivots about the rear contact (a stoppie about the front), raised a little while lying on its side. */
  pose(): VehiclePose {
    return bikePose(this);
  }

  update(dt: number, input: VehicleInput): number {
    return this.motion.run(dt, stepParts(this.topSpeedScale, this.speed), (part) => {
      this.fixedStep(part, input);
      this.onStep?.(part);
    });
  }

  private fixedStep(dt: number, input: VehicleInput): void {
    if (this.crash) return this.crashStep(dt);
    const p = this.position;
    this.roof.comeFree(this, input.throttle, input.steer, dt);
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    const rx = Math.cos(this.yaw);
    const rz = -Math.sin(this.yaw);
    let vf = this.vx * fx + this.vz * fz;
    let vr = this.vx * rx + this.vz * rz;
    const surface = (this.surface = this.surfaceHere());
    const s = this.raceRules ? RACE_SURFACES[surface] : onSlope(OPEN_SURFACES[surface], BIKE_SURFACES[surface], steepness(this.groundPitch, this.groundTilt));
    const throttle = this.slide.step(this, Math.max(-1, Math.min(1, input.throttle)), vf, dt, slides(this));
    const steerIn = Math.max(-1, Math.min(1, input.steer));
    const lean = Math.max(-1, Math.min(1, input.lean ?? 0));
    const top = s.topSpeed * this.topSpeedScale;
    this.braking = input.handbrake || (throttle < 0 && vf > 0.5) || (throttle > 0 && vf < -0.5);
    this.compress = Math.max(0, this.compress - dt * 2.5);
    this.airTime = this.grounded ? 0 : this.airTime + dt;

    if (this.grounded) {
      // steering: the lock shrinks with speed, and almost goes on one wheel
      const lock = BIKE.maxSteer / (1 + Math.abs(vf) / BIKE.steerFade);
      const keep = 1 - (1 - BIKE.wheelie.steerKeep) * Math.min(1, Math.abs(this.wheelie) / 0.25);
      const want = steerIn * lock * keep;
      this.steer += Math.max(-BIKE.steerRate * dt, Math.min(BIKE.steerRate * dt, want - this.steer));

      let a = 0;
      if (throttle > 0 && vf >= -0.5) a += BIKE.engine * throttle * Math.max(0, 1 - (vf / top) ** 2);
      else if (throttle < 0 && vf <= 0.5) a += BIKE.engine * 0.4 * throttle * Math.max(0, 1 - (vf / BIKE.reverseTop) ** 2);
      const hardOver = s.hardOver === undefined ? top : s.hardOver * this.topSpeedScale;
      let resist = s.rolling + (BIKE.drag / this.topSpeedScale ** 2) * vf * vf + (this.boost ? 0 : Math.max(0, Math.min(4, (Math.abs(vf) - hardOver) * 0.5)));
      // the front brake bites harder with the weight forward
      if (this.braking && !input.handbrake) resist += BIKE.brake * Math.min(1, s.grip + 0.2) * Math.abs(throttle) * (1 + 0.3 * Math.max(0, -lean));
      if (input.handbrake) resist += BIKE.handbrake * s.grip;
      if (throttle === 0 && Math.abs(vf) < 1) resist += 3;
      a -= CAR.gravity * Math.sin(this.groundPitch);
      vf += a * dt;
      const slow = resist * dt;
      vf = Math.abs(vf) <= slow ? 0 : vf - Math.sign(vf) * slow;

      this.wheelieStep(dt, throttle, lean, vf, top);
      if (this.crash) return;

      // yaw: bicycle model, the cap set by how far the bike can lean
      let yawRate = (-vf / BIKE.wheelbase) * Math.tan(this.steer);
      const maxRate = (s.grip * CAR.gravity * Math.tan(BIKE.maxLean)) / Math.max(1, Math.abs(vf));
      yawRate = Math.max(-maxRate, Math.min(maxRate, yawRate));
      if (input.handbrake) yawRate *= 1.4;
      const wx = vf * fx + vr * rx;
      const wz = vf * fz + vr * rz;
      this.yaw += yawRate * dt;
      vf = wx * -Math.sin(this.yaw) + wz * -Math.cos(this.yaw);
      vr = wx * Math.cos(this.yaw) - wz * Math.sin(this.yaw);
      vr *= Math.exp(-s.grip * (input.handbrake ? 1.5 : 12) * dt);
      // lean into the corner
      const leanTo = Math.max(-BIKE.maxLean, Math.min(BIKE.maxLean, -Math.atan((vf * yawRate) / CAR.gravity)));
      this.roll += (leanTo - this.roll) * Math.min(1, dt * BIKE.leanRate);
      this.wheelSpin += (vf / BIKE.wheelRadius) * dt;
    } else {
      // in the air: the rider pitches the bike; steering turns it and its flight together (arcade air control, so it never lands sideways) and leans it a little
      const A = BIKE.air;
      // let go, the bike settles towards its flight path, never further nose-down than A.settleDown (a safe landing)
      const hs = Math.hypot(this.vx, this.vz);
      const settle = lean === 0 ? A.settle * (Math.max(-A.settleDown, Math.min(A.settleUp, Math.atan2(this.vy, Math.max(hs, 1)))) - this.pitch) : 0;
      this.pitchRate += (A.pitch * lean - A.damping * this.pitchRate + settle) * dt;
      this.pitch += this.pitchRate * dt;
      const k = Math.exp(-BIKE.drag * hs * dt);
      const wx = this.vx * k;
      const wz = this.vz * k;
      // the velocity in the bike's frame before it turns: it turns with the bike
      vf = wx * -Math.sin(this.yaw) + wz * -Math.cos(this.yaw);
      vr = wx * Math.cos(this.yaw) - wz * Math.sin(this.yaw);
      vf = airSpeed(vf, throttle, BIKE.engine, BIKE_SURFACES.paved.topSpeed * this.topSpeedScale, dt);
      this.yaw -= steerIn * A.yaw * dt;
      this.roll += (steerIn * 0.35 - this.roll) * Math.min(1, dt * 3);
      this.steer += (0 - this.steer) * Math.min(1, dt * 4);
      this.wheelSpin += (vf / BIKE.wheelRadius) * dt;
    }

    if (this.boost) {
      const b = this.boost;
      vf = Math.min(b.target, vf + b.rate * dt);
      b.left -= dt;
      if (vf >= b.target - 1e-6 || b.left <= 0) this.boost = undefined;
    }

    this.vx = vf * -Math.sin(this.yaw) + vr * Math.cos(this.yaw);
    this.vz = vf * -Math.cos(this.yaw) - vr * Math.sin(this.yaw);

    const ox = p.x;
    const oz = p.z;
    p.x += this.vx * dt;
    p.z += this.vz * dt;
    const fast = Math.hypot(this.vx, this.vz);
    const along = slides(this);
    const impact = collideBody(this, this.env, ox, oz, this.bottom, this.top, BIKE, BIKE.bodyCircles, 0.1, this.roof.rise, along ? this.slide : undefined);
    if (impact > BIKE.crash.wallSpeed && !(along && impact < fast * SLIDE.thrownFrom)) {
      this.startCrash('wall');
      return;
    }
    this.level = this.env.levelAt?.(p.x, p.z, p.y, this.level, !this.grounded);
    const g = this.wheelGround(p.y);
    if (!g) {
      p.x = ox;
      p.z = oz;
      this.vx = this.vz = 0;
      return;
    }
    const roof = this.roof.step(this, dt, g.height);
    this.vertical(dt, roof ? { ...roof, steep: 0 } : g, roof);
    this.roof.carried = !!roof && this.grounded;
  }

  /** The wheelie (or stoppie) angle: a damped spring towards what the rider asks for, gravity past the balance points. */
  private wheelieStep(dt: number, throttle: number, lean: number, vf: number, top: number): void {
    const W = BIKE.wheelie;
    const pull = Math.max(0, lean);
    const push = Math.max(0, -lean);
    // the rear wheel's drive lifts the front: less of it as the speed nears the top
    const drive = throttle > 0 && vf > -0.5 ? throttle * Math.max(0.3, 1 - (0.5 * Math.abs(vf)) / top) : 0;
    let target = W.reach * pull * drive;
    if (push > 0 && throttle < 0 && vf > 3) target = -W.stoppieReach * push * -throttle * Math.min(1, vf / 8);
    const th = this.wheelie;
    let a = W.spring * (target - th) - W.damping * this.wheelieRate;
    if (th > W.balance) a += W.over * (th - W.balance);
    if (th < -W.stoppieBalance) a -= W.over * (-th - W.stoppieBalance);
    // let go, the front drops (gravity); the rear brake brings it down harder
    if (th > 0 && pull === 0) a -= 6;
    if (throttle < 0 && th > 0) a -= 8 * -throttle;
    this.wheelieRate += a * dt;
    let next = th + this.wheelieRate * dt;
    // a wheel comes back to the ground
    if ((th >= 0 && next < 0 && target >= 0) || (th <= 0 && next > 0 && target <= 0)) {
      next = 0;
      if (Math.abs(this.wheelieRate) > 1.5) this.compress = Math.max(this.compress, Math.min(1, Math.abs(this.wheelieRate) / 6));
      this.wheelieRate = 0;
    }
    this.wheelie = next;
    this.pitch = this.groundPitch + next;
    if (next > W.loopOut) return this.startCrash('loop');
    if (next < -W.stoppieLimit) return this.startCrash('endo');
    // the wheelie counter
    if (next > W.counts) {
      this.wheelieRun.time += dt;
      this.wheelieRun.distance += Math.abs(vf) * dt;
    } else this.endWheelie();
  }

  private endWheelie(): void {
    const r = this.wheelieRun;
    if (r.time <= 0) return;
    if (r.time > 0.3) {
      this.lastWheelie = { ...r };
      if (!this.bestWheelie || r.distance > this.bestWheelie.distance) this.bestWheelie = { ...r };
    }
    this.wheelieRun = { time: 0, distance: 0 };
  }

  /**
   * Ground height and pitch under the two wheels, and how steeply the ground rises at either wheel in the
   * way the bike moves (rise over run over the last STEEP_BASE m): a step stands near-vertical there, a bank does not.
   */
  private wheelGround(nearY: number, x = this.position.x, z = this.position.z): { height: number; pitch: number; steep: number } | undefined {
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    const h = BIKE.wheelbase / 2;
    const front = this.env.groundAt(x + fx * h, z + fz * h, nearY, this.level, !this.grounded);
    const rear = this.env.groundAt(x - fx * h, z - fz * h, nearY, this.level, !this.grounded);
    if (front === undefined || rear === undefined) return undefined;
    const back = this.speed < 0 ? -STEEP_BASE : STEEP_BASE;
    const rise = (at: number, ground: number) => {
      const before = this.env.groundAt(x + fx * (at - back), z + fz * (at - back), nearY, this.level, !this.grounded);
      return before === undefined ? 0 : (ground - before) / STEEP_BASE;
    };
    const steep = Math.max(rise(h, front), rise(-h, rear));
    return { height: (front + rear) / 2, pitch: Math.atan2(front - rear, BIKE.wheelbase), steep };
  }

  /** How much the ground rises across the bike, rad; 0 on a paved road, which is never too steep. */
  private tiltNow(): number {
    if (this.surface === 'paved') return 0;
    const { x, y, z } = this.position;
    const [rx, rz] = [(Math.cos(this.yaw) * BIKE.wheelbase) / 2, (-Math.sin(this.yaw) * BIKE.wheelbase) / 2];
    const right = this.env.groundAt(x + rx, z + rz, y, this.level, false);
    const left = this.env.groundAt(x - rx, z - rz, y, this.level, false);
    return right === undefined || left === undefined ? 0 : Math.atan2(right - left, BIKE.wheelbase);
  }

  private vertical(dt: number, g: { height: number; pitch: number; steep: number }, roof: RoofGround | undefined): void {
    const p = this.position;
    const groundIn = (t: number, y: number) => this.roof.heightAt(p.x + this.vx * t, y, p.z + this.vz * t) ?? this.wheelGround(y, p.x + this.vx * t, p.z + this.vz * t)?.height;
    if (this.grounded) {
      const vy = this.roof.carried
        ? this.roof.leaves(this, this.takeOff, g.height, dt, BIKE.airGravity, groundIn)
        : this.raceRules
        ? (g.height - p.y) / dt < this.vy - (CAR.gravity + BIKE.suspension) * dt && g.height < p.y - 0.02
          ? Math.max(this.vy, this.kick)
          : undefined
        : this.takeOff.leaves(p.y, Math.hypot(this.vx, this.vz), g.height, dt, BIKE.airGravity, groundIn);
      if (vy !== undefined) {
        // off a crest or a lip
        this.leaveGround();
        this.vy = vy;
        if (this.vy > 0) this.vy *= BIKE.pop;
        this.vy -= BIKE.airGravity * dt;
        p.y += this.vy * dt;
      } else {
        // up a step (steeper than a slope at a wheel) the bike is put onto it and keeps its own vertical speed; up a slope or a bank it takes the ground's
        this.vy = roof ? this.roof.follow(this, roof, dt) : g.steep > BIKE.stepGrade ? Math.min(this.vy, 0) : Math.max(-30, Math.min(30, (g.height - p.y) / dt));
        this.kick = roof ? 0 : Math.max(this.vy, this.kick - BIKE.kickDecay * dt, 0);
        p.y = g.height;
        this.takeOff.follow(this.vy, Math.hypot(this.vx, this.vz), dt);
        this.groundPitch += (g.pitch - this.groundPitch) * Math.min(1, dt * (this.snug ? 100 : 20));
        this.pitch = this.groundPitch + this.wheelie;
        if (!this.raceRules) this.groundTilt += (this.tiltNow() - this.groundTilt) * Math.min(1, dt * 20);
        return;
      }
    } else {
      this.vy -= BIKE.airGravity * dt;
      p.y += this.vy * dt;
    }
    underRoof(this, this.env, g.height);
    if (p.y <= g.height) this.land(g);
  }

  /** Touch-down: clean on both wheels or the rear (a wheelie), else a crash. */
  private land(g: { height: number; pitch: number }): void {
    const p = this.position;
    const impact = -this.vy;
    p.y = g.height;
    this.vy = 0;
    this.grounded = true;
    this.takeOff.reset();
    this.roof.land();
    const L = BIKE.landing;
    const rel = wrapAngle(this.pitch - g.pitch);
    const speed = Math.hypot(this.vx, this.vz);
    const side = speed > 3 ? wrapAngle(Math.atan2(-this.vx, -this.vz) - this.yaw) : 0;
    const sideways = Math.min(Math.abs(side), Math.PI - Math.abs(side));
    const ok = rel > -L.noseDown && rel < L.tail && sideways < L.side && Math.abs(this.roll) < L.roll;
    this.lastLanding = { rel, ok };
    this.groundPitch = g.pitch;
    if (!ok || landsTooFast(this.airTime, this.vx, this.vz, this.topSpeed)) {
      this.wheelie = 0;
      this.startCrash(ok ? 'fast' : 'landing');
      return;
    }
    this.compress = Math.max(this.compress, Math.min(1, impact / 8));
    if (rel > 0.06) {
      this.wheelie = rel;
      this.wheelieRate = Math.min(this.pitchRate, 0.5);
    } else if (rel < -0.12) {
      // front first: a short stoppie that falls back
      this.wheelie = rel;
      this.wheelieRate = 0.5;
    } else {
      this.wheelie = 0;
      this.wheelieRate = 0;
    }
    this.pitchRate = 0;
    this.pitch = this.groundPitch + this.wheelie;
  }

  private startCrash(cause: CrashCause): void {
    const p = this.position;
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    // over the bars forwards; a loop-out drops the rider behind
    const ahead = cause === 'loop' ? -0.6 : 0.4;
    this.crash = {
      t: 0,
      cause,
      side: this.roll >= 0 ? 1 : -1,
      rider: { x: p.x + fx * ahead, y: p.y + 1.0, z: p.z + fz * ahead, vx: this.vx * (cause === 'loop' ? 0.5 : 0.85), vy: cause === 'wall' ? 2 : 3, vz: this.vz * (cause === 'loop' ? 0.5 : 0.85), spin: 0 },
    };
    this.endWheelie();
    this.wheelie = this.wheelieRate = this.pitchRate = 0;
    this.boost = undefined;
    this.braking = false;
    this.onCrash?.(cause);
  }

  /** The fallen bike slides to a stop on its side, the rider tumbles; after a moment it is put back. */
  private crashStep(dt: number): void {
    const c = this.crash!;
    const p = this.position;
    c.t += dt;
    const sp = Math.hypot(this.vx, this.vz);
    const slow = BIKE.crash.slide * dt;
    const k = sp <= slow ? 0 : (sp - slow) / sp;
    this.vx *= k;
    this.vz *= k;
    const ox = p.x;
    const oz = p.z;
    p.x += this.vx * dt;
    p.z += this.vz * dt;
    collideBody(this, this.env, ox, oz, this.bottom, this.top, BIKE, BIKE.bodyCircles, 0.1, this.roof.rise);
    this.level = this.env.levelAt?.(p.x, p.z, p.y, this.level, !this.grounded);
    const bare = this.wheelGround(p.y + 1);
    const roof = bare && this.roof.step(this, dt, bare.height);
    const g = roof ?? bare;
    // (over the edge it falls)
    if (this.roof.carried && !roof) this.grounded = false;
    if (!g) {
      p.x = ox;
      p.z = oz;
      this.vx = this.vz = 0;
    } else {
      if (this.grounded || p.y <= g.height) {
        p.y = g.height;
        this.vy = 0;
        this.grounded = true;
      } else {
        this.vy -= BIKE.airGravity * dt;
        p.y = Math.max(g.height, p.y + this.vy * dt);
      }
      this.groundPitch += (g.pitch - this.groundPitch) * Math.min(1, dt * 10);
      this.pitch += (g.pitch - this.pitch) * Math.min(1, dt * 8);
      this.roof.carried = !!roof && this.grounded;
    }
    this.roll += (c.side * 1.45 - this.roll) * Math.min(1, dt * 6);
    this.steer += (c.side * 0.5 - this.steer) * Math.min(1, dt * 4);
    this.wheelSpin += (sp / BIKE.wheelRadius) * dt * 0.5;
    // the rider: thrown, then sliding on the ground
    const r = c.rider;
    r.vy -= CAR.gravity * dt;
    r.x += r.vx * dt;
    r.y += r.vy * dt;
    r.z += r.vz * dt;
    // on the bike's level: in a low underpass the thrown rider is as high as the road over it
    const under = this.roof.heightAt(r.x, r.y, r.z) ?? this.env.groundAt(r.x, r.z, Math.min(r.y + 1, p.y + 0.5), this.level, this.level === 'tunnel');
    if (under !== undefined && r.y <= under) {
      r.y = under;
      r.vy = 0;
      const f = Math.exp(-3.5 * dt);
      r.vx *= f;
      r.vz *= f;
      // the tumble ends lying flat
      r.spin += (Math.round(r.spin / (2 * Math.PI)) * 2 * Math.PI - r.spin) * Math.min(1, dt * 8);
    } else r.spin += dt * 7;
    if (c.t >= BIKE.crash.time) {
      this.crash = undefined;
      if (this.onRecover) this.onRecover();
      else this.place(p.x, p.z, this.yaw, p.y + 0.3, this.level);
    }
  }
}

/** The chase camera for the bike: closer and lower than the car's. */
export const BIKE_CHASE = { distance: 5.2, height: 2.0, lookHeight: 1.05, follow: 6 } as const;

const eye = new Vector3();
const euler = new Euler(0, 0, 0, 'YXZ');

/** The first-person view over the bars: from the rider's head, half the wheelie's pitch, a quarter of the lean. */
export function barView(b: Bike, orbitYaw = 0, orbitPitch = 0): { x: number; y: number; z: number; yaw: number; pitch: number; roll: number } {
  const pose = b.pose();
  euler.set(pose.pitch, pose.yaw, -pose.roll);
  // a little behind the rider's head (hidden in this view), so the bars show at the bottom of the screen
  eye.set(0, 1.5, 0.12).applyEuler(euler);
  const pitch = b.grounded ? b.groundPitch + b.wheelie * 0.5 : b.pitch * 0.6;
  return { x: pose.x + eye.x, y: pose.y + eye.y, z: pose.z + eye.z, yaw: b.yaw + orbitYaw, pitch: pitch - 0.14 + orbitPitch, roll: b.roll * 0.25 };
}

/** The keyboard's lean: ramps towards the keys held (a wheelie builds up over about half a second) and drops back faster when they are let go. */
export function rampLean(current: number, want: number, dt: number): number {
  const rate = Math.abs(want) > Math.abs(current) && Math.sign(want) !== -Math.sign(current) ? 2.2 : 5;
  const step = rate * dt;
  return current + Math.max(-step, Math.min(step, want - current));
}

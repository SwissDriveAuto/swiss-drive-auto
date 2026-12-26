/**
 * The built-in car in numbers (pure, no three.js): its grip per surface, engine, brakes and top speeds. The driving
 * model (vehicle.ts), the settings and the estimate of a race (race-estimate.ts, which a server runs too) share them.
 */
import type { RoadSurface } from '../../tools/map/types.ts';

/** What the car drives on: a road or path surface, or open ground. */
export type Surface = RoadSurface | 'off';

export interface SurfaceGrip {
  /** Speed at which the engine force has faded to nothing, m/s. */
  topSpeed: number;
  /** Fraction of the paved grip: braking, cornering and the lateral hold. */
  grip: number;
  /** Rolling resistance, m/s². */
  rolling: number;
  /** Over this speed the ground slows the vehicle hard, m/s; undefined: over `topSpeed`. */
  hardOver?: number;
}

/**
 * The car on each surface as slow as it can be: this holds for paved roads everywhere, for open ground in races
 * (`raceGround`) and for very steep ground outside them (`openGround`, `onSlope`).
 */
export const SURFACES: Readonly<Record<Surface, SurfaceGrip>> = {
  paved: { topSpeed: 36, grip: 1, rolling: 0.15 },
  track: { topSpeed: 22, grip: 0.75, rolling: 0.5 },
  path: { topSpeed: 17, grip: 0.65, rolling: 0.7 },
  off: { topSpeed: 14, grip: 0.55, rolling: 1 },
};

/** Outside races (arcade): the top speed as a share of that on a paved road, the grip and the rolling resistance. */
const OPEN = {
  track: { share: 1, grip: 0.9, rolling: 0.2 },
  path: { share: 0.95, grip: 0.85, rolling: 0.25 },
  off: { share: 0.9, grip: 0.8, rolling: 0.3 },
} as const;

/**
 * The surfaces of a vehicle outside races, from its slow ones: no ground is slow there, so that a meadow is a
 * run-up to a jump, and none brakes a vehicle that comes from a road fast. Paved roads stay as they are.
 */
export function openGround(slow: Readonly<Record<Surface, SurfaceGrip>>): Readonly<Record<Surface, SurfaceGrip>> {
  const top = slow.paved.topSpeed;
  const open = (s: keyof typeof OPEN): SurfaceGrip => ({ topSpeed: top * OPEN[s].share, grip: Math.max(slow[s].grip, OPEN[s].grip), rolling: Math.min(slow[s].rolling, OPEN[s].rolling), hardOver: top });
  return { paved: slow.paved, track: open('track'), path: open('path'), off: open('off') };
}

/**
 * The surfaces of a vehicle in races, from its slow ones: tracks and paths have the top speed of a paved road, with the
 * grip and the rolling resistance of free driving, so a race can lead over them; only open ground is slow.
 */
export function raceGround(slow: Readonly<Record<Surface, SurfaceGrip>>): Readonly<Record<Surface, SurfaceGrip>> {
  const { track, path } = openGround(slow);
  const { topSpeed } = slow.paved;
  return { paved: slow.paved, track: { ...track, topSpeed }, path: { ...path, topSpeed }, off: slow.off };
}

/**
 * Open ground steeper than `from` holds a vehicle back outside races too, from `all` on exactly as in a race, rad (40 % and
 * 62 %): nobody drives up a cliff. Every vehicle can climb a little more than `all`, so the steepest climb is that of races.
 */
export const STEEP = { from: (22 * Math.PI) / 180, all: (32 * Math.PI) / 180 } as const;

/** How steep ground is that rises by `along` and `across` (rad) under a vehicle, whichever way it goes, rad. */
export const steepness = (along: number, across: number): number => Math.atan(Math.hypot(Math.tan(along), Math.tan(across)));

/** The ground `open` of free driving as it is where it is `steep` rad steep: on the way to the `slow` values there. */
export function onSlope(open: SurfaceGrip, slow: SurfaceGrip, steep: number): SurfaceGrip {
  const k = Math.min(1, (steep - STEEP.from) / (STEEP.all - STEEP.from));
  if (open === slow || !(k > 0)) return open;
  if (k === 1) return slow;
  const mix = (a: number, b: number) => a + (b - a) * k;
  return { topSpeed: mix(open.topSpeed, slow.topSpeed), grip: mix(open.grip, slow.grip), rolling: mix(open.rolling, slow.rolling), hardOver: mix(open.hardOver ?? open.topSpeed, slow.topSpeed) };
}

/** What the driving model of the car (vehicle.ts) needs to know of a vehicle on four wheels. */
export interface DriveSpecs {
  /** The slow ones (`SURFACES`), those in races (`raceGround`) and outside them (`openGround`). */
  surfaces: Readonly<Record<Surface, SurfaceGrip>>;
  raceSurfaces: Readonly<Record<Surface, SurfaceGrip>>;
  openSurfaces: Readonly<Record<Surface, SurfaceGrip>>;
  wheelbase: number;
  /** Distance between the left and right wheels, m. */
  track: number;
  wheelRadius: number;
  /** Steering lock at a standstill, rad; it shrinks with speed. */
  maxSteer: number;
  /** Speed at which the lock is halved, m/s. */
  steerFade: number;
  /** How fast the wheels turn to the wanted angle, rad/s. */
  steerRate: number;
  /** The most the tyres take in a curve on a paved road, × gravity: it sets the smallest radius at a speed. */
  cornering: number;
  /** How fast the tyres pull the movement onto the heading, 1/s: less is a larger slide. And that with the handbrake. */
  hold: number;
  handbrakeHold: number;
  /** The slide of a vehicle that drifts; undefined: the car's tyres. */
  drift?: Drift;
  /** How uneven the ground feels, m up and down; undefined: smooth. */
  bumps?: Readonly<Record<Surface, number>>;
  engine: number;
  reverseTop: number;
  brake: number;
  handbrake: number;
  /** Air drag coefficient, 1/m (acceleration = drag · v²). */
  drag: number;
  /** In a race: extra downward acceleration the suspension can follow before it leaves the ground, m/s². */
  suspension: number;
  /** Yaw rate at full steer in the air, rad/s. */
  airYaw: number;
  /** Collision spheres: radius, the lowest point they reach above the wheels' contact, and their places along the body, m. */
  bodyRadius: number;
  bodyLow: number;
  bodyCircles: readonly number[];
}

/**
 * A soft slide that starts by itself with speed and steering and ends when the wheel is straight. The steering is
 * a share of the most the tyres take at that speed, so a small turn of the wheel is a small curve at any speed.
 */
export interface Drift {
  /** Below this speed the tyres hold more than `hold`, m/s: no slide at walking pace. */
  from: number;
  /** The share of the sideways movement that the tyres turn into speed ahead; the rest is lost. */
  keep: number;
  /** The largest slip angle, rad, also with the handbrake: it never spins. */
  most: number;
}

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
  cornering: 0.95,
  hold: 10,
  handbrakeHold: 1.2,
  engine: 6.5,
  reverseTop: 8,
  brake: 9.5,
  handbrake: 5,
  /** Air drag coefficient, 1/m (acceleration = drag · v²). */
  drag: 0.0004,
  gravity: 9.81,
  /** In a race: extra downward acceleration the suspension can follow before the car leaves the ground, m/s². */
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
  bodyCircles: [-1.25, 0, 1.25],
  surfaces: SURFACES,
  raceSurfaces: raceGround(SURFACES),
  openSurfaces: openGround(SURFACES),
} as const satisfies DriveSpecs & Record<string, unknown>;

/** The go-kart on each surface as slow as it can be (as `SURFACES`): a little faster than the car on a paved road, slow off it. */
export const KART_SURFACES: Readonly<Record<Surface, SurfaceGrip>> = {
  paved: { topSpeed: 38, grip: 1, rolling: 0.2 },
  track: { topSpeed: 13, grip: 0.6, rolling: 1 },
  path: { topSpeed: 11, grip: 0.55, rolling: 1.2 },
  off: { topSpeed: 8, grip: 0.5, rolling: 1.6 },
};

/** The go-kart: light, quick, very direct at any speed, and its rear slides a little in a fast curve. */
export const KART = {
  wheelbase: 1.06,
  track: 1.16,
  length: 2,
  width: 1.4,
  wheelRadius: 0.14,
  maxSteer: 0.5,
  steerFade: 40,
  steerRate: 3,
  cornering: 2.8,
  hold: 4.5,
  handbrakeHold: 1.2,
  drift: { from: 14, keep: 0.9, most: 0.7 },
  bumps: { paved: 0, track: 0.015, path: 0.025, off: 0.035 },
  engine: 10,
  reverseTop: 5,
  brake: 11,
  handbrake: 5,
  drag: 0.0006,
  suspension: 8,
  airYaw: 1.1,
  bodyRadius: 0.7,
  bodyLow: 0.4,
  bodyCircles: [-0.3, 0.3],
  surfaces: KART_SURFACES,
  raceSurfaces: raceGround(KART_SURFACES),
  openSurfaces: openGround(KART_SURFACES),
} as const satisfies DriveSpecs & Record<string, unknown>;

/** The speed the built-in car reaches on paved roads, km/h. */
export const CAR_TOP_SPEED = 120;
/** The top speed of the car and of the motorbike on paved roads in races, km/h, whatever the top speed settings say (one class per vehicle, race-model.ts `RaceClass`). Changing it changes the times: raise `RACE_RULES_VERSION` (race-model.ts). */
export const RACE_TOP_SPEED_KMH = 300;
/** The speed the go-kart reaches on paved roads, km/h, in races too: it has no setting. */
export const KART_TOP_SPEED_KMH = 130;

/** The vehicles of the driving mode, of races, their results and ghosts. */
export type VehicleKind = 'car' | 'bike' | 'kart';

/**
 * What each vehicle can do in a race with its engine alone, on a flat paved road: the top speed, km/h, and the
 * acceleration from a standstill, m/s² (it fades out towards the top speed). A slope down and the boost of a ramp add to
 * both. For a server that refuses times nobody can drive.
 */
export const RACE_LIMITS: Readonly<Record<VehicleKind, { topSpeed: number; acceleration: number }>> = {
  car: { topSpeed: RACE_TOP_SPEED_KMH, acceleration: CAR.engine },
  bike: { topSpeed: RACE_TOP_SPEED_KMH, acceleration: 9 },
  kart: { topSpeed: KART_TOP_SPEED_KMH, acceleration: KART.engine },
};

export const isVehicleKind = (v: unknown): v is VehicleKind => typeof v === 'string' && Object.hasOwn(RACE_LIMITS, v);

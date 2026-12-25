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
}

export const SURFACES: Readonly<Record<Surface, SurfaceGrip>> = {
  paved: { topSpeed: 36, grip: 1, rolling: 0.15 },
  track: { topSpeed: 22, grip: 0.75, rolling: 0.5 },
  path: { topSpeed: 17, grip: 0.65, rolling: 0.7 },
  off: { topSpeed: 14, grip: 0.55, rolling: 1 },
};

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
} as const;

/** The speed the built-in car reaches on paved roads, km/h. */
export const CAR_TOP_SPEED = 120;
/** Both vehicles' top speed on paved roads in races, km/h, whatever the top speed settings say (one class per vehicle, race-model.ts `RaceClass`). Changing it changes the times: raise `RACE_RULES_VERSION` (race-model.ts). */
export const RACE_TOP_SPEED_KMH = 300;

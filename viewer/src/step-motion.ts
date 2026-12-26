/**
 * Fixed steps for the vehicles, and what is drawn between them (pure, shared by the car and the motorbike).
 *
 * The physics moves in whole steps of `CAR.step`; the rest of a frame's time waits for the next frame. A picture of the
 * last whole step would jump against an even movement by up to one step (0.7 m at 300 km/h). So the state before the last
 * step is kept, and `drawn` is the vehicle between that state and the one now, as far as the rest of the time goes: what
 * is drawn is up to one step (8 ms) behind the physics, and moves evenly.
 *
 * Only the picture uses `drawn` (the model, the camera, the lights). What counts reads the vehicle itself: gates,
 * times, collisions, the recorded ghost, saved places. `drawn` never changes the vehicle.
 */
import { Vector3 } from 'three';
import { CAR } from './car-specs.ts';

/** The same angle between −π and π. */
export const wrapAngle = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

interface Moving {
  readonly position: Vector3;
  yaw: number;
  pitch: number;
  roll: number;
}

const ANGLES = ['yaw', 'pitch', 'roll'] as const;
/** The numbers of both vehicles that change evenly from step to step. */
const NUMBERS = ['vx', 'vy', 'vz', 'steer', 'wheelSpin'] as const;

type State = Record<string, number>;

export class StepMotion<V extends Moving> {
  private readonly vehicle: V;
  private readonly numbers: readonly string[];
  /** Frame time that no step has used yet, s. */
  private rest = 0;
  /** Before the last step; the same as now after a placement. */
  private readonly before: State = {};
  private readonly beforeAt = new Vector3();
  /** Where the last step ended: the vehicle is somewhere else when somebody put it there. */
  private readonly endAt = new Vector3();
  private endYaw = 0;
  private stepped = false;
  /** The vehicle with its own values of what moves; all else is read from the vehicle. */
  private readonly view: V;

  /** `more`: further numbers of this vehicle that its model shows. */
  constructor(vehicle: V, more: readonly (keyof V & string)[] = []) {
    this.vehicle = vehicle;
    this.numbers = [...NUMBERS, ...more];
    this.view = Object.assign(Object.create(vehicle) as V, { position: new Vector3() });
    this.reset();
  }

  /** Runs the whole steps of `dt` s of frame time, each in `parts` equal parts; returns the number of steps. */
  run(dt: number, parts: number, part: (seconds: number) => void): number {
    this.rest += Math.min(dt, 0.25);
    let n = 0;
    while (this.rest >= CAR.step - 1e-9) {
      this.rest -= CAR.step;
      this.keep();
      this.stepped = true;
      for (let i = 0; i < parts; i++) part(CAR.step / parts);
      this.end();
      n++;
    }
    return n;
  }

  /** The vehicle was put somewhere: no movement from where it was, and no time left over. */
  reset(): void {
    this.rest = 0;
    this.settle();
  }

  /** The frame time that no step has used yet, s. */
  get pending(): number {
    return this.rest;
  }

  /** How far the picture is behind the physics, s. */
  get lag(): number {
    return CAR.step * (1 - this.share);
  }

  /** The vehicle as it is drawn now (the same object every time, not to be kept or changed). */
  get drawn(): V {
    const { vehicle: v, view, before, beforeAt } = this;
    // moved from outside since the last step
    if (!v.position.equals(this.endAt) || v.yaw !== this.endYaw) this.settle();
    const k = this.share;
    const from = v as unknown as State;
    const to = view as unknown as State;
    view.position.lerpVectors(beforeAt, v.position, k);
    for (const a of ANGLES) to[a] = before[a]! + wrapAngle(from[a]! - before[a]!) * k;
    for (const n of this.numbers) to[n] = before[n]! + (from[n]! - before[n]!) * k;
    return view;
  }

  /** The part of the last step that is drawn, 0–1 (all of it when there was none: the vehicle as it stands). */
  private get share(): number {
    if (!this.stepped) return 1;
    return Math.max(0, Math.min(1, this.rest / CAR.step));
  }

  private settle(): void {
    this.stepped = false;
    this.keep();
    this.end();
  }

  private keep(): void {
    const v = this.vehicle as unknown as State;
    this.beforeAt.copy(this.vehicle.position);
    for (const a of ANGLES) this.before[a] = v[a]!;
    for (const n of this.numbers) this.before[n] = v[n]!;
  }

  private end(): void {
    this.endAt.copy(this.vehicle.position);
    this.endYaw = this.vehicle.yaw;
  }
}

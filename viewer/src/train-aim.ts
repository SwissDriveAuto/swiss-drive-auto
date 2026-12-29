/**
 * Which train a person looks at, on foot or in the air, and which way it would go: the way in which they look along it.
 * One for each person, updated every frame: a few sums for each train, and nothing is made. A look at the walls between
 * the person and the train comes a few times a second only.
 */
import { Vector3 } from 'three';
import { TRAIN_HEIGHT, type Train } from './trains.ts';

/** How far away a train may be and how far beside it one may look (the tangent of the angle), standing and going: a train that goes is hard to keep in the middle. */
const STANDS = { reach: 40, beside: 0.12 } as const;
const GOES = { reach: 120, beside: 0.32 } as const;
/** The train in view is kept a little longer than another one is taken: it does not flicker at the edge. */
const KEEP = 1.25;
/** A car is this thick around its middle line, m. */
const BODY = 1.9;
/** The way it goes turns round only when one looks clearly the other way (the cosine of the angle to the train). */
const TURN = 0.12;
/** A train that waits this near, on foot and in the air, but is not looked at, m. */
const NEAR = { foot: 14, air: 40 } as const;
/** The walls are asked this often for a train, and for all trains together at most this often, s. */
const LOOK_AGAIN = 0.2;
const ASK_NEXT = 0.05;
/** A vehicle that was left stands in front of the train: a look at it is for the vehicle, m. */
const VEHICLE = { reach: 12, size: 1.6, middle: 0.7 } as const;

export interface AimHost {
  /** Nothing stands between two places. */
  clear(from: Vector3, to: Vector3): boolean;
  /** Whether a train has a way to go in a direction. */
  canGo(train: Train, dir: 1 | -1): boolean;
}

export class TrainAim {
  /** The train that the person looks at. */
  train: Train | undefined;
  /** The way it would go. */
  dir: 1 | -1 = 1;
  /** The place on it that is looked at. */
  readonly at = new Vector3();
  /** A train waits near, and is not looked at. */
  near = false;
  private readonly host: AimHost;
  private askedAt = -Infinity;
  /** What was found for each train, and when. */
  private readonly found = new WeakMap<Train, { at: number; clear: boolean }>();
  private readonly nearAt = new Vector3();

  constructor(host: AimHost) {
    this.host = host;
  }

  clear(): void {
    this.train = undefined;
    this.near = false;
  }

  /** `look`: a unit vector; `now` in s; `vehicle`: where the person left theirs. */
  update(trains: readonly Train[], eye: Vector3, look: Vector3, flies: boolean, now: number, vehicle?: { x: number; y: number; z: number }): void {
    let best: Train | undefined;
    let score = Infinity;
    let car = 0;
    let ahead = 0;
    let close: Train | undefined;
    let closeBy: number = flies ? NEAR.air : NEAR.foot;
    for (const t of trains) {
      const kept = t === this.train ? KEEP : 1;
      const { reach, beside } = t.moving ? GOES : STANDS;
      const first = t.cars[0]!;
      if (Math.abs(first.x - eye.x) + Math.abs(first.z - eye.z) > 1.5 * (t.model.length + reach * KEEP)) continue;
      for (let i = 0; i < t.cars.length; i++) {
        const c = t.cars[i]!;
        if (c.hidden) continue;
        const wx = eye.x - c.x;
        const wy = eye.y - c.y - TRAIN_HEIGHT / 2;
        const wz = eye.z - c.z;
        const f = c.dx * wx + c.dy * wy + c.dz * wz;
        if (!t.moving) {
          const s = clamp(f, c.half);
          const d = Math.hypot(wx - c.dx * s, wy - c.dy * s, wz - c.dz * s);
          if (d < closeBy) {
            closeBy = d;
            close = t;
            this.nearAt.set(c.x + c.dx * s, c.y + TRAIN_HEIGHT / 2 + c.dy * s, c.z + c.dz * s);
          }
        }
        // the nearest places of the line of sight and of the middle line of the car
        const b = look.x * c.dx + look.y * c.dy + look.z * c.dz;
        const e = look.x * wx + look.y * wy + look.z * wz;
        const flat = 1 - b * b;
        let s = flat > 1e-4 ? clamp((f - b * e) / flat, c.half) : Math.sign(b) * c.half;
        const along = Math.max(0, b * s - e);
        if (along < 0.5) continue;
        s = clamp(b * along + f, c.half);
        const off = Math.hypot(wx + look.x * along - c.dx * s, wy + look.y * along - c.dy * s, wz + look.z * along - c.dz * s);
        const away = Math.hypot(wx - c.dx * s, wy - c.dy * s, wz - c.dz * s);
        const miss = Math.max(0, off - BODY) / Math.max(along, 4);
        if (away > reach * kept || miss > beside * kept) continue;
        const value = (miss * 200 + away) / kept;
        if (value >= score) continue;
        score = value;
        best = t;
        car = i;
        ahead = along;
        this.at.set(c.x + c.dx * s, c.y + TRAIN_HEIGHT / 2 + c.dy * s, c.z + c.dz * s);
      }
    }
    if (best && vehicle && aheadOf(eye, look, vehicle) < ahead) best = close = undefined;
    const wanted = best ?? close;
    this.near = false;
    if (wanted) {
      let found = this.found.get(wanted);
      if (now < this.askedAt || (now - (found?.at ?? -Infinity) > LOOK_AGAIN && now - this.askedAt > ASK_NEXT)) {
        this.askedAt = now;
        if (!found) this.found.set(wanted, (found = { at: now, clear: false }));
        found.at = now;
        found.clear = this.host.clear(eye, best ? this.at : this.nearAt);
      }
      // (an old answer is better than none until the next one)
      if (!found?.clear) best = undefined;
      else this.near = !best;
    }
    if (best) this.turn(best, car, look);
    this.train = best;
  }

  /** The way the train goes: that of the look, in plan. */
  private turn(t: Train, car: number, look: Vector3): void {
    const c = t.cars[car]!;
    const along = (look.x * c.dx + look.z * c.dz) / (Math.hypot(look.x, look.z) * Math.hypot(c.dx, c.dz) || 1);
    if (t !== this.train) this.dir = along < 0 ? -1 : 1;
    else if (along * this.dir < -TURN) this.dir = -this.dir as 1 | -1;
    if (!t.moving && !this.host.canGo(t, this.dir) && this.host.canGo(t, -this.dir as 1 | -1)) this.dir = -this.dir as 1 | -1;
  }
}

const clamp = (v: number, most: number): number => Math.max(-most, Math.min(most, v));

/** How far ahead a vehicle stands that one looks at, m; Infinity: not looked at. */
function aheadOf(eye: Vector3, look: Vector3, v: { x: number; y: number; z: number }): number {
  const x = v.x - eye.x;
  const y = v.y + VEHICLE.middle - eye.y;
  const z = v.z - eye.z;
  const along = x * look.x + y * look.y + z * look.z;
  if (along <= 0 || along > VEHICLE.reach) return Infinity;
  return Math.hypot(x - look.x * along, y - look.y * along, z - look.z * along) < VEHICLE.size ? along : Infinity;
}

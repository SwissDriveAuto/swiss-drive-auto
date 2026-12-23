/** Going with a train: the camera follows its front car, and the player gets off beside it. Pure: no three.js. */
import type { Place } from './rail-paths.ts';
import { placeOn, spanAt } from './rail-paths.ts';
import type { Train } from './trains.ts';

/** From the camera to the front car, how far it looks down and from which side at rest. */
const DISTANCE = 32;
const PITCH = 0.24;
const SIDE = 0.35;
/** The camera keeps this height over the ground, m (over a tunnel it follows on the hill). */
const CLEAR = 2.5;
/** Where one gets off: beside the front car, this far from its end and from the middle of the track, m. */
const DOOR = 4;
const BESIDE = 3.4;

export interface RidePose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
}

export class TrainRide {
  readonly train: Train;
  readonly terrain: (x: number, z: number) => number | undefined;
  /** How far the camera is lifted over the ground now, m. */
  private lift: number | undefined;
  private readonly at: Place = { x: 0, y: 0, z: 0, dx: 1, dz: 0, slope: 0 };

  constructor(train: Train, terrain: (x: number, z: number) => number | undefined) {
    this.train = train;
    this.terrain = terrain;
  }

  /** The camera of a frame; `yaw` and `pitch` turn it round the front car. */
  camera(dt: number, yaw: number, pitch: number): RidePose {
    const { train, at } = this;
    train.end(train.dir, at);
    const heading = Math.atan2(-at.dx * train.dir, -at.dz * train.dir) + SIDE + yaw;
    const down = Math.min(1.3, Math.max(0.05, PITCH - pitch));
    const flat = Math.cos(down) * DISTANCE;
    const x = at.x + Math.sin(heading) * flat;
    const z = at.z + Math.cos(heading) * flat;
    const y = at.y + 2.5 + Math.sin(down) * DISTANCE;
    const want = Math.max(0, (this.terrain(x, z) ?? -Infinity) + CLEAR - y);
    // up at once enough to stay out of the ground, down slowly
    this.lift = this.lift === undefined || want > this.lift ? want : want + (this.lift - want) * Math.exp(-1.2 * dt);
    // over a hill the camera looks on along the line, not down through the ground
    const look = this.lift > 15 ? 0.35 : down;
    return { x, y: y + this.lift, z, yaw: heading, pitch: -look };
  }

  /**
   * Where the player gets off: beside the front car. In a tunnel or on a bridge it is the nearest place outside along the
   * way of a train that stands, and undefined while it goes.
   */
  door(): { x: number; y: number; z: number; yaw: number } | undefined {
    const { train, at } = this;
    const { route, dir } = train;
    const front = train.s + dir * (train.model.length / 2);
    const open = (s: number): boolean => s >= 0 && s <= route.length && !spanAt(route.spans, s) && !spanAt(route.spans, s - dir * DOOR);
    let s = front;
    if (!open(s)) {
      if (train.moving) return undefined;
      for (let d = DOOR; d < route.length && !open(s); d += DOOR) s = open(front - dir * d) ? front - dir * d : front + dir * d;
      if (!open(s)) return undefined;
    }
    placeOn(route, s, at);
    const [dx, dz] = [at.dx * train.dir, at.dz * train.dir];
    const x = at.x - dx * DOOR - dz * BESIDE;
    const z = at.z - dz * DOOR + dx * BESIDE;
    return { x, y: this.terrain(x, z) ?? at.y, z, yaw: Math.atan2(-dx, -dz) };
  }
}

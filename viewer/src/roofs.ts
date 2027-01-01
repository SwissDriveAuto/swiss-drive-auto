/**
 * Roofs that carry a vehicle (pure, no rendering). The buildings are walls for whoever drives beside them. Only a vehicle
 * that comes from above, in the air, lands on a roof, and from then on the roof is its ground until its middle leaves it.
 *
 * The middle of the vehicle decides: one look straight down finds the surface under it, and the vehicle stands on the
 * plane of that surface. So a wheel over the edge, over a gap or in a chimney does not lift or drop it, and a step
 * costs one query. On the ground beside the buildings nothing is asked at all.
 *
 * A roof throws a vehicle only as a hill does: it drove up on the slope for a few metres (`ROOF.run`) and the roof ends or
 * turns down at the top. In every other case it stays on the roof as long as that goes on, and falls over the edge.
 */
import { Vector3 } from 'three';
import type { CollisionWorld } from './collider.ts';
import type { TakeOff } from './take-off.ts';

export const ROOF = {
  /** A roof goes on where it rises by at most this much in one step, m (at most 0.3 m of way: a slope of 60 degrees), or by as much as the body passes over. */
  up: 0.6,
  /** … or falls by at most this much; further down is another roof, onto which the vehicle falls. */
  down: 0.9,
  /** So much higher than the ground it must be, m: the floor of a building at the height of the street is no roof. */
  over: 0.5,
  /** In the air: how far below the wheels a roof is seen, m, so that the body is over it before the wheels touch it. */
  sight: 3,
  /** A surface this far beside the plane of the last step is a step (a seam between two roofs), m. */
  step: 0.2,
  /** So far a vehicle must have driven up on a roof before the top of it throws it, m; and how steep that must be, rise over run (5 degrees). */
  run: 2.5,
  slope: 0.087,
  /** Speed away from the building that a vehicle has at least when its middle leaves the roof, m/s: its tail must be out before it is below the edge. */
  slide: 3,
  /** A vehicle that cannot move on a roof (its nose at a wall below a steep slope, a corner) after so many seconds comes free, over so many metres, at this speed at most, m/s, pulled by so much more than its engine, m/s², and turns on the spot, rad/s. */
  free: { after: 1, way: 3, speed: 2.5, pull: 12, turn: 1.2 },
  /** How far around the middle the roof is looked for, to know where the building is, m. */
  around: 0.8,
} as const;

/** The plane of the roof under the middle of a vehicle: its height at (x, z), and its rise along x and z. */
interface RoofPlane {
  x: number;
  z: number;
  height: number;
  alongX: number;
  alongZ: number;
}

/** What a vehicle stands on or falls to: as its wheels find it on the ground. */
export interface RoofGround {
  height: number;
  pitch: number;
  roll: number;
  /** Not a slope but a step up: the vehicle is put onto it and is not thrown by it. */
  step: boolean;
}

/** The moving vehicle, as far as its roof needs it. */
interface Body {
  position: Vector3;
  yaw: number;
  vx: number;
  vz: number;
  vy: number;
  grounded: boolean;
}

const heightOn = (r: RoofPlane, x: number, z: number): number => r.height + r.alongX * (x - r.x) + r.alongZ * (z - r.z);

/** On the way over a roof one looks at it every so many metres; it goes on where it is at most so much higher or lower there, m, and over a gap between two houses that is not wider than so many steps. */
const WAY = { step: 0.5, reach: 0.8, gap: 1 } as const;

/** The height of the roof at `to` for who goes there straight from the place `from` on it; undefined: the roof ends before, or is another one there. */
export function alongRoof(roofs: Pick<CollisionWorld, 'groundAt'>, from: { x: number; y: number; z: number }, to: { x: number; z: number }): number | undefined {
  const n = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.z - from.z) / WAY.step));
  let y = from.y;
  let gap = 0;
  for (let i = 1; i <= n; i++) {
    const h = roofs.groundAt(from.x + ((to.x - from.x) * i) / n, from.z + ((to.z - from.z) * i) / n, y + WAY.reach, 2 * WAY.reach);
    gap = h === undefined ? gap + 1 : 0;
    if (gap > WAY.gap) return undefined;
    y = h ?? y;
  }
  return gap ? undefined : y;
}

/** One vehicle on the roofs. */
export class RoofRide {
  /** The vehicle stands on a roof. */
  carried = false;
  /** How far the vehicle has driven up on the roof, without a step or a flat part in between, m. */
  private run = 0;
  /** How long the driver has tried in vain to move, s; and what is left of the way that it is helped, m. */
  private tried = 0;
  private helped = 0;
  /** The roof of the last step ended here, or goes on lower by a step. */
  private ended = false;
  /** The roof under the middle at the last step: it carries the vehicle, or the vehicle is over it in the air. */
  private under: RoofPlane | undefined;
  private readonly normal = new Vector3();
  private readonly roofs: Pick<CollisionWorld, 'groundAt'> | undefined;
  /** How far above the wheels the body begins, m: a roof edge below it does not stop the body, so the roof takes the vehicle. */
  private readonly bodyLow: number;
  /** How far the body reaches from its middle, m. */
  private readonly front: number;
  private readonly side: number;

  constructor(roofs: Pick<CollisionWorld, 'groundAt'> | undefined, body: { bodyLow: number; bodyRadius: number; bodyCircles: readonly number[] }) {
    this.roofs = roofs;
    this.bodyLow = body.bodyLow;
    this.front = Math.max(...body.bodyCircles) + body.bodyRadius;
    this.side = body.bodyRadius;
  }

  /** The height of the roof under the vehicle, which stands on it or is close over it; undefined: there is none. */
  get height(): number | undefined {
    return this.under?.height;
  }

  /** The vehicle is put somewhere, at about height `y`: on the roof there, if it is over the `ground`. */
  place(v: Body, y: number, ground: number | undefined): RoofGround | undefined {
    this.under = Number.isFinite(y) && this.roofs ? this.planeAt(v.position.x, v.position.z, y + ROOF.up, ROOF.up + ROOF.down) ?? this.across(v, y + ROOF.up, ROOF.up + ROOF.down) : undefined;
    if (this.under && ground !== undefined && this.under.height < ground + ROOF.over) this.under = undefined;
    this.carried = !!this.under;
    this.run = 0;
    return this.under && this.groundOn(this.under, v, false);
  }

  /** The roof under the vehicle after it moved for `dt` s, or undefined: then the `ground` (its height) counts. */
  step(v: Body, dt: number, ground: number): RoofGround | undefined {
    if (!this.roofs) return undefined;
    if (v.grounded && !this.carried) {
      this.under = undefined;
      return undefined;
    }
    const { x, y, z } = v.position;
    // (a higher edge stops the body)
    const up = Math.max(ROOF.up, this.bodyLow + 0.1);
    const down = v.grounded ? ROOF.down : ROOF.sight + Math.max(0, -v.vy * dt);
    const last = this.under;
    let now = this.planeAt(x, z, y + up, up + down);
    // (over a gap that is too narrow to fall into)
    if (!now) now = this.across(v, y + up, up + down);
    // (nor on the floor of a building at the height of the street)
    if (now && now.height < ground + (this.carried ? 0 : ROOF.over)) now = undefined;
    this.under = now;
    this.ended = !now;
    if (!now) {
      if (last && y - last.height < this.bodyLow && last.height - ground > this.bodyLow) this.slideOff(v, last);
      return undefined;
    }
    // (a ridge or a valley is none: there the two planes meet)
    const higher = last ? now.height - heightOn(last, x, z) : 0;
    const later = last ? heightOn(now, last.x, last.z) - last.height : 0;
    const step = Math.min(higher, later) > ROOF.step;
    this.ended = Math.max(higher, later) < -ROOF.step;
    return this.groundOn(now, v, step);
  }

  /** Before a step of `dt` s: helps a vehicle that is caught on the roof to come free the way its driver wants. */
  comeFree(v: Body, throttle: number, steer: number, dt: number): void {
    const wants = this.carried && Math.abs(throttle) > 0.3;
    const speed = Math.hypot(v.vx, v.vz);
    this.tried = wants && speed < 0.5 ? this.tried + dt : 0;
    if (this.tried > ROOF.free.after) this.helped = ROOF.free.way;
    if (!wants || this.helped <= 0) {
      this.helped = 0;
      return;
    }
    this.helped -= speed * dt;
    v.yaw -= steer * ROOF.free.turn * dt;
    if (speed > ROOF.free.speed) return;
    // (gently: at a wall it only presses against it)
    const push = -Math.sign(throttle) * ROOF.free.pull * dt;
    v.vx += push * Math.sin(v.yaw);
    v.vz += push * Math.cos(v.yaw);
  }

  /** Off the roof in this step? The vertical speed to leave it with, or undefined: the vehicle stays on it. As `TakeOff.leaves`, by the rule above, in races too. */
  leaves(v: Body, takeOff: TakeOff, ground: number, dt: number, gravity: number, groundIn: (t: number, y: number) => number | undefined): number | undefined {
    const thrown = this.run >= ROOF.run;
    if (!this.ended && !thrown) return undefined;
    // (right after a landing too)
    takeOff.release();
    const vy = takeOff.leaves(v.position.y, Math.hypot(v.vx, v.vz), ground, dt, gravity, groundIn);
    return vy === undefined || thrown ? vy : Math.min(vy, 0);
  }

  /** The vehicle stays on the roof for this step of `dt` s: the vertical speed that its slope gives. A step in the roof gives none. */
  follow(v: Body, r: RoofGround, dt: number): number {
    const vy = this.under ? this.under.alongX * v.vx + this.under.alongZ * v.vz : 0;
    const speed = Math.hypot(v.vx, v.vz);
    this.run = !r.step && vy > ROOF.slope * speed ? this.run + speed * dt : 0;
    return vy;
  }

  /** The vehicle came down on the roof: what it drove before counts no more. */
  land(): void {
    this.run = 0;
  }

  /** The height of the roof at (x, z) for something at height `y`: where a vehicle on a roof flies to, its rider falls, or its driver gets out. */
  heightAt(x: number, y: number, z: number): number | undefined {
    return this.carried ? this.roofs?.groundAt(x, z, y + ROOF.up, ROOF.up + ROOF.down) : undefined;
  }

  /** How much higher than the wheels the roof under the vehicle is at (x, z): the body is lifted by it, or a slope would be a wall. */
  readonly rise = (x: number, y: number, z: number): number => {
    if (!this.under) return 0;
    return Math.max(0, Math.max(heightOn(this.under, x, z), this.slopeAhead(this.under, x, z)) - Math.max(y, this.under.height));
  };

  /** The height at (x, z) of a slope that begins between the middle of the vehicle and there, without a step: the nose goes up on it. -Infinity: there is none. */
  private slopeAhead(under: RoofPlane, x: number, z: number): number {
    const flat = heightOn(under, x, z);
    const way = Math.hypot(x - under.x, z - under.z);
    if (!this.carried || way < 0.1) return -Infinity;
    // (as steep as a roof may be, `ROOF.up`)
    const there = this.planeAt(x, z, flat + 2 * way, 2 * way);
    if (!there || there.height <= flat + 0.05) return -Infinity;
    // where the two planes meet, as a part of the way; a step (a chimney, a higher roof) meets nowhere between
    const behind = under.height - heightOn(there, under.x, under.z);
    if (behind < -ROOF.step) return -Infinity;
    const part = Math.max(0, behind) / (Math.max(0, behind) + there.height - flat);
    const [mx, mz] = [under.x + (x - under.x) * part, under.z + (z - under.z) * part];
    const meets = heightOn(under, mx, mz);
    // (a wall can stand below the slope: then the roof begins higher than it would there)
    const [ax, az] = [mx + ((x - under.x) / way) * 0.1, mz + ((z - under.z) / way) * 0.1];
    const starts = part * way + 0.1 >= way ? there.height : this.roofs!.groundAt(ax, az, heightOn(there, ax, az) + 0.1, 0.4);
    return starts !== undefined && Math.abs(starts - heightOn(there, ax, az)) < ROOF.step && meets <= there.height ? there.height : -Infinity;
  }

  private planeAt(x: number, z: number, fromY: number, depth: number): RoofPlane | undefined {
    const n = this.normal.set(0, 1, 0);
    const height = this.roofs?.groundAt(x, z, fromY, depth, n);
    return height === undefined ? undefined : { x, z, height, alongX: -n.x / n.y, alongZ: -n.z / n.y };
  }

  /** A gap between two roofs that is narrower than the body where that lies over it: the plane from one edge to the other. */
  private across(v: Body, fromY: number, depth: number): RoofPlane | undefined {
    const { x, z } = v.position;
    const [sin, cos] = [Math.sin(v.yaw), Math.cos(v.yaw)];
    for (const [f, s] of [[1, 0], [0, 1], [0.7, 0.7], [0.7, -0.7]] as const) {
      const dx = -sin * f * this.front + cos * s * this.side;
      const dz = -cos * f * this.front - sin * s * this.side;
      const a = this.roofs!.groundAt(x + dx, z + dz, fromY, depth);
      const b = a === undefined ? undefined : this.roofs!.groundAt(x - dx, z - dz, fromY, depth);
      if (a === undefined || b === undefined) continue;
      const rise = (a - b) / (2 * (dx * dx + dz * dz));
      return { x, z, height: (a + b) / 2, alongX: rise * dx, alongZ: rise * dz };
    }
    return undefined;
  }

  private groundOn(r: RoofPlane, v: Body, step: boolean): RoofGround {
    const fx = -Math.sin(v.yaw);
    const fz = -Math.cos(v.yaw);
    return { height: r.height, pitch: Math.atan(r.alongX * fx + r.alongZ * fz), roll: Math.atan(r.alongX * fz - r.alongZ * fx), step };
  }

  /** The middle is over the edge: the vehicle moves on away from the building, however slow it was, so its tail does not sink into it. */
  private slideOff(v: Body, last: RoofPlane): void {
    let ox = 0;
    let oz = 0;
    for (let k = 0; k < 8; k++) {
      const dx = Math.cos((k * Math.PI) / 4);
      const dz = Math.sin((k * Math.PI) / 4);
      const x = v.position.x + dx * ROOF.around;
      const z = v.position.z + dz * ROOF.around;
      if (this.roofs!.groundAt(x, z, heightOn(last, x, z) + ROOF.up, ROOF.up * 2) === undefined) continue;
      ox -= dx;
      oz -= dz;
    }
    const length = Math.hypot(ox, oz);
    // (roof on all sides: a small gap, the next step finds it again)
    if (length < 0.5) return;
    ox /= length;
    oz /= length;
    const more = ROOF.slide - (v.vx * ox + v.vz * oz);
    if (more <= 0) return;
    v.vx += ox * more;
    v.vz += oz * more;
  }
}

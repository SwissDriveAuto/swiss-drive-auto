/**
 * The little hills of the players (jump-hill.ts): where one goes, which one the key takes away, and when they are gone. No
 * rendering. Each player has one at most: a new one takes the place of the old one. Everybody can drive over all of them and
 * take them away. They are not saved.
 */
import type { CollisionWorld } from './collider.ts';
import { JUMP_HILL, type HillPlace, type HillStrength, type JumpHill, type RoofSlope } from './jump-hill.ts';
import { alongRoof } from './roofs.ts';

/** Why no hill can stand somewhere: the text is `game.hill.<reason>`. */
export type NoRoom = 'loading' | 'tunnel' | 'water' | 'uneven' | 'blocked';

/** What the hills ask of the map. */
export interface HillMap {
  /** The road, the deck of a bridge or the terrain at (x, z) for somebody who comes at height `nearY`; undefined where nothing is loaded. */
  groundAt(x: number, z: number, nearY: number): number | undefined;
  /** The buildings, for their roofs. */
  readonly roofs: Pick<CollisionWorld, 'groundAt'> | undefined;
  /** The map is loaded there well enough to drive. */
  loadedAt(x: number, z: number): boolean;
  /** Inside a tunnel or a garage. */
  underground(x: number, y: number, z: number): boolean;
  waterAt(x: number, y: number, z: number): boolean;
  /** Something solid within `radius` of the ground (with `roof` the roof) at (x, y, z), a hole in the roof, or the deck of a bridge over it. */
  blocked(x: number, y: number, z: number, radius: number, roof: boolean): boolean;
  /** A house stands between two points; with `ground` also the ground itself. */
  hidden(from: { x: number; y: number; z: number }, to: { x: number; y: number; z: number }, ground: boolean): boolean;
}

/** Where somebody drives, for a new hill. */
export interface Rider {
  x: number;
  y: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
  underground: boolean;
  /** The height of the roof that carries the vehicle, or is close under it in a jump: the hill goes onto this roof. */
  roof?: number | undefined;
}

/** Where somebody looks from, and which way. */
export interface View {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

/** The ground is looked at every so many metres on the way to the new hill, m. */
const STEP = 2;
/** When there is no room at the best distance, others are tried every so many metres, m. */
const TRY = 3;
/** Points at the edge of the hill whose ground is looked at. */
const RIM = 12;
/** The ground at the edge may be this far off an even slope, m: more is the edge of a bridge, a wall or a ditch. */
const UNEVEN = 0.45;
/** The steepest slope for a hill, rise over run. */
const STEEPEST = 0.45;
/** On a roof the hill can be this near, m (the nose of a car is then at its foot): most roofs are short. */
const NEAREST_ON_ROOF = 6;
/** A roof that moved by more than this since the hill was put there is another one, m. */
const MOVED = 0.8;
/** The steepest roof for a hill, rise over run (40 degrees): the vehicles hold on it. */
const STEEPEST_ROOF = 0.84;
/** The room for who drives beside the middle of the hill, and between two hills or a hill and a vehicle, m. */
const ROOM = 0.6;
const APART = 2;
/** Slower than this one goes where the vehicle looks, m/s. */
const SLOW = 2;

/** How far in front of a vehicle at `speed` m/s its hill appears, m. */
export const hillDistance = (speed: number): number => Math.min(JUMP_HILL.farthest, Math.max(JUMP_HILL.nearest, speed * JUMP_HILL.ahead));

/** Where the hill of `rider` goes, or why nowhere. `others`: hills and vehicles that keep their place. */
export function placeFor(rider: Rider, map: HillMap, others: readonly { x: number; z: number; r: number }[]): HillPlace | NoRoom {
  if (rider.underground) return 'tunnel';
  // where one goes: in a slide that is not where the vehicle looks; backwards it is
  const over = Math.hypot(rider.vx, rider.vz);
  const [hx, hz] = [-Math.sin(rider.yaw), -Math.cos(rider.yaw)];
  const goes = over > SLOW && rider.vx * hx + rider.vz * hz > 0;
  const [dx, dz] = goes ? [rider.vx / over, rider.vz / over] : [hx, hz];
  const from = rider.roof === undefined ? undefined : { x: rider.x, y: rider.roof, z: rider.z };
  const roof = !!from;
  // the ground on the way, step by step as a vehicle would find it: so a bridge stays a bridge
  const heights = [map.groundAt(rider.x, rider.z, rider.y) ?? rider.y];
  const groundOn = (d: number): number | undefined => {
    for (let i = heights.length; i <= Math.ceil(d / STEP); i++) {
      const y = map.groundAt(rider.x + dx * i * STEP, rider.z + dz * i * STEP, heights[i - 1]!);
      if (y === undefined) return undefined;
      heights.push(y);
    }
    return map.groundAt(rider.x + dx * d, rider.z + dz * d, heights[Math.ceil(d / STEP)]!);
  };
  const best = hillDistance(goes ? over : 0);
  let why: NoRoom | undefined;
  for (const d of distances(best, roof)) {
    const x = rider.x + dx * d;
    const z = rider.z + dz * d;
    const loaded = map.loadedAt(x, z);
    const y = !loaded ? undefined : from ? map.roofs && alongRoof(map.roofs, from, { x, z }) : groundOn(d);
    // (where the roof ends there is no room)
    const room = y === undefined ? (roof && loaded ? 'uneven' : 'loading') : roomAt({ x, y, z }, roof, map, others);
    const no = typeof room === 'string' ? room : map.hidden({ x: rider.x, y: rider.y + 1, z: rider.z }, { x, y: y! + 1, z }, false) ? 'blocked' : undefined;
    if (y !== undefined && typeof room !== 'string' && !no) return roof ? { x, y, z, roof: room } : { x, y, z };
    why ??= no;
  }
  return why!;
}

/** The distances to try, the best one first, then the nearest to it. */
function distances(best: number, roof: boolean): number[] {
  const nearest = roof ? NEAREST_ON_ROOF : JUMP_HILL.nearest;
  const all = [best];
  for (let d = TRY; d <= JUMP_HILL.farthest; d += TRY) all.push(best - d, best + d);
  if (roof) all.push(nearest);
  return all.filter((d) => d >= nearest && d <= JUMP_HILL.farthest);
}

/** Why no hill can stand there; when it can, the slope there. */
function roomAt({ x, y, z }: HillPlace, roof: boolean, map: HillMap, others: readonly { x: number; z: number; r: number }[]): NoRoom | RoofSlope {
  const r = JUMP_HILL.radius;
  if (map.underground(x, y, z)) return 'tunnel';
  if (map.waterAt(x, y, z)) return 'water';
  if (map.blocked(x, y, z, r + ROOM, roof)) return 'blocked';
  if (others.some((o) => Math.hypot(o.x - x, o.z - z) < r + o.r + APART)) return 'blocked';
  const rim: number[] = [];
  for (let i = 0; i < RIM; i++) {
    const a = (2 * Math.PI * i) / RIM;
    const [px, pz] = [x + Math.cos(a) * (r + ROOM), z + Math.sin(a) * (r + ROOM)];
    const h = roof ? map.roofs?.groundAt(px, pz, y + r + ROOM, 2 * (r + ROOM)) : map.groundAt(px, pz, y);
    if (h === undefined) return roof ? 'uneven' : 'loading';
    if (map.waterAt(px, h, pz)) return 'water';
    if (map.underground(px, h, pz)) return 'tunnel';
    rim.push(h - y);
  }
  // the even slope through the middle that fits the edge best
  const part = (f: (a: number) => number) => (2 / RIM) * rim.reduce((sum, h, i) => sum + h * f((2 * Math.PI * i) / RIM), 0);
  const [sx, sz] = [part(Math.cos), part(Math.sin)];
  if (Math.hypot(sx, sz) / (r + ROOM) > (roof ? STEEPEST_ROOF : STEEPEST)) return 'uneven';
  if (rim.some((h, i) => Math.abs(h - sx * Math.cos((2 * Math.PI * i) / RIM) - sz * Math.sin((2 * Math.PI * i) / RIM)) > UNEVEN)) return 'uneven';
  return { alongX: sx / (r + ROOM), alongZ: sz / (r + ROOM) };
}

export class JumpHills {
  /** All hills: the vehicles drive on this list (`Driving.hills`), it is always the same one. */
  readonly list: JumpHill[] = [];
  private readonly owners = new Map<JumpHill, object>();
  private readonly map: HillMap;

  constructor(map: HillMap) {
    this.map = map;
  }

  /** The nearest hill that `who` has in front of them and sees; that of another player only straight ahead. */
  seen(who: object, view: View): JumpHill | undefined {
    const [fx, fz] = [-Math.sin(view.yaw), -Math.cos(view.yaw)];
    let best: { hill: JumpHill; d: number } | undefined;
    for (const hill of this.list) {
      const [dx, dz] = [hill.x - view.x, hill.z - view.z];
      const d = Math.hypot(dx, dz);
      if (d > JUMP_HILL.removeWithin || (best && d >= best.d)) continue;
      const angle = this.owners.get(hill) === who ? JUMP_HILL.removeAngle : JUMP_HILL.removeAngleOther;
      if (dx * fx + dz * fz < d * Math.cos((angle * Math.PI) / 180)) continue;
      if (!this.map.hidden(view, { x: hill.x, y: hill.y + JUMP_HILL.height + 0.2, z: hill.z }, true)) best = { hill, d };
    }
    return best?.hill;
  }

  /** The key: takes away the hill that `owner` has in view, else puts theirs in front of them. Returns what it did, or why it could not. */
  press(owner: object, view: View, rider: Rider, vehicles: readonly { x: number; z: number }[], strength: HillStrength): 'removed' | 'placed' | NoRoom {
    const seen = this.seen(owner, view);
    if (seen) {
      this.remove(seen);
      return 'removed';
    }
    const old = this.list.find((h) => this.owners.get(h) === owner);
    const place = placeFor(rider, this.map, [...this.list.filter((h) => h !== old).map(({ x, z }) => ({ x, z, r: JUMP_HILL.radius })), ...vehicles.map(({ x, z }) => ({ x, z, r: ROOM }))]);
    if (typeof place === 'string') return place;
    const hill = { ...place, strength };
    if (old) this.remove(old);
    this.list.push(hill);
    this.owners.set(hill, owner);
    return 'placed';
  }

  /** The hill of `owner`, if one stands, has another strength from now on. */
  strengthen(owner: object, strength: HillStrength): void {
    for (const h of this.list) if (this.owners.get(h) === owner) h.strength = strength;
  }

  remove(hill: JumpHill): void {
    const i = this.list.indexOf(hill);
    if (i >= 0) this.list.splice(i, 1);
    this.owners.delete(hill);
  }

  clear(): void {
    this.list.length = 0;
    this.owners.clear();
  }

  /** The ground may be finer now, or gone, and `players` those who are still there: hills without either go. */
  settle(players: readonly object[]): void {
    for (const h of [...this.list]) {
      const y = this.map.loadedAt(h.x, h.z) ? (h.roof ? this.map.roofs?.groundAt(h.x, h.z, h.y + MOVED, 2 * MOVED) : this.map.groundAt(h.x, h.z, h.y)) : undefined;
      // (a part of its roof can be gone)
      if (y === undefined || (h.roof && typeof roomAt({ ...h, y }, true, this.map, []) === 'string') || !players.includes(this.owners.get(h)!)) this.remove(h);
      else h.y = y;
    }
  }
}

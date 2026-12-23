/**
 * The benchmark's route (pure, no DOM): three parts of about 60 s found in the map data, so the same map gives the
 * same route, and the camera's pose along a part at a time (as the ghost car moves: by time, without physics).
 *
 * - **fly**: a circle over the building tiles with the most buildings, looking at their middle.
 * - **town**: a drive at town speed through the road tile with the most street objects (the building tile with the
 *   most buildings when the map has no objects), from its west side to its east side by the fastest route.
 * - **fast**: a drive at the race top speed on the longest road that is nearly straight.
 *
 * A drive shorter than its part turns at the end and drives back.
 */
import type { WorldManifest } from '../../tools/map/world/types.ts';
import { findRoute, type NavGraph } from './route.ts';
import { RACE_TOP_SPEED_KMH } from './settings.ts';
import { layerTiles, type LayerTile } from './tiles.ts';

/** The camera: position (world frame, m) and view (yaw as the viewer's: 0 looks north; pitch up positive; roll). */
export interface BenchPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll?: number;
}

/** A line with x, z, y per point and the distance along it in plan at each point. */
export interface BenchPath {
  pts: number[];
  cum: number[];
  length: number;
}

export interface BenchPart {
  name: 'fly' | 'town' | 'fast';
  mode: 'fly' | 'drive';
  seconds: number;
  /** m/s. */
  speed: number;
  path: BenchPath;
  /** The eye over the path's height, m. */
  eye: number;
  pitch: number;
  /** Looks at this point (the flight); else ahead along the path, this far (m). */
  look?: { x: number; z: number };
  ahead: number;
}

export const PART_SECONDS = 60;
export const FLY_SPEED = 50;
export const FLY_RADIUS = 600;
/** Over the highest building near the circle, m. */
export const FLY_CLEARANCE = 120;
export const TOWN_SPEED = 50 / 3.6;
export const FAST_SPEED = RACE_TOP_SPEED_KMH / 3.6;
/** A driver's eye over the road line, m. */
const DRIVE_EYE = 1.3;
/** The town route runs between points this far west and east (then north and south) of the tile's middle, m. */
const TOWN_SPAN = 400;
/** Nearly straight: no point farther from the line than this, m, plus 1 % of the distance along it. */
const STRAIGHT_TOLERANCE = 10;
/** A road goes on straight at a junction when it turns less than this, radians (8°). */
const STRAIGHT_TURN = (8 * Math.PI) / 180;

export function makePath(pts: number[]): BenchPath {
  const cum = [0];
  for (let i = 3; i < pts.length; i += 3) cum.push(cum[cum.length - 1]! + Math.hypot(pts[i]! - pts[i - 3]!, pts[i + 1]! - pts[i - 2]!));
  return { pts, cum, length: cum[cum.length - 1]! };
}

/** The point at distance `d` along the path (clamped to its ends): [x, z, y]. */
export function pathPoint(p: BenchPath, d: number): [number, number, number] {
  const n = p.cum.length;
  const at = (i: number): [number, number, number] => [p.pts[i * 3]!, p.pts[i * 3 + 1]!, p.pts[i * 3 + 2]!];
  if (n === 1 || d <= 0) return at(0);
  if (d >= p.length) return at(n - 1);
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (p.cum[mid]! <= d) lo = mid;
    else hi = mid;
  }
  const t = (d - p.cum[lo]!) / Math.max(1e-9, p.cum[hi]! - p.cum[lo]!);
  const a = at(lo);
  const b = at(hi);
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/** The camera `t` s into the part: along the path (back and forth when it is short), looking ahead or at `look`. */
export function partPose(part: BenchPart, t: number): BenchPose {
  const L = part.path.length;
  const s = part.speed * Math.max(0, t);
  let d = s;
  let dir = 1;
  if (L > 0) {
    const u = s % (2 * L);
    d = u <= L ? u : 2 * L - u;
    dir = u <= L ? 1 : -1;
  }
  const [x, z, y] = pathPoint(part.path, d);
  let dx: number;
  let dz: number;
  if (part.look) {
    dx = part.look.x - x;
    dz = part.look.z - z;
  } else {
    const [ax, az] = pathPoint(part.path, d + dir * part.ahead);
    dx = ax - x;
    dz = az - z;
    if (Math.hypot(dx, dz) < 0.01) {
      const [bx, bz] = pathPoint(part.path, d - dir * part.ahead);
      dx = x - bx;
      dz = z - bz;
    }
  }
  return { x, y: y + part.eye, z, yaw: Math.atan2(-dx, -dz), pitch: part.pitch };
}

/** The densest tile: the most of `count`, then of triangles, then the first id (so ties choose the same each time). */
function densest(tiles: readonly LayerTile[]): LayerTile | undefined {
  let best: LayerTile | undefined;
  for (const t of tiles) if (!best || t.count > best.count || (t.count === best.count && (t.triangles > best.triangles || (t.triangles === best.triangles && t.id < best.id)))) best = t;
  return best && best.count > 0 ? best : undefined;
}

const middle = (t: LayerTile) => ({ x: (t.box.minX + t.box.maxX) / 2, z: (t.box.minZ + t.box.maxZ) / 2 });

/** The flight: a circle around the middle (by buildings) of the building tiles within 1.5 km of the densest one. */
export function flightPart(tiles: readonly LayerTile[]): BenchPart | undefined {
  const top = densest(tiles);
  if (!top) return undefined;
  const c = middle(top);
  const near = tiles.filter((t) => Math.hypot(middle(t).x - c.x, middle(t).z - c.z) <= 1500 && t.count > 0);
  const n = near.reduce((s, t) => s + t.count, 0);
  const cx = near.reduce((s, t) => s + middle(t).x * t.count, 0) / n;
  const cz = near.reduce((s, t) => s + middle(t).z * t.count, 0) / n;
  const y = Math.max(...near.map((t) => t.box.maxY)) + FLY_CLEARANCE;
  const pts: number[] = [];
  const steps = 96;
  // from the north of the middle, anticlockwise as seen from above
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * 2 * Math.PI;
    pts.push(cx - Math.sin(a) * FLY_RADIUS, cz - Math.cos(a) * FLY_RADIUS, y);
  }
  return { name: 'fly', mode: 'fly', seconds: PART_SECONDS, speed: FLY_SPEED, path: makePath(pts), eye: 0, pitch: -Math.atan2(FLY_CLEARANCE, FLY_RADIUS), look: { x: cx, z: cz }, ahead: 0 };
}

/** The town drive: the fastest route across the densest tile, west to east (else north to south). */
export function townPart(tiles: readonly LayerTile[], g: NavGraph): BenchPart | undefined {
  const top = densest(tiles);
  if (!top) return undefined;
  const c = middle(top);
  for (const [dx, dz] of [
    [TOWN_SPAN, 0],
    [0, TOWN_SPAN],
  ] as const) {
    const a = g.nearest(c.x - dx, c.z - dz, 'car', 1500, undefined, true);
    const b = g.nearest(c.x + dx, c.z + dz, 'car', 1500, undefined, true);
    const r = a && b && findRoute(g, a, b, 'car');
    if (r && r.length >= 200) return { name: 'town', mode: 'drive', seconds: PART_SECONDS, speed: TOWN_SPEED, path: { pts: [...r.pts], cum: [...r.cum], length: r.length }, eye: DRIVE_EYE, pitch: -0.05, ahead: 10 };
  }
  return undefined;
}

/** The points of edge `e` leaving node `from` (x, z, y each). */
function edgePoints(g: NavGraph, e: number, forward: boolean): number[] {
  const out: number[] = [];
  const s = g.start[e]!;
  const n = g.start[e + 1]! - s;
  for (let k = 0; k < n; k++) {
    const i = forward ? s + k : s + n - 1 - k;
    out.push(g.px[i]!, g.pz[i]!, g.py[i]!);
  }
  return out;
}

/** The longest chain of car roads (in the graph's main part) that stays nearly straight, as x, z, y points; empty when none. */
export function longestStraight(g: NavGraph): number[] {
  const usable = (e: number) => g.usable(e, 'car') && g.inMainPart(e, 'car');
  const visited = new Uint8Array(g.edgeCount);
  let best: number[] = [];
  let bestLength = 0;
  for (let seed = 0; seed < g.edgeCount; seed++) {
    if (visited[seed] || !usable(seed)) continue;
    visited[seed] = 1;
    const own = edgePoints(g, seed, true);
    const ax = own[0]!;
    const az = own[1]!;
    const len = Math.hypot(own[own.length - 3]! - ax, own[own.length - 2]! - az);
    if (len < 1) continue;
    const ux = (own[own.length - 3]! - ax) / len;
    const uz = (own[own.length - 2]! - az) / len;
    /** Whether a point stays near the seed's line. */
    const near = (x: number, z: number) => Math.abs((x - ax) * uz - (z - az) * ux) <= STRAIGHT_TOLERANCE + 0.01 * Math.abs((x - ax) * ux + (z - az) * uz);
    if (!own.every((_, i) => i % 3 !== 0 || near(own[i]!, own[i + 1]!))) continue;
    /** The points that go on from `node` in direction (dx, dz), as far as they stay straight. */
    const extend = (node: number, dx: number, dz: number): number[] => {
      const out: number[] = [];
      for (;;) {
        let pick = -1;
        let pickFwd = true;
        let pickTurn = STRAIGHT_TURN;
        for (let k = g.adjStart[node]!; k < g.adjStart[node + 1]!; k++) {
          const e = g.adjEdge[k]!;
          if (visited[e] || !usable(e)) continue;
          const fwd = g.adjFwd[k] === 1;
          const p = edgePoints(g, e, fwd);
          // the direction over its first 20 m (or all of it)
          let j = 3;
          while (j < p.length - 3 && Math.hypot(p[j]! - p[0]!, p[j + 1]! - p[1]!) < 20) j += 3;
          const turn = Math.abs(Math.atan2((p[j]! - p[0]!) * dz - (p[j + 1]! - p[1]!) * dx, (p[j]! - p[0]!) * dx + (p[j + 1]! - p[1]!) * dz));
          if (turn < pickTurn || (turn === pickTurn && e < pick)) {
            pick = e;
            pickFwd = fwd;
            pickTurn = turn;
          }
        }
        if (pick < 0) return out;
        visited[pick] = 1;
        const p = edgePoints(g, pick, pickFwd);
        for (let i = 3; i < p.length; i += 3) {
          if (!near(p[i]!, p[i + 1]!)) return out;
          out.push(p[i]!, p[i + 1]!, p[i + 2]!);
        }
        node = pickFwd ? g.to[pick]! : g.from[pick]!;
      }
    };
    const ahead = extend(g.to[seed]!, ux, uz);
    const behind = extend(g.from[seed]!, -ux, -uz);
    const back: number[] = [];
    for (let i = behind.length - 3; i >= 0; i -= 3) back.push(behind[i]!, behind[i + 1]!, behind[i + 2]!);
    const pts = [...back, ...own, ...ahead];
    const length = makePath(pts).length;
    if (length > bestLength) {
      bestLength = length;
      best = pts;
    }
  }
  return best;
}

/** The fast drive: the longest nearly straight road at the race top speed. */
export function fastPart(g: NavGraph): BenchPart | undefined {
  const pts = longestStraight(g);
  if (pts.length < 6) return undefined;
  return { name: 'fast', mode: 'drive', seconds: PART_SECONDS, speed: FAST_SPEED, path: makePath(pts), eye: DRIVE_EYE, pitch: -0.03, ahead: 60 };
}

/** The three parts of a map (those it has the data for) and why the others are missing. */
export function chooseParts(m: WorldManifest, g: NavGraph | undefined): { parts: BenchPart[]; missing: string[] } {
  const buildings = layerTiles(m, m.buildings);
  const objects = layerTiles(m, m.objects);
  const fly = flightPart(buildings);
  const town = g ? townPart(objects.some((t) => t.count > 0) ? objects : buildings, g) : undefined;
  const fast = g ? fastPart(g) : undefined;
  const missing = [...(fly ? [] : ['fly: the map has no buildings']), ...(town ? [] : ['town: no route through the town']), ...(fast ? [] : ['fast: no road graph'])];
  return { parts: [fly, town, fast].filter((p): p is BenchPart => !!p), missing };
}

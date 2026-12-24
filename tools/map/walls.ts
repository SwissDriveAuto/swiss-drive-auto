/**
 * Walls beside the roads: garden and retaining walls of the cadastral survey
 * (or of swissTLM3D, where there is none), as meshes for one tile.
 *
 * The sources give a wall in plan only; its height comes from the terrain.
 * The terrain model smears a wall into a slope, so the ground is read a
 * little to each side and carried on to the wall: the top lies on the higher
 * side, smoothed along the wall, and the foot below the lower one. Where both
 * sides are as high, the wall stands free with a height of its own.
 *
 * Every rule looks at places, not at the tile, so two tiles that share a wall
 * agree on it; a side between two stations belongs to the tile it lies in.
 */
import { Mesh } from '../house/mesh.ts';
import type { Vec3 } from '../house/geometry.ts';
import { boundingRect, pad, rectsOverlap, type Polygon, type Rect } from '../lib/geometry.ts';
import { projectOnLine, surfaceAt, type NetLine, type RoadNetwork } from './road-network.ts';
import { flareAt, mostFlare } from './tunnel-lanes.ts';
import type { Origin, TerrainPosts } from './terrain.ts';
import { areaRings, lineRings, THICKEST, type P2, type Station, type WallLine, type WallRing } from './wall-rings.ts';
import { WALL_ATTRIBUTE, WALL_LOOKS, type WallKind, type WallLook } from './world/walls-format.ts';

/** Walls up to this far from the edge of a drawn road are taken, m. */
export const ROAD_REACH = 10;
/** Narrower tracks bring no wall, m. */
const LEAST_ROAD = 2;
/** How far around a tile walls are read, so that both sides of its edge get the same heights, m. The roads must reach ROAD_REACH further. */
export const WALLS_MARGIN = 24;
/** A wall keeps this far from the drawn edge of a road, m. */
export const CLEAR = 0.1;
/** A wall along a road that is drawn wider than it is moves outwards up to this far, m. */
export const MOST_SHIFT = 1.2;
/** How far along the wall such a shift fades out, m. */
export const SHIFT_FADE = 8;
/** What lies this near to a building is its own wall, m. */
const HOUSE = 0.4;
/** A shorter piece of a wall is left out, m. */
const SHORTEST = 1;
/** The foot lies this far under the ground, m: the terrain far away is coarser. */
const SUNK = 0.4;
/** The highest wall, m. */
const HIGHEST = 8;
/** Smoothing of the top along the wall: how far it looks, and its sigma, m. */
const SMOOTH_REACH = 9;
const SMOOTH = 3.5;
/** How far the top of a simplified wall may lie from its stations, m. */
const TOP_TOLERANCE = 0.08;
/** A tunnel whose road is less deep than this under a place has its mouth there, m. */
const TUNNEL_COVER = 9;
/** Roads whose heights differ by less than this are on one level, m. */
export const LEVEL = 3;
/** The room that a tunnel needs over its road, m: no foot of a wall reaches into it. */
const TUNNEL_ROOM = 6;

/** What the walls of a tile are made from. */
export interface WallSite {
  areas: readonly Polygon[];
  lines: readonly WallLine[];
  net: RoadNetwork;
  /** The terrain as measured, and as the roads are cut into it: posts over the tile and WALLS_MARGIN + 8 m around it. */
  ground: TerrainPosts;
  fitted: TerrainPosts;
  /** The outlines of the buildings. */
  buildings: readonly Polygon[];
  /** Traffic islands, and the land inside roundabouts. */
  islands: readonly Polygon[];
  /** The built-over share of the land: concrete is more frequent in towns. */
  built?: (e: number, n: number) => number;
}

export interface WallMesh {
  kind: WallKind;
  mesh: Mesh;
  /** The upright sides along the wall: that many quads at the start of the mesh (walls-format.ts). */
  sides: number;
}

export interface WallsBuilt {
  meshes: WallMesh[];
  /** Metres of wall, counted along both sides and halved. */
  length: number;
  counts: { onRoad: number; moved: number; building: number; structure: number };
  /** The top of a wall that stands up to `reach` (at most 10 m) from a place, or undefined. */
  topNear: (p: P2, reach: number) => number | undefined;
}

export const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const sub = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]];
export const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));

/** 0…1 by a whole-numbered place. */
export function hash(x: number, y: number, seed: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth noise 0…1 over the land, `size` metres from one value to the next. */
function noise([e, n]: P2, size: number, seed: number): number {
  const [x, y] = [e / size, n / size];
  const [x0, y0] = [Math.floor(x), Math.floor(y)];
  const [u, v] = [smoothstep(0, 1, x - x0), smoothstep(0, 1, y - y0)];
  const a = hash(x0, y0, seed) * (1 - u) + hash(x0 + 1, y0, seed) * u;
  const b = hash(x0, y0 + 1, seed) * (1 - u) + hash(x0 + 1, y0 + 1, seed) * u;
  return a * (1 - v) + b * v;
}

/** What a wall is made of, by the place of its first point: neighbours are often alike, and towns have more concrete. */
export function lookOf(anchor: P2, built = 0): WallLook {
  const [e, n] = [Math.round(anchor[0] * 10), Math.round(anchor[1] * 10)];
  const v = 0.6 * noise(anchor, 90, 1) + 0.4 * hash(e, n, 2) - 0.6 * Math.min(built, 0.3);
  return v > 0.52 ? 'rubble' : v > 0.4 ? 'ashlar' : 'concrete';
}

export const boxOf = (pts: readonly P2[]): Rect => boundingRect([[pts as P2[]]]);

/** Things with a box, found by place. */
export class Near<T> {
  private readonly cells = new Map<string, T[]>();
  private static readonly SIZE = 16;

  add(box: Rect, item: T): void {
    for (let x = Math.floor(box.minE / Near.SIZE); x <= Math.floor(box.maxE / Near.SIZE); x++)
      for (let y = Math.floor(box.minN / Near.SIZE); y <= Math.floor(box.maxN / Near.SIZE); y++) {
        const k = `${x},${y}`;
        const list = this.cells.get(k);
        if (list) list.push(item);
        else this.cells.set(k, [item]);
      }
  }

  at([e, n]: P2): readonly T[] {
    return this.cells.get(`${Math.floor(e / Near.SIZE)},${Math.floor(n / Near.SIZE)}`) ?? [];
  }
}

/** Whether a place lies in a polygon (not in its holes) or up to `reach` metres beside its edge. */
export function touches([e, n]: P2, polygon: Polygon, reach: number): boolean {
  let inside = false;
  for (const r of polygon)
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [ae, an] = r[j]!;
      const [be, bn] = r[i]!;
      if (bn! > n !== an! > n && e < ((ae! - be!) * (n - bn!)) / (an! - bn!) + be!) inside = !inside;
      if (reach > 0) {
        const [de, dn] = [be! - ae!, bn! - an!];
        const l2 = de * de + dn * dn;
        const t = l2 ? clamp(((e - ae!) * de + (n - an!) * dn) / l2, 0, 1) : 0;
        if (Math.hypot(e - ae! - t * de, n - an! - t * dn) < reach) return true;
      }
    }
  return inside;
}

export const polygonsNear = (polygons: readonly Polygon[], reach: number): Near<Polygon> => {
  const near = new Near<Polygon>();
  for (const p of polygons) if (p[0]?.length) near.add(pad(boxOf(p[0] as P2[]), reach), p);
  return near;
};

/** The road beside a place. */
export interface RoadBeside {
  line: NetLine;
  /** From the drawn edge, m: below 0 on the road. */
  gap: number;
  /** From the middle of the road to the place. */
  away: P2;
  s: number;
  u: number;
}

export class RoadsBeside {
  private readonly segments = new Near<{ line: NetLine; i: number }>();
  private readonly patches = new Near<{ polygon: Polygon; h: number }>();

  constructor(net: RoadNetwork) {
    for (const line of net.lines) {
      const reach = line.ext + mostFlare(line) + ROAD_REACH + THICKEST;
      for (let i = 0; i + 1 < line.pts.length; i++) this.segments.add(pad(boxOf([line.pts[i]!, line.pts[i + 1]!]), reach), { line, i });
    }
    for (const { patch, h } of net.nodes) if (patch) this.patches.add(pad(boxOf(patch.map((q) => q.p)), 1), { polygon: [patch.map((q) => q.p)], h });
  }

  at(p: P2): RoadBeside[] {
    const best = new Map<NetLine, RoadBeside & { d: number }>();
    for (const { line, i } of this.segments.at(p)) {
      const { s, u, d } = projectOnLine(line, p, i, i + 1);
      if ((best.get(line)?.d ?? Infinity) <= d) continue;
      const [a, b] = [line.pts[i]!, line.pts[i + 1]!];
      const l = line.cum[i + 1]! - line.cum[i]! || 1;
      const t = (s - line.cum[i]!) / l;
      const foot: P2 = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      best.set(line, { line, d, s, u, gap: d - line.ext - flareAt(line, s), away: d > 1e-6 ? [(p[0] - foot[0]) / d, (p[1] - foot[1]) / d] : [0, 0] });
    }
    return [...best.values()];
  }

  /** Whether a place lies on the area of a junction; with a height, only of one on that level. */
  onPatch(p: P2, reach: number, at?: number): boolean {
    return this.patches.at(p).some(({ polygon, h }) => (at === undefined || Math.abs(h - at) < LEVEL) && touches(p, polygon, reach));
  }
}

/** A station with what is known of the wall there. */
interface Spot extends Station {
  /** Where its middle stands, moved off the road. */
  at: P2;
  shift: P2;
  /** Whether a wall stands from here to the next station. */
  stands: boolean;
  island: boolean;
  look: WallLook;
  /** The height that the ground asks for, and the smoothed one. */
  want: number;
  top: number;
  foot: number;
  /** What the road asks for before the shift is spread along the wall. */
  push: P2;
}

/** Stations by place, for the smoothing over all walls near each other. */
class SpotGrid {
  private readonly cells = new Map<string, Spot[]>();
  private readonly key: (s: Spot) => P2;

  constructor(spots: readonly Spot[], key: (s: Spot) => P2) {
    this.key = key;
    for (const s of spots) {
      const k = this.cell(key(s));
      const list = this.cells.get(k);
      if (list) list.push(s);
      else this.cells.set(k, [s]);
    }
  }

  private cell([e, n]: P2, dx = 0, dy = 0): string {
    return `${Math.floor(e / 10) + dx},${Math.floor(n / 10) + dy}`;
  }

  /** The stations up to `reach` (at most 10 m) around a place, with their distance. */
  *around(p: P2, reach: number): Generator<[Spot, number]> {
    for (let x = -1; x <= 1; x++)
      for (let y = -1; y <= 1; y++)
        for (const s of this.cells.get(this.cell(p, x, y)) ?? []) {
          const q = this.key(s);
          const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
          if (d <= reach) yield [s, d];
        }
  }
}

/**
 * Smooths a value along the walls: a plane through the stations around each
 * one (so a wall on a slope keeps its slope up to its end), where those of
 * another height, such as a second wall further up, count less.
 */
function smooth(spots: readonly Spot[], grid: SpotGrid, value: (s: Spot) => number): number[] {
  return spots.map((s) => {
    const own = value(s);
    let [w0, x, y, xx, yy, xy, v, xv, yv] = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (const [o, d] of grid.around(s.at, SMOOTH_REACH)) {
      const val = value(o) - own;
      const w = Math.exp(-((d / SMOOTH) ** 2) / 2 - (val / (0.7 + 0.2 * d)) ** 2);
      const [de, dn] = [o.at[0] - s.at[0], o.at[1] - s.at[1]];
      w0 += w;
      x += w * de;
      y += w * dn;
      xx += w * de * de;
      yy += w * dn * dn;
      xy += w * de * dn;
      v += w * val;
      xv += w * de * val;
      yv += w * dn * val;
    }
    // (the plane's slope is held back a little: a short wall has none)
    const [cx, cy, cv] = [x / w0, y / w0, v / w0];
    const a = xx / w0 - cx * cx + 0.6;
    const b = yy / w0 - cy * cy + 0.6;
    const c = xy / w0 - cx * cy;
    const [p, q] = [xv / w0 - cx * cv, yv / w0 - cy * cv];
    const det = a * b - c * c;
    return own + cv - ((p * b - q * c) / det) * cx - ((q * a - p * c) / det) * cy;
  });
}

/** The height that the ground asks for at a station. */
function wantedTop(s: Spot, site: WallSite, road: RoadBeside | undefined): number {
  const { ground, fitted } = site;
  const [e, n] = s.at;
  /** The ground beside the wall, carried on to it from two places further out. */
  const beside = (posts: TerrainPosts, side: number): number => {
    const read = (d: number) => posts.heightAt(e + s.out[0] * side * (s.half + d), n + s.out[1] * side * (s.half + d));
    const near = read(2);
    return near + clamp((near - read(4.5)) * 0.7, -0.8, 0.8);
  };
  const [a, b] = [Math.max(beside(ground, 1), beside(fitted, 1)), Math.max(beside(ground, -1), beside(fitted, -1))];
  const low = Math.min(beside(ground, 1), beside(fitted, 1), beside(ground, -1), beside(fitted, -1));
  const high = Math.max(a, b);
  const step = high - low;
  const free = 0.75 + 0.45 * noise(s.anchor, 60, 3);
  let above = free + (0.12 - free) * smoothstep(0.35, 1.3, step);
  if (road && road.gap < 4) {
    // a road on the high side has a parapet
    const roadSide = -(road.away[0] * s.out[0] + road.away[1] * s.out[1]);
    if ((a > b ? 1 : -1) * roadSide > 0.5) above = Math.max(above, 0.12 + 0.6 * smoothstep(0.35, 1.3, step) * (1 - smoothstep(2.5, 4, road.gap)));
  }
  return Math.min(high + above, low + HIGHEST);
}

/** The lowest visible ground around a station: also that of the triangles beside it. */
function lowestGround(s: Spot, fitted: TerrainPosts): number {
  let low = Infinity;
  for (const [de, dn] of [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2], [1.5, 1.5], [1.5, -1.5], [-1.5, 1.5], [-1.5, -1.5]] as const) low = Math.min(low, fitted.heightAt(s.at[0] + de, s.at[1] + dn));
  return low;
}

/** Builds the walls of a tile. */
export function buildWalls(tile: Rect, origin: Origin, site: WallSite): WallsBuilt {
  const counts = { onRoad: 0, moved: 0, building: 0, structure: 0 };
  const read = pad(tile, WALLS_MARGIN);
  const inside = (p: P2): boolean => p[0] >= read.minE && p[0] <= read.maxE && p[1] >= read.minN && p[1] <= read.maxN;
  const roads = new RoadsBeside(site.net);
  const buildings = polygonsNear(site.buildings, HOUSE);
  const islands = polygonsNear(site.islands, 0);
  const looks = new Map<string, WallLook>();
  const look = (a: P2): WallLook => {
    const k = `${a[0]},${a[1]}`;
    return looks.get(k) ?? looks.set(k, lookOf(a, site.built?.(a[0], a[1]))).get(k)!;
  };

  // ---- where a wall stands
  const rings: Spot[][] = [];
  const outlines: WallRing[] = [...site.areas.filter((a) => a[0]?.length && rectsOverlap(boxOf(a[0] as P2[]), read)).flatMap(areaRings), ...lineRings(site.lines)];
  const beside = new Map<Spot, RoadBeside[]>();
  for (const { stations } of outlines) {
    if (!stations.some((s) => inside(s.inner))) continue;
    const ring = stations.map((s): Spot => ({ ...s, at: s.inner, shift: [0, 0], push: [0, 0], stands: false, island: false, look: look(s.anchor), want: 0, top: 0, foot: 0 }));
    let any = false;
    for (const s of ring) {
      if (!inside(s.at)) continue;
      const near = roads.at(s.at).filter((r) => r.gap <= ROAD_REACH + s.half);
      beside.set(s, near);
      any ||= near.length > 0;
      // a road that is drawn over the wall moves it aside, when the wall runs along it
      const need = near.filter((r) => !r.line.carried && !r.line.tunnel).reduce((worst, r) => (r.gap < worst.gap ? r : worst), { gap: s.half + CLEAR } as RoadBeside);
      const by = s.half + CLEAR - need.gap;
      if (by > 0 && by <= MOST_SHIFT && Math.abs(need.away[0] * s.out[0] + need.away[1] * s.out[1]) > 0.8) s.push = [need.away[0] * by, need.away[1] * by];
    }
    if (any) rings.push(ring);
  }
  const all = rings.flat().filter((s) => inside(s.inner));
  const pushed = all.filter((s) => s.push[0] || s.push[1]);
  if (pushed.length) {
    const grid = new SpotGrid(pushed, (s) => s.inner);
    for (const s of all) {
      let most = 0;
      for (const [o, d] of grid.around(s.inner, SHIFT_FADE)) {
        const fade = 1 - smoothstep(0, SHIFT_FADE, d);
        const by = Math.hypot(...o.push) * fade;
        if (by > most) [most, s.shift] = [by, [o.push[0] * fade, o.push[1] * fade]];
      }
      if (most > 0.01) {
        s.at = [s.inner[0] + s.shift[0], s.inner[1] + s.shift[1]];
        beside.set(s, roads.at(s.at).filter((r) => r.gap <= ROAD_REACH + s.half));
        counts.moved++;
      }
    }
  }
  /** Why no wall may stand at a station, or undefined where one stands. */
  const refused = (s: Spot): keyof typeof counts | 'far' | undefined => {
    const near = beside.get(s);
    if (!near) return 'far';
    const height = site.ground.heightAt(...s.at);
    for (const r of near) {
      if (r.line.tunnel) {
        if (r.gap >= s.half + 1.5) continue;
        // (above a mouth the ground beside the wall can fall down to the road)
        const road = surfaceAt(r.line, r.s, r.u);
        if (height - road < TUNNEL_COVER || lowestGround(s, site.fitted) - SUNK - road < TUNNEL_ROOM) return 'structure';
      } else if (r.line.carried) {
        // the sides of a bridge are the viewer's rails; what stands under it is no wall of its own
        if (r.gap < s.half + 0.6) return 'structure';
      } else if (r.gap < s.half * 0.8) return 'onRoad';
    }
    if (!near.some((r) => !r.line.tunnel && !r.line.carried && r.line.width >= LEAST_ROAD)) return 'far';
    if (roads.onPatch(s.at, s.half)) return 'onRoad';
    if (buildings.at(s.at).some((b) => touches(s.at, b, HOUSE))) return 'building';
    return undefined;
  };
  const answers = new Map(all.map((s) => [s, refused(s)]));
  for (const ring of rings)
    for (const [i, s] of ring.entries()) {
      const next = ring[(i + 1) % ring.length]!;
      const why = answers.get(s) ?? answers.get(next);
      s.stands = answers.has(s) && answers.has(next) && !why;
      s.island = islands.at(s.at).some((p) => touches(s.at, p, 0));
      if (why && why !== 'far') counts[why]++;
    }

  // ---- how high it is
  const grid = new SpotGrid(all, (s) => s.at);
  for (const s of all) {
    const near = beside.get(s)!.filter((r) => !r.line.tunnel && !r.line.carried);
    s.want = wantedTop(s, site, near.reduce<RoadBeside | undefined>((a, r) => (!a || r.gap < a.gap ? r : a), undefined));
  }
  smooth(all, grid, (s) => s.want).forEach((v, i) => (all[i]!.top = v));
  // the ground above the smoothed top would lie over the wall: raised once more by what is missing
  const missing = new Map(all.map((s) => [s, Math.max(0, s.want - s.top)]));
  const lift = smooth(all, grid, (s) => missing.get(s)!);
  all.forEach((s, i) => {
    s.top += Math.max(0, lift[i]!);
    s.foot = lowestGround(s, site.fitted) - SUNK;
    s.top = Math.max(s.top, s.foot + SUNK + 0.3);
  });

  const topNear = (p: P2, reach: number): number | undefined => {
    let top: number | undefined;
    for (const [s] of grid.around(p, reach)) if (s.stands) top = Math.max(top ?? -Infinity, s.top);
    return top;
  };

  // ---- the sides that belong to this tile
  const meshes = new Map<WallKind, WallBuilder>();
  let length = 0;
  for (const ring of rings) {
    const n = ring.length;
    const mine = ring.map((s, i) => {
      if (!s.stands) return false;
      const b = ring[(i + 1) % n]!;
      const m: P2 = [(s.at[0] + b.at[0]) / 2, (s.at[1] + b.at[1]) / 2];
      return m[0] >= tile.minE && m[0] < tile.maxE && m[1] >= tile.minN && m[1] < tile.maxN;
    });
    for (const [from, count] of runs(ring.map((s) => s.stands))) {
      const whole = count === n;
      const spots = Array.from({ length: count + 1 }, (_, k) => ring[(from + k) % n]!);
      const long = spots.slice(1).reduce((l, s, k) => l + Math.hypot(s.p[0] - spots[k]!.p[0], s.p[1] - spots[k]!.p[1]), 0);
      if (!whole && long < SHORTEST) continue;
      let k = 0;
      while (k < count) {
        const kind: WallKind = spots[k]!.island ? 'island' : 'wall';
        const { look: seen } = spots[k]!;
        if (!mine[(from + k) % n]) {
          k++;
          continue;
        }
        const first = k;
        while (k < count && mine[(from + k) % n] && (spots[k]!.island ? 'island' : 'wall') === kind && spots[k]!.look === seen) k++;
        const piece = spots.slice(first, k + 1);
        const mesh = meshes.get(kind) ?? meshes.set(kind, new WallBuilder(origin)).get(kind)!;
        length += mesh.add(piece, seen, { start: !whole && first === 0, end: !whole && k === count });
      }
    }
  }
  return { meshes: [...meshes].sort(([a], [b]) => (a < b ? 1 : -1)).map(([kind, b]) => ({ kind, ...b.finish() })), length: length / 2, counts, topNear };
}

/** The runs of true in a closed list, as [first, count]. */
function runs(list: readonly boolean[]): [number, number][] {
  const n = list.length;
  const start = list.findIndex((v, i) => v && !list[(i + n - 1) % n]);
  if (start < 0) return list[0] ? [[0, n]] : [];
  const out: [number, number][] = [];
  for (let k = 0; k < n; k++) {
    if (!list[(start + k) % n]) continue;
    const first = k;
    while (k < n && list[(start + k) % n]) k++;
    out.push([(start + first) % n, k - first]);
  }
  return out;
}

/** The stations that a straight wall needs: the corners, and between them where the top bends. */
function needed(piece: readonly Spot[]): number[] {
  const out = [0];
  const last = piece.length - 1;
  for (let i = 0; i < last; ) {
    let j = i + 1;
    const fits = (to: number): boolean => {
      const [a, b] = [piece[i]!, piece[to]!];
      for (let k = i + 1; k < to; k++) {
        const s = piece[k]!;
        const t = (k - i) / (to - i);
        if (Math.abs(a.top + (b.top - a.top) * t - s.top) > TOP_TOLERANCE) return false;
        if (Math.hypot(a.shift[0] + (b.shift[0] - a.shift[0]) * t - s.shift[0], a.shift[1] + (b.shift[1] - a.shift[1]) * t - s.shift[1]) > TOP_TOLERANCE) return false;
      }
      return true;
    };
    while (j < last && !piece[j]!.corner && fits(j + 1)) j++;
    out.push(j);
    i = j;
  }
  return out;
}

/** The corners of the triangles of a quad. */
const QUAD = [0, 1, 2, 0, 2, 3] as const;

class WallBuilder {
  private readonly sides = wallMesh();
  private readonly rest = wallMesh();
  private readonly origin: Origin;

  constructor(origin: Origin) {
    this.origin = origin;
  }

  /** Adds a vertex; returns its index. */
  private vertex(mesh: Mesh, [e, n]: P2, h: number, normal: Vec3, u: number, v: number, wall: readonly number[]): number {
    mesh.positions.push(e - this.origin.e0, h, this.origin.n0 - n);
    mesh.normals.push(...normal);
    mesh.uvs.push(u, v);
    mesh.attributes[WALL_ATTRIBUTE]!.values.push(...wall);
    return mesh.positions.length / 3 - 1;
  }

  /** Adds a piece of one side of a wall with its half of the top, and a face where the wall is cut. Returns its length. */
  add(piece: readonly Spot[], look: WallLook, cut: { start: boolean; end: boolean }): number {
    const outer = (s: Spot): P2 => [s.p[0] + s.shift[0], s.p[1] + s.shift[1]];
    // (a side without a length would have no direction)
    const picks = needed(piece).filter((k, i, all) => !i || Math.hypot(...sub(outer(piece[k]!), outer(piece[all[i - 1]!]!))) > 1e-3);
    if (picks.length < 2) return 0;
    const wall = [WALL_LOOKS[look] / 255, hash(Math.round(piece[0]!.anchor[0] * 10), Math.round(piece[0]!.anchor[1] * 10), 5)];
    const at = picks.map((k) => outer(piece[k]!));
    const lengths = at.slice(1).map((q, i) => Math.hypot(...sub(q, at[i]!)));
    const normals = at.slice(1).map((q, i): P2 => [(q[1] - at[i]![1]) / lengths[i]!, -(q[0] - at[i]![0]) / lengths[i]!]);
    // the foot is straight below all stations between
    const feet = picks.map((k) => piece[k]!.foot);
    for (let i = 0; i + 1 < picks.length; i++) {
      const [ka, kb] = [picks[i]!, picks[i + 1]!];
      let under = 0;
      for (let k = ka + 1; k < kb; k++) under = Math.max(under, feet[i]! + ((feet[i + 1]! - feet[i]!) * (k - ka)) / (kb - ka) - piece[k]!.foot);
      feet[i]! -= under;
      feet[i + 1]! -= under;
    }
    const flat = (n: P2): Vec3 => {
      const l = Math.hypot(...n);
      return [n[0] / l, 0, -n[1] / l];
    };
    const up: Vec3 = [0, 1, 0];
    let along = 0;
    /** The upright edge that the next side begins with, and the same on the top: foot and top, side and middle. */
    let edge: [number, number] | undefined;
    let rim: [number, number] | undefined;
    for (let i = 0; i < normals.length; i++) {
      const next = normals[i + 1];
      const upright = (k: number, normal: Vec3): [number, number] => {
        const { top } = piece[picks[k]!]!;
        return [this.vertex(this.sides, at[k]!, feet[k]!, normal, along, feet[k]!, wall), this.vertex(this.sides, at[k]!, top, normal, along, top, wall)];
      };
      const over = (k: number): [number, number] => {
        const s = piece[picks[k]!]!;
        return [this.vertex(this.rest, at[k]!, s.top, up, along, 0, wall), this.vertex(this.rest, s.at, s.top, up, along, s.half, wall)];
      };
      const a = edge ?? upright(i, flat(normals[i]!));
      const ra = rim ?? over(i);
      along += lengths[i]!;
      // rounded where the wall bends softly, sharp at a corner
      const soft = next && next[0] * normals[i]![0] + next[1] * normals[i]![1] > 0.8;
      const b = upright(i + 1, flat(soft ? [next[0] + normals[i]![0], next[1] + normals[i]![1]] : normals[i]!));
      const rb = over(i + 1);
      const side = [a[0], b[0], b[1], a[1]];
      const top = [ra[0], rb[0], rb[1], ra[1]];
      for (const k of QUAD) {
        this.sides.indices.push(side[k]!);
        this.rest.indices.push(top[k]!);
      }
      edge = soft ? b : undefined;
      rim = rb;
    }
    const face = (s: Spot, start: boolean): void => {
      const [p, m] = [outer(s), s.at];
      const l = Math.hypot(...sub(m, p));
      if (l < 1e-3) return;
      // seen from beyond the end: from the middle to the side at the start, the other way round at the end
      const [x, y] = start ? [m, p] : [p, m];
      const n = flat([y[1] - x[1], -(y[0] - x[0])]);
      const v = [this.vertex(this.rest, x, s.foot, n, 0, s.foot, wall), this.vertex(this.rest, y, s.foot, n, l, s.foot, wall), this.vertex(this.rest, y, s.top, n, l, s.top, wall), this.vertex(this.rest, x, s.top, n, 0, s.top, wall)];
      for (const k of QUAD) this.rest.indices.push(v[k]!);
    };
    if (cut.start) face(piece[0]!, true);
    if (cut.end) face(piece[piece.length - 1]!, false);
    return along;
  }

  finish(): { mesh: Mesh; sides: number } {
    return sidesFirst(this.sides, this.rest);
  }
}

/** A mesh for the layer `walls`, empty. */
export function wallMesh(): Mesh {
  const m = new Mesh();
  m.attributes[WALL_ATTRIBUTE] = { size: 2, type: 'uint8n', values: [] };
  return m;
}

/** One mesh with the upright sides first, as walls-format.ts wants it; `sides` gets the rest. */
export function sidesFirst(mesh: Mesh, rest: Mesh): { mesh: Mesh; sides: number } {
  const sides = mesh.indices.length / 6;
  const base = mesh.positions.length / 3;
  for (const key of ['positions', 'normals', 'uvs'] as const) for (const v of rest[key]) mesh[key].push(v);
  for (const v of rest.attributes[WALL_ATTRIBUTE]!.values) mesh.attributes[WALL_ATTRIBUTE]!.values.push(v);
  for (const i of rest.indices) mesh.indices.push(base + i);
  return { mesh, sides };
}

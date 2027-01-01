/**
 * Open roofs of swissBUILDINGS3D: a building without walls, and the open part of a house, come as roof faces only, so
 * they hang in the air (`tools/map/README.md` "Layout", Open roofs). Here they get posts down to the ground, a thin
 * edge and an underside.
 *
 * - **Open** is the roof with no floor of any building below it. Near a floor it is the eaves of a house, and stays as
 *   it is; only where it reaches further than `EAVES` from every floor it is an open roof.
 * - The house holds the side that touches it: posts stand on the free sides only.
 * - A source that gives walls without floors (an OpenStreetMap import) does not say what is open: its buildings stay.
 */
import { boundingRect, pad, pointsBox, rectsOverlap, type Polygon, type Rect } from '../lib/geometry.ts';
import { cross3, normalize3, sub3, type Vec3 } from '../house/geometry.ts';
import { Mesh } from '../house/mesh.ts';
import type { Polyline3 } from './geopackage.ts';
import { buildingRect, type CityBuilding, type SurfaceType } from './citygml.ts';
import { featuresInRect, parseGpkg } from './geopackage.ts';
import { sample, type Grid } from './raster.ts';
import { fitTerrainToRoads, profileAt, type RoadNetwork } from './road-network.ts';
import { readRoads } from './road-rows.ts';
import { shiftCarriageways, SHIFT_REACH } from './road-shift.ts';
import { FOOT, laneRing, onLane, POST, POST_SIDE, posts, postSides, within, type Lane } from './roof-posts.ts';
import { centreStreets } from './street-shift.ts';
import { TerrainPosts, toWorld, type Origin } from './terrain.ts';
import { LAND_COVER, STREAM_WIDTH } from './world/ground.ts';
import { clipRing } from './world/navmap.ts';

type P2 = readonly [number, number];
/** E, N, H. */
type P3 = readonly [number, number, number];
type Triangle = readonly [P3, P3, P3];

/** The plan is looked at in squares of this size, m. */
const CELL = 0.25;
/** A roof that reaches less than this beyond the floor of its house is its eaves, m. */
export const EAVES = 2;
/** Wide roofs over a terrace or balconies need no posts either. A part that swissTLM3D does not know as open is an open roof from this on, m. */
export const WIDE_EAVES = 4;
/** swissTLM3D knows a part when its open outlines cover this much of it: they cover nearly all or nothing. */
const KNOWN = 0.3;
/** The corner of wide eaves lies further from the floor than their sides: an open part has at least this much beyond `EAVES`, m². */
const BEYOND = 1;
/** A plan of more squares than this (700 x 700 m) is not made: the sections of such a roof are looked at one by one, and one that is still larger stays as it is. */
const MOST = 8e6;
/** Sections of a roof this far from each other have nothing to do with each other, m. */
const APART = 10;
/** A floor this near touches the roof, m. */
const TOUCH = 0.6;
/** A house holds a roof that touches it up to this far over the top of the house, m. */
const REACH = 1;
/** So far from the house that holds a side no post is needed, m. */
const HELD = 1.5;
/** The smallest distance between two posts, m: half the side of a square as large as the part, within these limits. */
const LEAST = [1, 2.5] as const;
/** How far the outline may lie beside the squares of the plan, m. */
const SMOOTH = 0.35;
/** The thickness of an open roof, m. */
export const DEPTH = 0.2;
/** The map build digs the ground beside a road: a post goes down to the lowest ground this near, m. */
const AROUND = 3;
const DIRECTIONS = Array.from({ length: 8 }, (_, i): P2 => [Math.cos((i * Math.PI) / 4) * AROUND, Math.sin((i * Math.PI) / 4) * AROUND]);

/** Squares of the plan that hang together. */
type Cells = ReadonlySet<number>;

/** An open part of a roof. */
export interface OpenPart {
  /** Its outline, counter-clockwise, then its holes; LV95, not closed. */
  outline: Polygon;
  area: number;
  /** Whether a house holds a side of it. */
  held: boolean;
  /** Whether a place is away from that house. */
  free: (p: P2) => boolean;
  /** The roof over it, its free edges where they lie in the part (with a place inside the roof beside each), and its height over a place. */
  faces: Triangle[];
  edges: [P3, P3, P3][];
  roofAt: (e: number, n: number) => number;
  /** How far a place is from the house, m. */
  far: (e: number, n: number) => number;
  /** Whether a place lies in it. */
  has: (e: number, n: number) => boolean;
  /** Whether another roof lies between it and the ground. */
  roofBelow: (e: number, n: number) => boolean;
  /** Places for a single post, the best first: far from the house, or from the edges of a roof without one. */
  places: () => P2[];
}

/** The polygons of a surface type as triangles (the sheets have triangles; anything else is a fan around its first corner, as roofs and floors have no holes there). */
function trianglesOf(b: CityBuilding, type: SurfaceType): Triangle[] {
  return b.surfaces
    .filter((s) => s.type === type)
    .flatMap((s) => s.polygons)
    .flatMap(([r]) => {
      const at = (i: number): P3 => [r![i * 3]!, r![i * 3 + 1]!, r![i * 3 + 2]!];
      return Array.from({ length: r!.length / 3 - 2 }, (_, i): Triangle => [at(0), at(i + 1), at(i + 2)]);
    });
}

const turn = (a: P2 | P3, b: P2 | P3, e: number, n: number): number => (b[0] - a[0]) * (n - a[1]) - (b[1] - a[1]) * (e - a[0]);

/** The height of a triangle's plane over a place; undefined for a triangle that stands upright. */
function planeAt([a, b, c]: Triangle, e: number, n: number): number | undefined {
  const all = turn(a, b, c[0], c[1]);
  if (Math.abs(all) < 1e-6) return undefined;
  const [u, v] = [turn(b, c, e, n) / all, turn(c, a, e, n) / all];
  return u * a[2] + v * b[2] + (1 - u - v) * c[2];
}

/** A plan in squares of `CELL`. */
class Plan {
  readonly w: number;
  readonly h: number;
  readonly e0: number;
  readonly n0: number;

  constructor(box: Rect, margin: number) {
    this.e0 = box.minE - margin;
    this.n0 = box.minN - margin;
    this.w = Math.ceil((box.maxE + margin - this.e0) / CELL);
    this.h = Math.ceil((box.maxN + margin - this.n0) / CELL);
    // (before any array of this size is made)
    if (!(this.w * this.h <= MOST)) throw new Error(`a plan of ${this.w} x ${this.h} squares is too large`);
  }

  /** The square of a place, −1 outside. */
  at(e: number, n: number): number {
    const [x, y] = [Math.floor((e - this.e0) / CELL), Math.floor((n - this.n0) / CELL)];
    return x < 0 || y < 0 || x >= this.w || y >= this.h ? -1 : y * this.w + x;
  }

  middleOf(i: number): P2 {
    return [this.e0 + ((i % this.w) + 0.5) * CELL, this.n0 + (Math.floor(i / this.w) + 0.5) * CELL];
  }

  /** The squares with their middle under a triangle. */
  *under(t: Triangle): Generator<number> {
    const [a, b, c] = t;
    const way = Math.sign(turn(a, b, c[0], c[1]));
    if (!way) return;
    const clamp = (v: number, most: number): number => Math.min(most, Math.max(0, Math.floor(v / CELL)));
    const [x0, x1] = [clamp(Math.min(a[0], b[0], c[0]) - this.e0, this.w - 1), clamp(Math.max(a[0], b[0], c[0]) - this.e0, this.w - 1)];
    const [y0, y1] = [clamp(Math.min(a[1], b[1], c[1]) - this.n0, this.h - 1), clamp(Math.max(a[1], b[1], c[1]) - this.n0, this.h - 1)];
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const i = y * this.w + x;
        const [e, n] = this.middleOf(i);
        if (turn(a, b, e, n) * way >= -1e-9 && turn(b, c, e, n) * way >= -1e-9 && turn(c, a, e, n) * way >= -1e-9) yield i;
      }
  }

  *beside(i: number): Generator<number> {
    const x = i % this.w;
    if (x > 0) yield i - 1;
    if (x < this.w - 1) yield i + 1;
    if (i >= this.w) yield i - this.w;
    if (i < this.w * (this.h - 1)) yield i + this.w;
  }

  /** The distance of each square to the nearest that counts, m (Infinity without any). */
  distances(counts: (i: number) => boolean): Float64Array {
    const out = Float64Array.from({ length: this.w * this.h }, (_, i) => (counts(i) ? 0 : Infinity));
    lowerEnvelope(out, this.w, this.h, 1, this.w);
    lowerEnvelope(out, this.h, this.w, this.w, 1);
    return out.map((v) => Math.sqrt(v) * CELL);
  }

  /** The squares of a set in groups that hang together. */
  groups(all: Cells): Set<number>[] {
    const left = new Set(all);
    const out: Set<number>[] = [];
    for (const first of left) {
      left.delete(first);
      const group = new Set([first]);
      for (const i of group) for (const j of this.beside(i)) if (left.delete(j)) group.add(j);
      out.push(group);
    }
    return out;
  }

  /** The outlines of a group, with the group on their left: the outer one first. */
  outline(cells: Cells): Polygon {
    const wide = this.w + 1;
    const has = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < this.w && y < this.h && cells.has(y * this.w + x);
    const from = new Map<number, number[]>();
    const side = (x: number, y: number, u: number, v: number): void => {
      const k = y * wide + x;
      (from.get(k) ?? from.set(k, []).get(k)!).push(v * wide + u);
    };
    for (const i of cells) {
      const [x, y] = [i % this.w, Math.floor(i / this.w)];
      if (!has(x, y - 1)) side(x, y, x + 1, y);
      if (!has(x + 1, y)) side(x + 1, y, x + 1, y + 1);
      if (!has(x, y + 1)) side(x + 1, y + 1, x, y + 1);
      if (!has(x - 1, y)) side(x, y + 1, x, y);
    }
    const rings: [number, number][][] = [];
    for (const start of [...from.keys()]) {
      while (from.get(start)?.length) {
        const ring: number[] = [];
        let [k, came] = [start, 0];
        do {
          ring.push(k);
          const next = from.get(k)!;
          // (two squares that meet at a corner only: stay at the one that the line came along)
          const j = next.length > 1 ? Math.max(0, next.findIndex((t) => t - k === (Math.abs(came) === 1 ? came * wide : -came / wide))) : 0;
          const [to] = next.splice(j, 1) as [number];
          came = to - k;
          k = to;
        } while (k !== start);
        rings.push(ring.map((v): [number, number] => [this.e0 + (v % wide) * CELL, this.n0 + Math.floor(v / wide) * CELL]));
      }
    }
    const size = (r: readonly P2[]): number => Math.abs(r.reduce((s, p, i) => s + (p[0] - r[0]![0]) * (r[(i + 1) % r.length]![1] - r[0]![1]) - (r[(i + 1) % r.length]![0] - r[0]![0]) * (p[1] - r[0]![1]), 0));
    const plain = rings.map(simplified).filter((r) => r.length > 2).sort((a, b) => size(b) - size(a));
    // (a long roof thinner than `SMOOTH` keeps its outline as it is)
    return plain.length || cells.size * CELL * CELL < BEYOND ? plain : rings;
  }
}

/** Squared distances along the lines of a grid, from those across them (Felzenszwalb and Huttenlocher). `step`: from one square of a line to the next, `line`: from line to line. */
function lowerEnvelope(f: Float64Array, length: number, lines: number, step: number, line: number): void {
  const at = new Int32Array(length);
  const edge = new Float64Array(length + 1);
  const row = new Float64Array(length);
  for (let l = 0; l < lines; l++) {
    for (let i = 0; i < length; i++) row[i] = f[l * line + i * step]!;
    let k = -1;
    for (let i = 0; i < length; i++) {
      if (row[i] === Infinity) continue;
      let s = -Infinity;
      while (k >= 0) {
        const p = at[k]!;
        s = (row[i]! + i * i - row[p]! - p * p) / (2 * (i - p));
        if (s > edge[k]!) break;
        k--;
        s = -Infinity;
      }
      at[++k] = i;
      edge[k] = s;
      edge[k + 1] = Infinity;
    }
    if (k < 0) continue;
    for (let i = 0, j = 0; i < length; i++) {
      while (edge[j + 1]! < i) j++;
      f[l * line + i * step] = (i - at[j]!) ** 2 + row[at[j]!]!;
    }
  }
}

/** A ring without the corners that lie up to `SMOOTH` beside the line between others (Douglas and Peucker, from the two corners furthest apart). */
function simplified(ring: readonly [number, number][]): [number, number][] {
  const far = (from: P2): number => ring.reduce((best, p, i) => (Math.hypot(p[0] - from[0], p[1] - from[1]) > Math.hypot(ring[best]![0] - from[0], ring[best]![1] - from[1]) ? i : best), 0);
  const first = far(ring[0]!);
  const pts = [...ring.slice(first), ...ring.slice(0, first + 1)];
  const second = pts.reduce((best, p, i) => (Math.hypot(p[0] - pts[0]![0], p[1] - pts[0]![1]) > Math.hypot(pts[best]![0] - pts[0]![0], pts[best]![1] - pts[0]![1]) ? i : best), 0);
  const keep = new Set([0, second]);
  const todo: [number, number][] = [[0, second], [second, pts.length - 1]];
  for (const [i, j] of todo) {
    const [a, b] = [pts[i]!, pts[j]!];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let [most, at] = [SMOOTH, -1];
    for (let k = i + 1; k < j; k++) {
      const d = l ? Math.abs(turn(a, b, ...pts[k]!)) / l : Math.hypot(pts[k]![0] - a[0], pts[k]![1] - a[1]);
      if (d > most) [most, at] = [d, k];
    }
    if (at < 0) continue;
    keep.add(at);
    todo.push([i, at], [at, j]);
  }
  return [...keep].sort((a, b) => a - b).map((i) => pts[i]!);
}

/** The edges of some faces of a roof that no other face of it shares, each with the third corner of its face. */
function freeEdges(faces: readonly Triangle[], of: ReadonlySet<number>): [P3, P3, P3][] {
  const name = (p: P3): string => p.map((v) => Math.round(v * 50)).join();
  const key = (a: P3, b: P3): string => [name(a), name(b)].sort().join(' ');
  const sides = (t: Triangle): [P3, P3, P3][] => [[t[0], t[1], t[2]], [t[1], t[2], t[0]], [t[2], t[0], t[1]]];
  const count = new Map<string, number>();
  for (const t of faces) for (const [a, b] of sides(t)) count.set(key(a, b), (count.get(key(a, b)) ?? 0) + 1);
  return [...of].flatMap((k) => sides(faces[k]!).filter(([a, b]) => count.get(key(a, b)) === 1));
}

/** The stretch of an edge with the part beside it. */
function inPart([a, b, c]: [P3, P3, P3], has: (e: number, n: number) => boolean): [P3, P3, P3][] {
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (l < CELL / 2) return [];
  const n = Math.max(1, Math.round(l / CELL));
  const on = (t: number): P3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  // (a little way into the roof)
  const [e, m] = [b[1] - a[1], a[0] - b[0]].map((v) => (v / l) * CELL * Math.sign(turn(a, b, c[0], c[1])) * -1) as [number, number];
  let [first, last] = [-1, -1];
  for (let k = 0; k < n; k++) {
    const p = on((k + 0.5) / n);
    if (!has(p[0] + e, p[1] + m)) continue;
    if (first < 0) first = k;
    last = k;
  }
  return first < 0 ? [] : [[on(first / n), on((last + 1) / n), c]];
}

const topOf = (b: CityBuilding): number => Math.max(-Infinity, ...b.surfaces.filter((s) => s.type === 'roof').flatMap((s) => s.polygons.flatMap(([r]) => r!.filter((_, i) => i % 3 === 2))));

const has = (b: CityBuilding, type: SurfaceType): boolean => b.surfaces.some((s) => s.type === type);
const boxOf = (faces: readonly Triangle[]): Rect => pointsBox(faces.flat(2));
/** Whether a plan of some faces stays within `MOST`. */
const fits = (faces: readonly Triangle[]): boolean => {
  const r = pad(boxOf(faces), EAVES);
  return (Math.ceil((r.maxE - r.minE) / CELL) + 1) * (Math.ceil((r.maxN - r.minN) / CELL) + 1) <= MOST;
};

/** The faces of a roof in groups whose boxes lie more than `APART` from each other. */
function sections(faces: readonly Triangle[]): Triangle[][] {
  let out: { box: Rect; faces: Triangle[] }[] = [];
  for (const t of faces) {
    let all = { box: boxOf([t]), faces: [t] };
    // (a box that grew can meet one that it did not meet before)
    for (let met = true; met; ) {
      const beside = out.filter((o) => rectsOverlap(pad(all.box, APART), o.box));
      met = beside.length > 0;
      if (!met) break;
      out = out.filter((o) => !beside.includes(o));
      const boxes = [...beside.map((o) => o.box), all.box];
      all = {
        box: { minE: Math.min(...boxes.map((x) => x.minE)), minN: Math.min(...boxes.map((x) => x.minN)), maxE: Math.max(...boxes.map((x) => x.maxE)), maxN: Math.max(...boxes.map((x) => x.maxN)) },
        faces: [...beside.flatMap((o) => o.faces), ...all.faces],
      };
    }
    out.push(all);
  }
  return out.map((o) => o.faces);
}

/** The open parts of a building's roof. `near`: the buildings around it (it can be one of them); `outlines`: those of swissTLM3D for open buildings. */
export function openParts(b: CityBuilding, near: readonly CityBuilding[] = [], outlines: readonly Polygon[] = []): OpenPart[] {
  if (!has(b, 'roof') || has(b, 'other') || (has(b, 'wall') && !has(b, 'ground'))) return [];
  const faces = trianglesOf(b, 'roof');
  return (fits(faces) ? [faces] : sections(faces).filter(fits)).flatMap((of) => openPartsOf(b, of, near, outlines));
}

/** The foot of a building's walls, Infinity for one without walls. */
const footOf = (b: CityBuilding): number => b.surfaces.filter((s) => s.type === 'wall').reduce((low, s) => s.polygons.reduce((l, [r]) => r!.reduce((m, v, i) => (i % 3 === 2 ? Math.min(m, v) : m), l), low), Infinity);

/** The open parts of some faces of a building's roof. */
function openPartsOf(b: CityBuilding, faces: readonly Triangle[], near: readonly CityBuilding[], outlines: readonly Polygon[]): OpenPart[] {
  const plan = new Plan(boxOf(faces), EAVES);
  const size = plan.w * plan.h;
  // the lowest roof over each square
  const low = new Float64Array(size).fill(Infinity);
  const face = new Int32Array(size).fill(-1);
  faces.forEach((t, k) => {
    for (const i of plan.under(t)) {
      const z = planeAt(t, ...plan.middleOf(i))!;
      if (z < low[i]!) [low[i], face[i]] = [z, k];
    }
  });
  // the floors: 1 of a house that is high enough to hold the roof, 2 of a lower one
  const floor = new Uint8Array(size);
  // where another roof lies under this one
  const below = new Uint8Array(size);
  const lowest = Math.min(...faces.flat().map((p) => p[2]));
  for (const t of trianglesOf(b, 'ground')) for (const i of plan.under(t)) floor[i] = 1;
  const all = plan.e0 + plan.w * CELL;
  const around: Rect = { minE: plan.e0, minN: plan.n0, maxE: all, maxN: plan.n0 + plan.h * CELL };
  for (const o of near) {
    if (o.id === b.id || !rectsOverlap(buildingRect(o), around)) continue;
    const holds = topOf(o) > lowest - REACH;
    // (a building without a floor in the data has one at the foot of its walls, below its roof)
    const foot = has(o, 'ground') ? undefined : footOf(o);
    if (foot !== Infinity)
      for (const t of trianglesOf(o, foot === undefined ? 'ground' : 'roof')) for (const i of plan.under(t)) if (floor[i] !== 1 && (foot ?? planeAt(t, ...plan.middleOf(i))!) < Math.min(low[i]!, 1e9)) floor[i] = holds ? 1 : 2;
    for (const t of trianglesOf(o, 'roof')) for (const i of plan.under(t)) if (planeAt(t, ...plan.middleOf(i))! < low[i]! - DEPTH) below[i] = 1;
  }
  const open = new Set<number>();
  for (let i = 0; i < size; i++) if (face[i]! >= 0 && !floor[i]) open.add(i);
  if (!open.size) return [];
  const toHouse = plan.distances((i) => floor[i] === 1);
  const parts = plan.groups(open).flatMap((group): Set<number>[] => {
    if (![...group].some((i) => toHouse[i]! <= TOUCH)) return [group];
    const beyond = new Set([...group].filter((i) => toHouse[i]! > EAVES));
    const deep = new Set(plan.groups(beyond).filter((g) => g.size * CELL * CELL >= BEYOND).flatMap((g) => [...g]));
    if (!deep.size) return [];
    // with the roof between it and the house, but not the eaves along the other sides
    const away = plan.distances((i) => deep.has(i));
    return plan.groups(new Set([...group].filter((i) => away[i]! <= EAVES + CELL))).filter((cells) => {
      const all = [...cells];
      if (all.some((i) => toHouse[i]! > WIDE_EAVES)) return true;
      const known = all.filter((i) => outlines.some((o) => within(plan.middleOf(i), o)));
      return known.length >= KNOWN * all.length;
    });
  });
  return parts.flatMap((cells): OpenPart[] => {
    const outline = plan.outline(cells);
    if (!outline.length) return [];
    const touching = new Set<number>();
    for (const i of cells) if (toHouse[i]! <= TOUCH) touching.add(i);
    const toTouch = touching.size ? plan.distances((i) => touching.has(i)) : undefined;
    const own = new Set<number>();
    for (const i of cells) own.add(face[i]!);
    // (a face too narrow for a square)
    faces.forEach((t, k) => { if (cells.has(plan.at((t[0][0] + t[1][0] + t[2][0]) / 3, (t[0][1] + t[1][1] + t[2][1]) / 3))) own.add(k); });
    return [{
      outline,
      area: cells.size * CELL * CELL,
      held: touching.size > 0,
      free: (p) => !toTouch || (toTouch[plan.at(...p)] ?? Infinity) > HELD,
      faces: [...own].map((k) => faces[k]!),
      edges: freeEdges(faces, own).flatMap((x) => inPart(x, (e, n) => {
        const i = plan.at(e, n);
        // (also over a lower building, but not in the wall of the house)
        return (cells.has(i) || floor[i] === 2) && toHouse[i]! > CELL;
      })),
      roofAt: (e, n) => {
        const i = plan.at(e, n);
        return i < 0 || face[i]! < 0 ? Infinity : planeAt(faces[face[i]!]!, e, n)!;
      },
      far: (e, n) => toHouse[plan.at(e, n)] ?? Infinity,
      has: (e, n) => cells.has(plan.at(e, n)),
      roofBelow: (e, n) => below[plan.at(e, n)] === 1,
      places: () => {
        const from = toTouch ?? plan.distances((i) => !cells.has(i));
        return [...cells].sort((a, b) => from[b]! - from[a]!).map((i) => plan.middleOf(i));
      },
    }];
  });
}

/** A road, a path or a railway that no post stands on. */
export interface Way {
  /** Flat [E, N, H, …]. */
  points: readonly number[];
  width: number;
  /** On a bridge: one over the roof is not in the way. */
  carried: boolean;
}

/** The pieces of the ways at a part, each as a rectangle `side` m wider than the way, and longer at its ends for the bends. */
function lanesAt(part: OpenPart, ways: readonly Way[], side: number): Pick<Lane, 'ring'>[] {
  const box = pointsBox(part.outline[0]!.flatMap((p) => [...p, 0]));
  const roof = Math.max(...part.faces.flat().map((p) => p[2]));
  const out: Pick<Lane, 'ring'>[] = [];
  for (const { points: p, width, carried } of ways) {
    const w = width / 2 + side;
    for (let i = 0; i + 5 < p.length; i += 3) {
      const [a, b]: [P3, P3] = [[p[i]!, p[i + 1]!, p[i + 2]!], [p[i + 3]!, p[i + 4]!, p[i + 5]!]];
      if (Math.max(a[0], b[0]) + w < box.minE || Math.min(a[0], b[0]) - w > box.maxE || Math.max(a[1], b[1]) + w < box.minN || Math.min(a[1], b[1]) - w > box.maxN) continue;
      if (carried && Math.min(a[2], b[2]) > roof) continue;
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) > 0.01) out.push({ ring: laneRing(a, b, w, w) });
    }
  }
  return out;
}

/**
 * Where the posts of an open part stand, by the first of these rules that gives a place: at the free corners, along the
 * free edges and inside, with room beside the ways; the same close to the ways; one post as far from the house, or from
 * the edges, as the ways allow; all this in water or through another roof, which the rules before avoid; on a way (a
 * roof that covers nothing else and that no house holds). None: the house alone holds a part that lies over a way.
 */
export function postsOf(part: OpenPart, ways: readonly Way[], water: readonly Polygon[] = []): { at: P2[]; rule: 'free' | 'near' | 'one' | 'over' | 'on' | 'house' } {
  const [room, close] = [lanesAt(part, ways, POST_SIDE), lanesAt(part, ways, POST)];
  const least = Math.min(LEAST[1], Math.max(LEAST[0], Math.sqrt(part.area) / 2));
  const box = pad(boundingRect([part.outline]), 1);
  // (only what lies at the part: a lake has thousands of corners)
  const wet = water.map((w) => w.map((r) => clipRing(r.map(([e, n]): [number, number] => [e, n]), box)).filter((r, i) => !i || r.length > 2)).filter(([r]) => r!.length > 2);
  const corners = ([e, n]: P2): P2[] => [-POST, POST].flatMap((x) => [-POST, POST].map((y): P2 => [e + x, n + y]));
  // (the whole post under the roof)
  const under = (p: P2): boolean => corners(p).every((c) => part.has(...c));
  const clear = (p: P2): boolean => !corners(p).some((c) => part.roofBelow(...c) || wet.some((w) => within(c, w)));
  for (const fits of [clear, () => true]) {
    for (const [rule, lanes] of [['free', room], ['near', close]] as const) {
      const at = posts(part.outline, lanes, { free: (p) => under(p) && part.free(p) && fits(p), least });
      if (at.length) return { at, rule: fits === clear ? rule : 'over' };
    }
    const one = part.places().find((p) => !onLane(p, close) && fits(p));
    if (one) return { at: [one], rule: fits === clear ? 'one' : 'over' };
  }
  if (part.held) return { at: [], rule: 'house' };
  const at = posts(part.outline, [], { free: under, least });
  return { at: at.length ? at : part.places().slice(0, 1), rule: 'on' };
}

/** A flat side with four corners of its own, given in order around its edge as seen from outside. */
function side(mesh: Mesh, corners: readonly Vec3[]): void {
  const [a, b, c] = corners as [Vec3, Vec3, Vec3];
  const n = normalize3(cross3(sub3(b, a), sub3(c, a)));
  const base = mesh.positions.length / 3;
  for (const p of corners) {
    mesh.positions.push(...p);
    mesh.normals.push(...n);
  }
  mesh.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

/** The posts, the edge and the underside of an open part, in the world frame. `ground(e, n)`: the height of the terrain. */
export function supportOf(part: OpenPart, at: readonly P2[], ground: (e: number, n: number) => number, origin: Origin): Mesh {
  const mesh = new Mesh();
  const world = (p: P3, drop = 0): Vec3 => toWorld(origin, p[0], p[1], p[2] - drop);
  for (const t of part.faces) mesh.triangle(world(t[0], DEPTH), world(t[1], DEPTH), world(t[2], DEPTH), [0, -1, 0]);
  for (const [a, b, c] of part.edges) {
    // (with the roof on its left, so it faces away from it)
    const [p, q] = turn(a, b, c[0], c[1]) > 0 ? [a, b] : [b, a];
    side(mesh, [world(p, DEPTH), world(q, DEPTH), world(q), world(p)]);
  }
  for (const [e, n] of at) {
    const here = ground(e, n);
    // (no heights here)
    if (!Number.isFinite(here)) continue;
    const foot = Math.min(...[here, ...DIRECTIONS.map(([x, y]) => ground(e + x, n + y))].filter(Number.isFinite)) - FOOT;
    const middle = part.roofAt(e, n);
    // into the roof, but not through it
    const top = (x: number, y: number): number => Math.min(part.roofAt(x, y), middle + POST) - DEPTH / 2;
    // (it lies on the ground)
    if (middle - DEPTH <= here) continue;
    for (const w of postSides([e, n], foot, top)) side(mesh, w.map((p) => world(p)));
  }
  return mesh;
}

/** The kinds of building outlines (`objektart`) of swissTLM3D that are open. */
const OPEN_KINDS = new Set(['Offenes Gebaeude', 'Flugdach']);
/** The width of a railway track with its ballast, m. */
const TRACK = 3.4;

/** What swissTLM3D has for the open roofs of an area. */
export interface OpenRoofSources {
  outlines: { polygon: Polygon; rect: Rect }[];
  ways: Way[];
  /** Lakes, rivers and streams. */
  water: { polygon: Polygon; rect: Rect }[];
}

/** The lakes and rivers of swissTLM3D in an area, and the lines of its streams on the surface. */
export function readWater(gpkg: string, rect: Rect): { areas: Polygon[]; streams: Polyline3[] } {
  const read = (table: string, columns: readonly string[]) => featuresInRect(gpkg, table, columns, rect, 'geom', { optional: true }).filter((r) => r.geom instanceof Uint8Array);
  return {
    areas: read('tlm_bb_bodenbedeckung', ['objektart']).filter((r) => LAND_COVER[r.objektart as string] === 'water').flatMap((r) => parseGpkg(r.geom as Uint8Array).polygons),
    streams: read('tlm_gewaesser_fliessgewaesser', ['objektart', 'verlauf']).filter((r) => r.objektart === 'Fliessgewaesser' && r.verlauf === 'Oberirdisch').flatMap((r) => parseGpkg(r.geom as Uint8Array).lines),
  };
}

/** The roads and bridges of the road network as they are drawn: a bridge with its shoulders, at its own height. */
export const waysOf = (net: RoadNetwork): Way[] => net.lines.filter((l) => !l.tunnel).map((l) => ({ points: l.pts.flatMap(([e, n], i) => [e, n, profileAt(l.profile, l.cum[i]!).h]), width: l.carried ? 2 * l.ext : l.width, carried: l.carried }));

/** The height of the terrain at a place, NaN where there is none: with the road network as the terrain tiles have it, with its cuttings. */
export function groundOf(grid: Grid, rect: Rect, spacing: number, net?: RoadNetwork): (e: number, n: number) => number {
  const raw = (e: number, n: number): number => sample(grid, e, n);
  if (!net) return raw;
  const posts = new TerrainPosts(rect, spacing, grid);
  // (it has 0 where there are no heights)
  for (let j = 0, k = 0; j <= posts.ny; j++) for (let i = 0; i <= posts.nx; i++, k++) if (!Number.isFinite(raw(...posts.post(i, j)))) posts.heights[k] = Number.NaN;
  fitTerrainToRoads(posts, net);
  return (e, n) => {
    const h = posts.heightAt(e, n);
    return Number.isFinite(h) ? h : raw(e, n);
  };
}

/** Reads the outlines of open buildings, and the roads, paths and railways where they are drawn. */
export function readOpenRoofSources(gpkg: string, rect: Rect): OpenRoofSources {
  const read = (table: string, columns: readonly string[]) => featuresInRect(gpkg, table, columns, rect, 'geom', { optional: true }).flatMap((row) => (row.geom instanceof Uint8Array ? [{ row, shape: parseGpkg(row.geom) }] : []));
  const roads = shiftCarriageways(centreStreets(readRoads(gpkg, pad(rect, SHIFT_REACH)).lines)).filter((l) => rectsOverlap(pointsBox(l.points), rect));
  const water = readWater(gpkg, rect);
  const streams = water.streams.flatMap((l) => Array.from({ length: l.length / 3 - 1 }, (_, i): [P2, P2] => [[l[i * 3]!, l[i * 3 + 1]!], [l[i * 3 + 3]!, l[i * 3 + 4]!]]))
    .filter(([a, b]) => Math.hypot(b[0] - a[0], b[1] - a[1]) > 0.01)
    .map(([a, b]): Polygon => [laneRing(a, b, STREAM_WIDTH / 2, STREAM_WIDTH / 2).map(([e, n]) => [e, n])]);
  return {
    water: [...water.areas, ...streams].map((polygon) => ({ polygon, rect: boundingRect([polygon]) })),
    outlines: read('tlm_bauten_gebaeude_footprint', ['objektart']).flatMap(({ row, shape }) => (OPEN_KINDS.has(row.objektart as string) ? shape.polygons.map((polygon) => ({ polygon, rect: boundingRect([polygon]) })) : [])),
    ways: [
      ...roads.map(({ points, width, carried }): Way => ({ points, width, carried })),
      ...read('tlm_oev_eisenbahn', ['kunstbaute']).flatMap(({ row, shape }) => (row.kunstbaute === 'Tunnel' ? [] : shape.lines.map((points): Way => ({ points, width: TRACK, carried: String(row.kunstbaute).includes('Bruecke') })))),
    ],
  };
}

/** How many open parts a tile has, those by the rule that gave their posts (`postsOf`), and the posts. */
export type OpenRoofCounts = Record<'buildings' | 'parts' | 'posts' | ReturnType<typeof postsOf>['rule'], number>;
export const noOpenRoofs = (): OpenRoofCounts => ({ buildings: 0, parts: 0, posts: 0, free: 0, near: 0, one: 0, over: 0, on: 0, house: 0 });

/** The supports of a building's open parts as one mesh in the world frame, or undefined when it has none. `ground(e, n)`: the height of the terrain. */
export function openRoofSupport(b: CityBuilding, near: readonly CityBuilding[], from: OpenRoofSources, ground: (e: number, n: number) => number, origin: Origin, counts = noOpenRoofs()): Mesh | undefined {
  const box = buildingRect(b);
  const parts = openParts(b, near, from.outlines.filter((o) => rectsOverlap(o.rect, box)).map((o) => o.polygon));
  if (!parts.length) return undefined;
  const water = from.water.filter((w) => rectsOverlap(w.rect, box)).map((w) => w.polygon);
  const mesh = new Mesh();
  counts.buildings++;
  for (const part of parts) {
    const { at, rule } = postsOf(part, from.ways, water);
    counts.parts++;
    counts[rule]++;
    counts.posts += at.length;
    mesh.append(supportOf(part, at, ground, origin));
  }
  return mesh;
}

/**
 * The places of single cars in the car parks (tools/osm-additions/car-parks.ts): the mapped ones where there are any, else
 * rows that a rule lays into the area, with lanes to drive between them and a free way in from the street. The build decides
 * all of it, so every viewer has the same places. See tools/map/README.md, "Car parks".
 *
 * A car park is looked at on a fine grid. Several layouts are tried: rows along the ways that are mapped in it, and rows
 * and lanes in turn, in the directions of its edges. In each one a car drives in from the street over the grid, and a place
 * that it cannot get to goes. The layout with the most places is taken, or with as many as OpenStreetMap counts.
 */
import { pointInPolygon } from '../../house/geometry.ts';
import { boxOf, crosses, dot, left, overlap, plus, covers, type Box, type V } from '../../lib/box.ts';
import { boundingRect, pad, rectsOverlap, signedArea, type Polygon, type Rect } from '../../lib/geometry.ts';
import { distance, footOf, type P } from '../../lib/polyline.ts';
import type { MappedCarPark, MappedLane } from '../../osm-additions/car-parks.ts';
import { projectOnLine, type NetLine } from '../road-network.ts';
import { CLEAR as WALL_FROM_ROAD, MOST_SHIFT, SHIFT_FADE } from '../walls.ts';
import { simplify } from './navmap.ts';
import { PLACE, type MapObject } from './objects-format.ts';
import { CAR, Cells, isBy, meets, pointRect, ROAD_CLEAR, TRUNK } from './parking.ts';

/** The free width between two rows: a car turns into its place from there, m. The narrower one only where more places are mapped than fit with the usual one, or along a mapped way. */
const AISLES = [6, 5] as const;
const AISLE = AISLES[0];
/** The size of the grid, m. */
const CELL = 0.5;
/** Half the width that a vehicle needs to drive through, m. */
const DRIVE_HALF = 1.25;
/** How far beyond the edge of a car park its street can be, m. */
const STREET_REACH = 25;
/** Half the way in from there, and how far into the car park it stays free, m: one row, or two. */
const ENTRANCE_HALF = 2.75;
const ENTRANCE_DEPTHS = [6.5, 11.5] as const;
/** What the outline may cut off at the ends and the sides of a place, m: outlines are drawn by hand. */
const EDGE = 0.35;
/** The room between a car and a wall, m: walls are drawn a little thicker than their line. */
const WALL_CLEAR = 0.15;
/** Half the width that stays free on a mapped way, m. */
const LANE_HALF = 2.5;
/** A drawn street this near to a mapped way that runs along with it is the same way, m. */
const SAME_LANE = 5;
/** The layout along the mapped ways is the real one: another needs this many times its places, and less where their number is mapped. */
const LANES_FIRST = { usual: 1.4, counted: 1.15 } as const;
/** One with this share of its ground in buildings is on a roof or in a garage. */
const BUILT_OVER = 0.6;
/** What a place in a car park can take of its ground, m²: a mapped number of places that says otherwise is not believed. */
const PER_PLACE = [9, 80] as const;
/** The mapped places are all there are from this share of the mapped number on, or of the ground when nobody counted. */
const ALL_MAPPED = { counted: 0.8, ground: 0.38 } as const;
/** Two lines nearer than this are one, m. */
const SAME_LINE = 0.4;

/** Why a car park, or a place in it, has no car. */
export type NoPlace = 'no-way' | 'built-over' | 'on-road' | 'solid';

export interface CarParkCounts {
  parks: number;
  /** Those with at least one place. */
  used: number;
  mapped: number;
  guessed: number;
  /** The car parks with a believable mapped number: how many, that number, and the places they got. */
  counted: { parks: number; mapped: number; placed: number };
  left: Partial<Record<NoPlace, number>>;
}

export interface CarParkSources {
  /** The tile, whose west and south edges belong to it. */
  rect: Rect;
  origin: { e0: number; n0: number };
  parks: readonly MappedCarPark[];
  lanes: readonly MappedLane[];
  /** The drawn roads around the car parks. */
  roads: readonly NetLine[];
  /** What no car stands on or drives through: buildings, walls, barriers, traffic islands; and the parking beside the streets, which has its own places. */
  solid: readonly Polygon[];
  trees: readonly P[];
}

interface Place extends Box {
  osm: string | null;
  guessed: boolean;
  /** The row that it is in. */
  row: number;
}

const INSIDE = 1;
const SOLID = 2;
/** On a drawn road or a mapped way: no place there. */
const KEPT = 4;
/** Outside the car park, but a vehicle drives there. */
const WAY = 8;
/** A street, where it comes from. */
const STREET = 16;

/** The ground of a car park and around it, in squares; the same squares whatever tile looks at it. */
class Field {
  readonly w: number;
  readonly h: number;
  readonly flags: Uint8Array;
  private readonly x0: number;
  private readonly y0: number;

  constructor(r: Rect) {
    [this.x0, this.y0] = [Math.floor(r.minE / CELL), Math.floor(r.minN / CELL)];
    [this.w, this.h] = [Math.ceil(r.maxE / CELL) - this.x0 + 1, Math.ceil(r.maxN / CELL) - this.y0 + 1];
    this.flags = new Uint8Array(this.w * this.h);
  }

  /** The square at a place, or −1. */
  at(e: number, n: number): number {
    const [x, y] = [Math.floor(e / CELL) - this.x0, Math.floor(n / CELL) - this.y0];
    return x < 0 || y < 0 || x >= this.w || y >= this.h ? -1 : y * this.w + x;
  }

  middle(i: number): P {
    return [((i % this.w) + this.x0 + 0.5) * CELL, (Math.floor(i / this.w) + this.y0 + 0.5) * CELL];
  }

  /** The squares whose middle is in a rectangle. */
  each(r: Rect, visit: (i: number, p: P) => void): void {
    const [x0, x1] = [Math.max(0, Math.ceil(r.minE / CELL - 0.5) - this.x0), Math.min(this.w - 1, Math.floor(r.maxE / CELL - 0.5) - this.x0)];
    const [y0, y1] = [Math.max(0, Math.ceil(r.minN / CELL - 0.5) - this.y0), Math.min(this.h - 1, Math.floor(r.maxN / CELL - 0.5) - this.y0)];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) visit(y * this.w + x, [(x + this.x0 + 0.5) * CELL, (y + this.y0 + 0.5) * CELL]);
  }

  /** Those in an area. */
  fill(p: Polygon, flag: number): void {
    const r = boundingRect([p]);
    const y0 = Math.max(0, Math.ceil(r.minN / CELL - 0.5) - this.y0);
    for (let y = y0; y < this.h && (y + this.y0 + 0.5) * CELL <= r.maxN; y++) {
      const n = (y + this.y0 + 0.5) * CELL;
      const cuts: number[] = [];
      for (const ring of p)
        for (let i = 0; i < ring.length; i++) {
          const [a, b] = [ring[i]!, ring[(i + 1) % ring.length]!];
          if (a[1] > n !== b[1] > n) cuts.push(a[0] + ((b[0] - a[0]) * (n - a[1])) / (b[1] - a[1]));
        }
      cuts.sort((a, b) => a - b);
      for (let k = 0; k + 1 < cuts.length; k += 2)
        for (let x = Math.max(0, Math.ceil(cuts[k]! / CELL - 0.5) - this.x0); x < this.w && (x + this.x0 + 0.5) * CELL <= cuts[k + 1]!; x++) this.flags[y * this.w + x]! |= flag;
    }
  }

  /** Those within `half` of a line. */
  line(pts: readonly P[], half: number, flag: number): void {
    for (let i = 0; i + 1 < pts.length; i++) {
      const [a, b] = [pts[i]!, pts[i + 1]!];
      const [de, dn] = [b[0] - a[0], b[1] - a[1]];
      const l2 = de * de + dn * dn;
      this.each(pad({ minE: Math.min(a[0], b[0]), minN: Math.min(a[1], b[1]), maxE: Math.max(a[0], b[0]), maxN: Math.max(a[1], b[1]) }, half), (k, [e, n]) => {
        const t = l2 ? Math.max(0, Math.min(1, ((e - a[0]) * de + (n - a[1]) * dn) / l2)) : 0;
        if ((a[0] + de * t - e) ** 2 + (a[1] + dn * t - n) ** 2 <= half * half) this.flags[k]! |= flag;
      });
    }
  }

  /** The squares with a flag, and those nearer than `r` to one. */
  near(flag: number, r: number): Uint8Array {
    const out = new Uint8Array(this.flags.length);
    const n = Math.floor(r / CELL);
    const disc: [number, number][] = [];
    for (let y = -n; y <= n; y++) for (let x = -n; x <= n; x++) if (Math.hypot(x, y) * CELL <= r) disc.push([x, y]);
    this.flags.forEach((f, i) => {
      if (!(f & flag)) return;
      const [x, y] = [i % this.w, Math.floor(i / this.w)];
      for (const [dx, dy] of disc) if (x + dx >= 0 && x + dx < this.w && y + dy >= 0 && y + dy < this.h) out[i + dy * this.w + dx] = 1;
    });
    return out;
  }
}

const boxRect = (b: Box, more = 0): Rect => {
  const [e, n] = [0, 1].map((i) => b.half[0] * Math.abs(b.dir[i]!) + b.half[1] * Math.abs(b.dir[1 - i]!) + more);
  return { minE: b.at[0] - e!, minN: b.at[1] - n!, maxE: b.at[0] + e!, maxN: b.at[1] + n! };
};
const placeBox = (at: V, dir: V, half: V = [PLACE.length / 2, PLACE.width / 2]): Box => ({ at, dir, half });
const carIn = (b: Box): Box => ({ ...b, half: [CAR.length / 2, CAR.width / 2] });
/** Whether two places share ground, not only an edge or a strip of `slack` m along it. */
const clash = (a: Box, b: Box, slack = 0.05): boolean => distance(a.at, b.at) < 8 && overlap({ ...a, half: [a.half[0] - slack, a.half[1] - slack] }, b);
/** Places that are drawn by hand cover their neighbours by a little, m. */
const BY_HAND = 0.35;
/** Where a place is checked: from its middle to its ends and its sides. */
const SPOTS = [-1, -0.8, -0.6, -0.4, -0.2, 0, 0.2, 0.4, 0.6, 0.8, 1].flatMap((s) => [-1, -0.5, 0, 0.5, 1].map((t) => [s, t] as const));

/** Whether a way in at a place on the outline crosses no mapped place. */
const clear = (at: V, mapped: readonly Box[]): boolean => !mapped.some((b) => covers(b, at, ENTRANCE_HALF - 0.75));

/** One outline of a car park with what is around it. */
class Site {
  readonly field: Field;
  readonly polygon: Polygon;
  /** Too near to something solid for the middle of a vehicle. */
  private readonly tight: Uint8Array;
  /** The mapped ways in it that no drawn street stands for, and the drawn streets in it, with half their width. */
  readonly lanes: { pts: P[]; half: number }[] = [];
  /** The rectangles that stay free for the way in, by how deep they reach. */
  entrances: Box[] = [];
  readonly open: boolean;
  readonly builtOver: boolean;

  constructor(polygon: Polygon, src: CarParkSources, mapped: readonly Box[]) {
    this.polygon = polygon;
    const own = boundingRect([polygon]);
    const around = pad(own, STREET_REACH + 5);
    const field = (this.field = new Field(around));
    field.fill(polygon, INSIDE);
    for (const p of src.solid) {
      if (!rectsOverlap(boundingRect([p]), around)) continue;
      field.fill(p, SOLID);
      // (one narrower than a square has none of their middles)
      for (const ring of p) field.line([...ring, ring[0]!], 0.36, SOLID);
    }
    for (const t of src.trees) if (rectsOverlap(pointRect(t), around)) field.line([t, t], TRUNK + 0.3, SOLID);
    const roads = src.roads.filter((l) => !l.tunnel && l.pts.length > 1 && rectsOverlap(pad(boundingRect([[l.pts as [number, number][]]]), l.ext), around));
    const streets = roads.filter((l) => !l.carried && l.hw >= 1.2 && !/Weg|Spur/.test(l.kind));
    for (const l of roads) field.line(l.pts, Math.max(l.ext, l.hw + ROAD_CLEAR), KEPT | (l.carried ? SOLID : 0));
    for (const l of streets) field.line(l.pts, l.hw, STREET | WAY);
    // (a paved way of 2 m can lead there too)
    for (const l of roads) if (!l.carried && l.surface === 'paved' && l.hw >= 0.9) field.line(l.pts, DRIVE_HALF + 0.25, WAY);
    for (const { line } of src.lanes) {
      const pts = straightened(line);
      const mine = pts.slice(1).map((b, i): [P, P] => [pts[i]!, b]).filter(([a, b]) => rectsOverlap(pad(own, 1), pad(segmentRect(a, b), 0)) && !streets.some((s) => runsWith(a, b, s)));
      for (const [a, b] of mine) {
        field.line([a, b], LANE_HALF, KEPT);
        for (const part of this.inside(a, b)) this.lanes.push({ pts: part, half: 0 });
      }
      field.line(pts, DRIVE_HALF + 0.25, WAY);
    }
    for (const s of streets) {
      const pts = straightened(s.pts);
      for (let i = 1; i < pts.length; i++) for (const part of this.inside(pts[i - 1]!, pts[i]!)) this.lanes.push({ pts: part, half: s.ext });
    }
    this.lanes.sort((a, b) => distance(b.pts[0]!, b.pts[1]!) - distance(a.pts[0]!, a.pts[1]!) || a.pts[0]![0] - b.pts[0]![0] || a.pts[0]![1] - b.pts[0]![1]);
    this.tight = field.near(SOLID, DRIVE_HALF);
    let [ground, built] = [0, 0];
    for (const f of field.flags) if (f & INSIDE) (ground++, (built += f & SOLID ? 1 : 0));
    this.builtOver = built > BUILT_OVER * ground;
    // (beyond the border the map draws no roads: cars on their own in the fields say nothing)
    this.open = roads.some((l) => !l.carried) && (this.reaches(mapped) || this.connect(streets, mapped));
  }

  /** The parts of a segment in the car park, those long enough for a place. */
  private inside(a: P, b: P): P[][] {
    const n = Math.max(1, Math.ceil(distance(a, b) / CELL));
    const out: P[][] = [];
    let from: P | undefined;
    for (let k = 0; k <= n; k++) {
      const p: P = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
      const i = this.field.at(...p);
      const on = i >= 0 && (this.field.flags[i]! & INSIDE) > 0;
      if (on) from ??= p;
      if (from && (!on || k === n)) {
        if (distance(from, p) >= PLACE.width) out.push([from, p]);
        from = undefined;
      }
    }
    return out;
  }

  /** Whether a vehicle gets from a street into it as it is; and where, when no way is mapped that leads in. */
  private reaches(mapped: readonly Box[]): boolean {
    const reached = this.reach([]);
    const { flags } = this.field;
    let [all, got] = [0, 0];
    flags.forEach((f, i) => {
      if (!(f & INSIDE) || this.tight[i]) return;
      all++;
      if (reached[i]) got++;
    });
    if (got < 0.2 * all || !got) return false;
    if (!this.lanes.length) {
      // the place on its edge nearest to the street
      const door = this.edge().flatMap(({ at, into }) => {
        const [i, k] = [this.field.at(...plus(at, into, 1)), this.field.at(...plus(at, into, -1))];
        return i >= 0 && k >= 0 && reached[i] && reached[k] && clear(at, mapped) ? [{ at, into }] : [];
      });
      const middle: P = boxOf(this.polygon[0]!)?.at ?? this.polygon[0]![0]!;
      const best = door.sort((a, b) => distance(a.at, middle) - distance(b.at, middle) || a.at[0] - b.at[0] || a.at[1] - b.at[1])[0];
      if (best) this.enter(best.at, best.into);
    }
    return true;
  }

  private enter(at: V, into: V): void {
    this.entrances = ENTRANCE_DEPTHS.map((d) => ({ at: plus(at, into, d / 2 - 0.5), dir: into, half: [d / 2 + 0.5, ENTRANCE_HALF] }));
  }

  /** Points on its outline, with the unit vector into it. */
  private edge(): { at: V; into: V }[] {
    const ring = this.polygon[0]!;
    const turn = signedArea([...ring, ring[0]!]) > 0 ? 1 : -1;
    return ring.flatMap((a, i) => {
      const b = ring[(i + 1) % ring.length]!;
      const l = distance(a, b);
      const n = Math.max(1, Math.round(l / 2));
      return l < 0.5 ? [] : Array.from({ length: n }, (_, k) => ({ at: [a[0] + ((b[0] - a[0]) * (k + 0.5)) / n, a[1] + ((b[1] - a[1]) * (k + 0.5)) / n] as V, into: [(-(b[1] - a[1]) / l) * turn, ((b[0] - a[0]) / l) * turn] as V }));
    });
  }

  /** Lets a vehicle over the pavement or the strip of grass between it and the nearest street. */
  private connect(streets: readonly NetLine[], mapped: readonly Box[]): boolean {
    const ways = this.edge().flatMap(({ at, into }) => {
      const near = streets.flatMap((s) => {
        const f = footOf(s.pts, at);
        // (only what lies before this side)
        return f.d - s.hw < STREET_REACH && dot([f.at[0] - at[0], f.at[1] - at[1]], into) < 0 ? [{ to: f.at, d: f.d - s.hw }] : [];
      }).sort((a, b) => a.d - b.d)[0];
      return near ? [{ at, into, ...near }] : [];
    });
    ways.sort((a, b) => a.d - b.d || a.at[0] - b.at[0] || a.at[1] - b.at[1]);
    for (const { at, into, to } of ways) {
      if (!clear(at, mapped)) continue;
      const line = [to, at, plus(at, into, 2)];
      const n = Math.ceil(distance(to, at) / CELL);
      if (Array.from({ length: n + 4 }, (_, k): V => (k <= n ? [to[0] + ((at[0] - to[0]) * k) / n, to[1] + ((at[1] - to[1]) * k) / n] : plus(at, into, (k - n) * CELL))).some((p) => this.tight[this.field.at(...p)] !== 0)) continue;
      this.field.line(line, ENTRANCE_HALF, WAY);
      if (!this.reaches(mapped)) return false;
      this.enter(at, into);
      return true;
    }
    return false;
  }

  /** The squares that the middle of a vehicle gets to from the streets, with these places taken. */
  reach(taken: readonly Box[]): Uint8Array {
    const { flags, w, h } = this.field;
    const out = new Uint8Array(flags.length);
    const closed = Uint8Array.from(this.tight);
    for (const b of taken) this.field.each(boxRect(b, DRIVE_HALF), (i, p) => {
      if (covers(b, p, DRIVE_HALF - 0.05)) closed[i] = 1;
    });
    const queue: number[] = [];
    const go = (i: number): void => {
      if (out[i] || closed[i] || !(flags[i]! & (INSIDE | WAY))) return;
      out[i] = 1;
      queue.push(i);
    };
    for (let i = 0; i < flags.length; i++) {
      const [x, y] = [i % w, Math.floor(i / w)];
      // (a mapped way that goes on beyond what is looked at comes from a street too)
      if (flags[i]! & STREET || (flags[i]! & WAY && (x === 0 || y === 0 || x === w - 1 || y === h - 1))) go(i);
    }
    while (queue.length) {
      const i = queue.pop()!;
      const x = i % w;
      if (x > 0) go(i - 1);
      if (x < w - 1) go(i + 1);
      if (i >= w) go(i - w);
      if (i < w * (h - 1)) go(i + w);
    }
    return out;
  }

  /** Whether a vehicle that got to these squares can turn into a place: there is a lane behind its tail. */
  opens(reached: Uint8Array, b: Box): boolean {
    return [DRIVE_HALF + CELL, AISLES[1] / 2 + 0.75].every((d) => {
      const i = this.field.at(...plus(b.at, b.dir, -b.half[0] - d));
      return i >= 0 && reached[i] === 1;
    });
  }

  /** Whether a place lies in the car park, and on nothing else. */
  fits(b: Box): boolean {
    const side = left(b.dir);
    return SPOTS.every(([s, t]) => {
      const i = this.field.at(...plus(b.at, b.dir, s * (b.half[0] - EDGE), side, t * (b.half[1] - EDGE)));
      return i >= 0 && (this.field.flags[i]! & (INSIDE | SOLID | KEPT)) === INSIDE;
    });
  }
}

const segmentRect = (a: P, b: P): Rect => ({ minE: Math.min(a[0], b[0]), minN: Math.min(a[1], b[1]), maxE: Math.max(a[0], b[0]), maxN: Math.max(a[1], b[1]) });
/** A line without its small bends, so that the places along it stand in straight rows. */
function straightened(pts: readonly P[]): P[] {
  const flat = simplify(pts.flatMap((p) => [p[0], p[1]]), 2, 0.6);
  return Array.from({ length: flat.length / 2 }, (_, i): P => [flat[2 * i]!, flat[2 * i + 1]!]);
}
/** Whether a drawn street runs along a piece of a mapped way. */
const runsWith = (a: P, b: P, s: NetLine): boolean => [0.25, 0.75].every((t) => projectOnLine(s, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]).d < SAME_LANE);

/** The places one after the other along a line through their middles, `out` from their lane, where they fit. */
function rowAlong(site: Site, from: V, dir: V, length: number, out: V, taken: Cells<Box>, row: number, osm: string | null): Place[] {
  const places: Place[] = [];
  for (let s = PLACE.width / 2; s <= length - PLACE.width / 2 + 0.2; ) {
    const b = placeBox(plus(from, dir, s), out);
    if (site.fits(b) && ![...taken.near(b.at, 4)].some((o) => clash(b, o))) {
      places.push({ ...b, osm, guessed: true, row });
      s += PLACE.width;
    } else s += CELL / 2;
  }
  return places;
}

const cellsOf = (boxes: readonly Box[]): Cells<Box> => {
  const out = new Cells<Box>();
  for (const b of boxes) out.add(b, boxRect(b));
  return out;
};

/** Rows on both sides of the mapped ways and the streets in it, each way with a free width of `aisle`. */
function alongLanes(site: Site, mapped: readonly Place[], osm: string | null, aisle: number): Place[] {
  const out: Place[] = [];
  const taken = cellsOf(mapped);
  let row = 0;
  for (const { pts: [a, b], half } of site.lanes) {
    const l = distance(a!, b!);
    const dir: V = [(b![0] - a![0]) / l, (b![1] - a![1]) / l];
    for (const side of [left(dir), left([-dir[0], -dir[1]])]) {
      const places = rowAlong(site, plus(a!, side, Math.max(half, aisle / 2) + PLACE.length / 2), dir, l, side, taken, row++, osm);
      for (const p of places) taken.add(p, boxRect(p));
      out.push(...places);
    }
  }
  return out;
}

/** The directions that the rows can have: those of its longest edges, of its smallest rectangle and of the ways in it, and across them. */
function directionsOf(site: Site): V[] {
  const ring = site.polygon[0]!;
  const edges = ring.map((a, i) => [a, ring[(i + 1) % ring.length]!] as const).filter(([a, b]) => distance(a, b) > PLACE.length).sort((p, q) => distance(...q) - distance(...p)).slice(0, 2);
  const box = boxOf(ring);
  const found: V[] = [...(site.lanes[0] ? [site.lanes[0].pts as [P, P]] : []), ...edges].map(([a, b]) => [(b[0] - a[0]) / distance(a, b), (b[1] - a[1]) / distance(a, b)] as V);
  if (box) found.unshift(box.dir);
  const out: V[] = [];
  for (const d of found.flatMap((v) => [v, left(v)])) if (!out.some((o) => Math.abs(dot(o, d)) > Math.cos((4 * Math.PI) / 180))) out.push(d);
  return out;
}

/** Rows and lanes in turn across the whole car park, at every distance from its edge; with the ends of the rows and the way in free, or not. The places of the best one that a vehicle gets to. */
function inTurn(site: Site, mapped: readonly Place[], osm: string | null, wanted: number, aisle: number = AISLE, least = 1): Place[] {
  const period = aisle + 2 * PLACE.length;
  const ring = site.polygon[0]!;
  const taken = cellsOf(mapped);
  const tries: { places: Place[]; way: number }[] = [];
  for (const dir of directionsOf(site)) {
    const across = left(dir);
    const [s, t] = [dir, across].map((axis) => ring.map((p) => dot([p[0] - ring[0]![0], p[1] - ring[0]![1]], axis)));
    const [s0, s1, t0, t1] = [Math.min(...s!), Math.max(...s!), Math.min(...t!), Math.max(...t!)];
    for (let offset = 0; offset < period; offset++) {
      const rows: Place[][] = [];
      for (let lane = t0 - period + offset; lane < t1 + period; lane += period)
        for (const side of [-1, 1]) {
          const middle = lane + side * ((aisle + PLACE.length) / 2);
          if (middle < t0 || middle > t1) continue;
          const out: V = [across[0] * side, across[1] * side];
          const row = rowAlong(site, plus(ring[0]!, dir, s0, across, middle), dir, s1 - s0, out, taken, ROWS + rows.length, osm);
          rows.push(row.length >= least ? row : []);
        }
      if (!rows.some((r) => r.length)) continue;
      // (a lane across the ends of the rows, so that a car gets from one lane to the next)
      const along = (p: Box): number => dot([p.at[0] - ring[0]![0], p.at[1] - ring[0]![1]], dir);
      [[0, 0], [AISLE, 0], [0, AISLE], [AISLE, AISLE]].forEach(([before, after], way) => {
        const kept = rows.flatMap((r) => (r.length ? r.filter((p) => along(p) - along(r[0]!) >= before! && along(r[r.length - 1]!) - along(p) >= after!) : []));
        [undefined, ...site.entrances].forEach((door, k) => {
          const places = door ? kept.filter((p) => !overlap(p, door)) : kept;
          if (places.length) tries.push({ places, way: way * 4 + k });
        });
      });
    }
  }
  // (driving takes time: only the fullest of each kind)
  const tried = new Map<number, number>();
  let best: Place[] = [];
  for (const { places, way } of tries.sort((a, b) => b.places.length - a.places.length)) {
    if (places.length <= best.length || best.length >= wanted) break;
    const n = tried.get(way) ?? 0;
    if (n >= 3) continue;
    tried.set(way, n + 1);
    const got = reached(site, mapped, places);
    if (got.length > best.length) best = got;
  }
  return best;
}

/** The rows of `inTurn` are counted from here, those along the ways before. */
const ROWS = 1000;

/** Beside the rows along the ways a row has at least so many places: no single cars in the corners. */
const SHORT = 4;

/** The layout along the ways, with more rows where there is room beside it. */
function alongWays(site: Site, mapped: readonly Place[], osm: string | null, wanted: number): Place[] {
  const most = (a: Place[], b: Place[]): Place[] => (b.length > a.length ? b : a);
  const along = AISLES.map((a) => reached(site, mapped, alongLanes(site, mapped, osm, a))).reduce(most);
  if (!along.length || along.length >= wanted) return along;
  const more = inTurn(site, [...mapped, ...along], osm, wanted - along.length, AISLE, SHORT);
  return most(along, reached(site, mapped, [...along, ...more]));
}

/** Those of the places that a vehicle gets to. */
function reached(site: Site, mapped: readonly Place[], places: readonly Place[]): Place[] {
  const over = site.reach([...mapped, ...places]);
  return places.filter((p) => site.opens(over, p));
}

/** The nearest `count` places, without the smallest rows: from the ends of the rows. */
function only(places: readonly Place[], count: number): Place[] {
  const rows = new Map<number, Place[]>();
  for (const p of places) rows.set(p.row, [...(rows.get(p.row) ?? []), p]);
  let rest = places.length - count;
  const out: Place[] = [];
  for (const row of [...rows.values()].sort((a, b) => a.length - b.length)) {
    const go = Math.max(0, Math.min(row.length, rest));
    rest -= go;
    out.push(...row.slice(0, row.length - go));
  }
  return out;
}

/** The outline of a mapped place as a rectangle. One that leans to the side, as in a row at an angle, is only as wide as it is across its long sides, and as long as they are. */
function spaceBox(ring: readonly P[]): Box | undefined {
  if (ring.length !== 4) return boxOf(ring);
  const [a, b, c, d] = ring as [P, P, P, P];
  const [p, q] = distance(a, b) + distance(c, d) > distance(b, c) + distance(d, a) ? [[a, b], [d, c]] as const : [[b, c], [a, d]] as const;
  const [e, n] = [p[1][0] - p[0][0] + q[1][0] - q[0][0], p[1][1] - p[0][1] + q[1][1] - q[0][1]];
  const l = Math.hypot(e, n) / 2;
  if (l < 0.5) return undefined;
  const width = Math.abs(signedArea([...ring, a])) / l;
  return { at: [(a[0] + b[0] + c[0] + d[0]) / 4, (a[1] + b[1] + c[1] + d[1]) / 4], dir: [e / l / 2, n / l / 2], half: [l / 2, width / 2] };
}

/** The mapped place of a car, or the row of them that is mapped as one. */
function mappedPlaces(space: MappedCarPark, row: number): Place[] {
  const box = spaceBox(space.polygons[0]![0]!.slice(0, -1));
  if (!box || box.half[0] < 1.6 || box.half[1] < 0.8) return [];
  const [length, depth] = [2 * box.half[0], 2 * box.half[1]];
  const one = (at: V, dir: V, half: V): Place => ({ at, dir, half, osm: space.osm, guessed: false, row });
  if ((space.capacity ?? 1) === 1 && length < 7.5) return [one(box.at, box.dir, box.half)];
  // cars beside each other across its longer side, or one behind the other along it
  const parallel = depth < 3.4;
  const [usual, least] = parallel ? [5.5, 4.8] : [PLACE.width, 2.1];
  const mapped = space.capacity && length / space.capacity >= least && length / space.capacity < 2 * usual ? space.capacity : 0;
  const count = mapped || Math.max(1, Math.floor((length + 0.4) / usual));
  const [dir, half]: [V, V] = parallel ? [box.dir, [length / count / 2, box.half[1]]] : [left(box.dir), [Math.min(box.half[1], 3), length / count / 2]];
  return Array.from({ length: count }, (_, i) => one(plus(box.at, box.dir, ((i + 0.5) / count - 0.5) * length), dir, half));
}

/** Turns the mapped places so that the tail is towards the lane. */
function turned(site: Site, places: readonly Place[]): Place[] {
  const over = site.reach(places);
  return places.map((p) => {
    const back: Place = { ...p, dir: [-p.dir[0], -p.dir[1]] };
    return !site.opens(over, p) && site.opens(over, back) ? back : p;
  });
}

/** Whether a wall beside a car stands on a road as it is drawn: the walls job moves it off the road, so it can come to the car (walls.ts). */
function pushedOn(car: Box, wall: Polygon, roads: readonly NetLine[]): boolean {
  return wall.some((ring) => ring.some((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    if (!crosses(car, a, b, MOST_SHIFT + WALL_CLEAR)) return false;
    const n = Math.max(1, Math.ceil(distance(a, b)));
    return Array.from({ length: n + 1 }, (_, k): P => [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]).some((p) => distance(p, car.at) < SHIFT_FADE + CAR.length && roads.some((l) => footOf(l.pts, p).d < l.ext + WALL_FROM_ROAD));
  }));
}

interface Laid {
  places: Place[];
  left: Partial<Record<NoPlace, number>>;
  /** The mapped number of places, when it is believed. */
  capacity?: number;
}

/** The places in one car park. */
function layPark(park: MappedCarPark, src: CarParkSources, spaces: readonly MappedCarPark[]): Laid {
  const gone: Laid['left'] = {};
  const lose = (why: NoPlace, n = 1): void => void (n && (gone[why] = (gone[why] ?? 0) + n));
  const sizes = park.polygons.map((p) => p.reduce((s, r, i) => s + (i ? -1 : 1) * Math.abs(signedArea(r)), 0));
  const size = sizes.reduce((s, v) => s + v, 0);
  const capacity = park.capacity && size / park.capacity >= PER_PLACE[0] && size / park.capacity <= PER_PLACE[1] ? park.capacity : undefined;
  const places = park.polygons.flatMap((polygon, part): Place[] => {
    const inIt = spaces.filter((s) => {
      const b = boxOf(s.polygons[0]![0]!.slice(0, -1));
      return b && polygon.every((r, i) => pointInPolygon([b.at[0], b.at[1]], r) === (i === 0));
    });
    const mapped: Place[] = [];
    for (const p of inIt.flatMap((s, i) => mappedPlaces(s, -1 - i))) if (!mapped.some((o) => clash(p, o, BY_HAND))) mapped.push(p);
    const site = new Site(polygon, src, mapped);
    const own = site.open ? turned(site, mapped) : mapped;
    const share = capacity === undefined ? undefined : Math.max(1, Math.round((capacity * sizes[part]!) / size));
    const wanted = share === undefined ? Infinity : share - own.length;
    const ground = own.length * PLACE.length * PLACE.width;
    if (own.length && (share === undefined ? ground >= ALL_MAPPED.ground * sizes[part]! : own.length >= ALL_MAPPED.counted * share)) return own;
    if (!site.open || site.builtOver) {
      lose(site.builtOver ? 'built-over' : 'no-way');
      return own;
    }
    if (wanted <= 0) return own;
    const ways = alongWays(site, own, park.osm, wanted);
    let turns = ways.length >= wanted ? [] : inTurn(site, own, park.osm, wanted);
    if (share !== undefined && Math.max(ways.length, turns.length) < wanted) {
      const narrow = inTurn(site, own, park.osm, wanted, AISLES[1]);
      if (narrow.length > turns.length) turns = narrow;
    }
    const best = Math.min(turns.length, wanted) > LANES_FIRST[share === undefined ? 'usual' : 'counted'] * ways.length ? turns : ways;
    return [...own, ...(best.length > wanted ? only(best, wanted) : best)];
  });
  // on the ground as it is, no longer on the grid
  const kept = places.filter((p) => {
    const car = carIn(p);
    const near = pad(pointRect(car.at), CAR.length);
    const roads = src.roads.filter((l) => !l.tunnel && rectsOverlap(pad(boundingRect([[l.pts as [number, number][]]]), l.ext + CAR.length), pad(near, SHIFT_FADE)));
    const road = roads.some((l) => isBy(car, l.pts, Math.max(l.ext, l.hw + ROAD_CLEAR)));
    const solid = !road && (src.solid.some((s) => rectsOverlap(boundingRect([s]), near) && (meets(car, s, -WALL_CLEAR) || pushedOn(car, s, roads))) || src.trees.some((t) => covers(car, t, TRUNK)));
    if (road || solid) lose(road ? 'on-road' : 'solid');
    return !road && !solid;
  });
  return { places: kept, left: gone, ...(capacity === undefined ? {} : { capacity }) };
}

const cm = (v: number): number => Math.round(v * 100) / 100;
const TURN = 2 * Math.PI;

/** The lines on both sides of the places, each once. */
function linesOf(places: readonly Place[]): (MapObject['lines'] | undefined)[] {
  const drawn: { at: V; dir: V }[] = [];
  return places.map((p) => {
    const [l, r] = [1, -1].map((side) => {
      const at = plus(p.at, left(p.dir), side * p.half[1]);
      if (drawn.some((o) => distance(o.at, at) < SAME_LINE && Math.abs(dot(o.dir, p.dir)) > 0.95)) return false;
      drawn.push({ at, dir: p.dir });
      return true;
    });
    return l && r ? 'both' : l ? 'left' : r ? 'right' : undefined;
  });
}

/** The parking spaces of the car parks that lie in one tile. */
export function placeCarParks(src: CarParkSources): { objects: MapObject[]; counts: CarParkCounts } {
  const { rect, origin } = src;
  const inside = ([e, n]: P): boolean => e >= rect.minE && e < rect.maxE && n >= rect.minN && n < rect.maxN;
  const counts: CarParkCounts = { parks: 0, used: 0, mapped: 0, guessed: 0, counted: { parks: 0, mapped: 0, placed: 0 }, left: {} };
  const objects: MapObject[] = [];
  const spaces = src.parks.filter((p) => p.kind === 'space');
  const others: Place[] = [];
  for (const park of src.parks) {
    if (park.kind !== 'park' || !rectsOverlap(boundingRect(park.polygons), rect)) continue;
    const box = boundingRect(park.polygons);
    const laid = layPark(park, { ...src, solid: src.solid.filter((s) => rectsOverlap(boundingRect([s]), pad(box, STREET_REACH + 5))) }, spaces.filter((s) => rectsOverlap(boundingRect(s.polygons), box)));
    // (two car parks can lie on each other)
    const places = laid.places.filter((p) => !others.some((o) => clash(p, o, BY_HAND)));
    others.push(...places);
    if (inside(park.polygons[0]![0]![0]!)) {
      counts.parks++;
      if (places.length) counts.used++;
      if (laid.capacity !== undefined) {
        counts.counted.parks++;
        counts.counted.mapped += laid.capacity;
        counts.counted.placed += places.length;
      }
      for (const [why, n] of Object.entries(laid.left) as [NoPlace, number][]) counts.left[why] = (counts.left[why] ?? 0) + n;
    }
    const lines = park.unpaved ? [] : linesOf(places);
    places.forEach((p, i) => {
      if (!inside(p.at)) return;
      counts[p.guessed ? 'guessed' : 'mapped']++;
      const usual = Math.abs(p.half[0] - PLACE.length / 2) < 0.05 && Math.abs(p.half[1] - PLACE.width / 2) < 0.05;
      objects.push({
        kind: 'parking-space',
        ...(p.osm ? { osm: p.osm } : {}),
        x: cm(p.at[0] - origin.e0),
        z: cm(origin.n0 - p.at[1]),
        heading: cm((Math.atan2(p.dir[0], p.dir[1]) + TURN) % TURN),
        ...(lines[i] ? { lines: lines[i], ...(usual ? {} : { length: cm(2 * p.half[0]), width: cm(2 * p.half[1]) }) } : {}),
        ...(p.guessed ? { guessed: ['place'] } : {}),
      });
    });
  }
  return { objects, counts };
}

const WHY: Readonly<Record<NoPlace, string>> = { 'no-way': 'car parks that no street leads to', 'built-over': 'on a roof or in a garage', 'on-road': 'places on a road or a path', solid: 'places in a building, a wall or a tree' };

/** The counts of several tiles in words, for the build log. */
export function carParksLine(list: readonly CarParkCounts[]): string | undefined {
  const sum = (f: (c: CarParkCounts) => number): number => list.reduce((s, c) => s + f(c), 0);
  if (!sum((c) => c.parks)) return undefined;
  const why = (Object.keys(WHY) as NoPlace[]).map((k) => [k, sum((c) => c.left[k] ?? 0)] as const).filter(([, n]) => n);
  return `objects: ${sum((c) => c.mapped)} mapped and ${sum((c) => c.guessed)} guessed places in ${sum((c) => c.used)} of ${sum((c) => c.parks)} car parks; ${sum((c) => c.counted.placed)} places where OpenStreetMap counts ${sum((c) => c.counted.mapped)} (${sum((c) => c.counted.parks)} car parks)${why.length ? `; left out: ${why.map(([k, n]) => `${n} ${WHY[k]}`).join(', ')}` : ''}`;
}

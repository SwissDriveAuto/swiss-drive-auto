/**
 * The places of single cars in the mapped parking beside the streets
 * (tools/osm-additions/areas.ts), and the pieces of the streets whose parking
 * is mapped. The build decides all that the map can decide, so every viewer
 * has the same places. See tools/map/README.md, "Mapped parking".
 *
 * An area is cut into pieces that are nearly rectangles, each piece gets a row
 * of places along its street, and a place goes when its car would stand on
 * another road, in a wall, a tree, a traffic island, at a bus stop, or leave
 * too little room to drive.
 */
import { pointInPolygon } from '../../house/geometry.ts';
import { signedArea, type Polygon, type Rect } from '../../lib/geometry.ts';
import { distance, type P } from '../../lib/polyline.ts';
import type { MappedArea, MappedStreet, Orientation } from '../../osm-additions/format.ts';
import { directionAt, projectOnLine, type NetLine } from '../road-network.ts';
import type { MapObject } from './objects-format.ts';

/** A parked car, m (viewer/src/street-life.ts draws one of 4.1 × 1.75 m). */
export const CAR = { length: 4.2, width: 1.8 } as const;
/** An area less deep than this has cars along the street, a deeper one across it (of 640 areas in two blocks whose tag says it, nearly all agree), m. */
const PARALLEL_DEPTH = 3.4;
/** From this depth on an area across the street has two rows, m. */
const TWO_ROWS = 9.5;
/** Along the street: how much a car takes, and the least when the mapped number of places says so, m. */
const PITCH: Readonly<Record<Orientation, readonly [usual: number, least: number]>> = { parallel: [5.5, 4.8], perpendicular: [2.5, 2.25], diagonal: [3.4, 2.9] };
/** This much of a street stays free to drive, m (a narrower one: all of it). */
export const FREE_WIDTH = 3.5;
/** A car that takes more goes at most this far out of the street, m. */
const MOVE_OUT = 1.2;
/** Between two cars on both sides of a street a vehicle needs this much of its length to go from one side to the other, m. */
const GAP_ALONG = 8;
/** The street of a place is this near to it, m. */
const STREET_REACH = 15;
/** Lines that turn away from each other by less run the same way. */
const SAME_WAY = Math.cos((30 * Math.PI) / 180);
/** A car keeps this far from another road, m. */
const ROAD_CLEAR = 0.3;
/** No car this far along the street from a bus stop on its side, m. */
const STOP_CLEAR = 8;
/** A trunk needs this much, m. */
const TRUNK = 0.4;
/** The pieces of a street with mapped parking are at most this long, m. */
export const STREET_PIECE = 40;

/** Why a place has no car. */
export type NoSpace = 'no-road' | 'on-road' | 'room' | 'solid' | 'bus-stop' | 'double';

export interface ParkingCounts {
  areas: number;
  placed: number;
  left: Partial<Record<NoSpace, number>>;
}

export interface ParkingSources {
  /** The tile, whose west and south edges belong to it. */
  rect: Rect;
  origin: { e0: number; n0: number };
  areas: readonly MappedArea[];
  streets: readonly MappedStreet[];
  /** The drawn roads near the tile. */
  lines: readonly NetLine[];
  /** What no car stands on: buildings, traffic islands. */
  solid: readonly Polygon[];
  trees: readonly P[];
  /** The bus stops as they stand. */
  stops: readonly P[];
}

type V = readonly [number, number];
const dot = (a: V, b: V): number => a[0] * b[0] + a[1] * b[1];
const plus = (p: V, a: V, s: number, b: V = [0, 0], t = 0): V => [p[0] + a[0] * s + b[0] * t, p[1] + a[1] * s + b[1] * t];

/** A rectangle: its middle, the unit vector along it, and half its length and width. */
interface Box {
  at: V;
  dir: V;
  half: V;
}
const left = ([e, n]: V): V => [-n, e];
/** Its corners, the middles of its sides and its middle. */
const pointsOf = ({ at, dir, half }: Box, more = 0): V[] => [-1, 0, 1].flatMap((a) => [-1, 0, 1].map((b) => plus(at, dir, a * (half[0] + more), left(dir), b * (half[1] + more))));
const covers = ({ at, dir, half }: Box, p: V, more: number): boolean => {
  const d: V = [p[0] - at[0], p[1] - at[1]];
  return Math.abs(dot(d, dir)) < half[0] + more && Math.abs(dot(d, left(dir))) < half[1] + more;
};
/** Whether two rectangles share ground: no side of one has all of the other beyond it. */
function overlap(a: Box, b: Box): boolean {
  const d: V = [b.at[0] - a.at[0], b.at[1] - a.at[1]];
  const reach = (o: Box, axis: V): number => o.half[0] * Math.abs(dot(o.dir, axis)) + o.half[1] * Math.abs(dot(left(o.dir), axis));
  return [a.dir, left(a.dir), b.dir, left(b.dir)].every((axis) => Math.abs(dot(d, axis)) < reach(a, axis) + reach(b, axis));
}

/** The smallest rectangle round a ring, along one of its edges. */
function boxOf(ring: readonly P[]): Box | undefined {
  let best: Box | undefined;
  for (let i = 0; i < ring.length; i++) {
    const [a, b] = [ring[i]!, ring[(i + 1) % ring.length]!];
    const l = distance(a, b);
    if (l < 0.3) continue;
    const dir: V = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    const [s, t] = [dir, left(dir)].map((axis) => ring.map((p) => dot([p[0] - a[0], p[1] - a[1]], axis)));
    const [s0, s1, t0, t1] = [Math.min(...s!), Math.max(...s!), Math.min(...t!), Math.max(...t!)];
    const half: V = [(s1 - s0) / 2, (t1 - t0) / 2];
    if (!best || half[0] * half[1] < best.half[0] * best.half[1] - 1e-6) best = { at: plus(a, dir, (s0 + s1) / 2, left(dir), (t0 + t1) / 2), dir, half };
  }
  return best && best.half[1] > best.half[0] ? { at: best.at, dir: left(best.dir), half: [best.half[1], best.half[0]] } : best;
}

/** The part of a ring where `side` is not negative. */
function clip(ring: readonly P[], side: (p: P) => number): P[] {
  return ring.flatMap((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    const [u, v] = [side(a), side(b)];
    const cross: P[] = u * v < 0 ? [[a[0] + ((b[0] - a[0]) * u) / (u - v), a[1] + ((b[1] - a[1]) * u) / (u - v)]] : [];
    return u >= 0 ? [a, ...cross] : cross;
  });
}

/** The rectangles of an area: one that bends with its street is halved until its pieces fill theirs. */
export function piecesOf(ring: readonly P[], depth = 0): Box[] {
  const open = distance(ring[0]!, ring[ring.length - 1]!) < 1e-6 ? ring.slice(0, -1) : ring;
  const box = open.length > 2 ? boxOf(open) : undefined;
  if (!box || box.half[1] < 0.6) return [];
  const share = Math.abs(signedArea([...open, open[0]!])) / (4 * box.half[0] * box.half[1]);
  if (share > 0.82 || depth > 4 || box.half[0] < 5) return share > 0.4 ? [box] : [];
  return [1, -1].flatMap((s) => piecesOf(clip(open, (p) => s * dot([p[0] - box.at[0], p[1] - box.at[1]], box.dir)), depth + 1));
}

const isStreet = (l: NetLine): boolean => l.surface === 'paved' && !l.tunnel && !/Weg|Spur/.test(l.kind);

/** The street beside a place: the one whose edge is nearest, with the unit vector of the traffic on this side of it, and the one away from it. */
function streetAt(at: P, lines: readonly NetLine[], along?: V): { line: NetLine; travel: V; out: V } | undefined {
  let best: { line: NetLine; travel: V; out: V; gap: number } | undefined;
  for (const line of lines) {
    if (!isStreet(line)) continue;
    const { s, d, u } = projectOnLine(line, [...at]);
    if (d - line.hw > STREET_REACH || (best && d - line.hw >= best.gap)) continue;
    const dir = directionAt(line, s);
    if (along && Math.abs(dot(dir, along)) < SAME_WAY) continue;
    const right = u <= 0;
    best = { line, travel: right ? dir : [-dir[0], -dir[1]], out: right ? [dir[1], -dir[0]] : [-dir[1], dir[0]], gap: d - line.hw };
  }
  return best;
}

interface Space extends Box {
  osm: string;
  /** Its number in its area. */
  k: number;
  line: NetLine;
  /** The drawn pieces of its street beside it: a row of cars can go on past the end of one. */
  beside: readonly NetLine[];
}

/** The places of an area, before anything around them is asked; `lost`: it lies on no drawn street. */
function rowsOf(area: MappedArea, lines: readonly NetLine[]): { spaces: Space[]; lost: number } {
  const pieces = area.polygons.flatMap((p) => piecesOf(p[0]!));
  const spaces: Space[] = [];
  let lost = 0;
  for (const piece of pieces) {
    // the side of the piece that runs along the street: of a short one it can be the shorter side
    const own = [piece.dir, left(piece.dir)].map((axis) => streetAt(piece.at, lines, axis)).flatMap((s, i) => (s ? [{ ...s, i }] : [])).sort((a, b) => projectOnLine(a.line, [...piece.at]).d - a.line.hw - (projectOnLine(b.line, [...piece.at]).d - b.line.hw) || a.i - b.i)[0];
    if (!own) {
      lost++;
      continue;
    }
    const axis = own.i ? left(piece.dir) : piece.dir;
    const along: V = dot(axis, own.travel) < 0 ? [-axis[0], -axis[1]] : axis;
    const out: V = dot([along[1], -along[0]], own.out) < 0 ? left(along) : [along[1], -along[0]];
    const [length, depth] = [2 * piece.half[own.i ? 1 : 0]!, 2 * piece.half[own.i ? 0 : 1]!];
    const how = area.orientation ?? (depth < PARALLEL_DEPTH ? 'parallel' : 'perpendicular');
    const rows = how !== 'parallel' && depth >= TWO_ROWS ? 2 : 1;
    const [usual, least] = PITCH[how];
    let count = Math.max(length >= least - 0.3 ? 1 : 0, Math.floor((length + 0.4) / usual));
    // the mapped number of places, when it fits the length
    const mapped = area.capacity !== null && pieces.length === 1 ? Math.round(area.capacity / rows) : 0;
    if (mapped && length / mapped >= least) count = mapped;
    const nose: V = how === 'parallel' ? along : how === 'perpendicular' ? out : [(along[0] + out[0]) * Math.SQRT1_2, (along[1] + out[1]) * Math.SQRT1_2];
    for (let r = 0; r < rows; r++)
      for (let i = 0; i < count; i++)
        spaces.push({ osm: area.osm, k: spaces.length, line: own.line, beside: [own.line], at: plus(piece.at, along, ((i + 0.5) / count - 0.5) * length, out, rows > 1 ? (r - 0.5) * (depth / 2) : 0), dir: nose, half: [CAR.length / 2, CAR.width / 2] });
  }
  return { spaces, lost };
}

/** What a car takes of a road: from and to across it (left positive), and along it; undefined when it is beside it. */
function across(line: NetLine, car: Box): { u0: number; u1: number; s0: number; s1: number } | undefined {
  const at = pointsOf(car).map((p) => projectOnLine(line, [...p]));
  if (at.every(({ d }) => d >= line.hw)) return undefined;
  // a point off the outside of a bend, or of the joint of two pieces of a street, is as far across as it is from the line
  const on = at.flatMap(({ s, d, u }) => (Math.abs(Math.abs(u) - d) < 0.05 ? [{ s, u }] : d < line.hw ? [{ s, u: u < 0 ? -d : d }] : []));
  if (!on.length) return undefined;
  return { u0: Math.min(...on.map((q) => q.u)), u1: Math.max(...on.map((q) => q.u)), s0: Math.min(...on.map((q) => q.s)), s1: Math.max(...on.map((q) => q.s)) };
}

/** How much of a road must stay free. */
const needOf = (line: NetLine): number => Math.min(FREE_WIDTH, 2 * line.hw);

/** Whether an area reaches a car. */
const reaches = (p: Polygon, points: readonly V[], car: Box): boolean => points.some((q) => pointInPolygon([...q], p[0]!) && !p.slice(1).some((h) => pointInPolygon([...q], h))) || p[0]!.some((q) => covers(car, q, 0));

/** Puts a car clear of the street it takes too much of, and says what is in its way. */
function settle(space: Space, src: ParkingSources): Space | NoSpace {
  let car = space;
  /** What it takes of the widest free part of a road beyond what may be taken. */
  const excess = (line: NetLine, c: Box): number => {
    const on = across(line, c);
    return on ? needOf(line) - Math.max(line.hw + on.u0, line.hw - on.u1) : 0;
  };
  const same = (line: NetLine, c: Box): boolean => Math.abs(dot(directionAt(line, projectOnLine(line, [...c.at]).s), directionAt(space.line, projectOnLine(space.line, [...c.at]).s))) >= SAME_WAY;
  const near = src.lines.filter((l) => !l.tunnel && projectOnLine(l, [...space.at]).d < l.hw + 5);
  const beside = near.filter((l) => isStreet(l) && same(l, space));
  car = { ...car, beside: [...new Set([space.line, ...beside])] };
  // (roads that run the same way: the pieces of the street, or its two carriageways)
  const over = Math.max(0, ...beside.map((l) => excess(l, car)));
  if (over > 0) {
    if (over > MOVE_OUT) return 'room';
    const { s, u } = projectOnLine(space.line, [...car.at]);
    const dir = directionAt(space.line, s);
    const out: V = u > 0 ? left(dir) : [dir[1], -dir[0]];
    car = { ...car, at: plus(car.at, out, over + 0.02) };
    if (beside.some((l) => excess(l, car) > 0)) return 'room';
  }
  if (space.line.carried || near.some((l) => !beside.includes(l) && pointsOf(car, ROAD_CLEAR).some((p) => projectOnLine(l, [...p]).d < l.hw))) return 'on-road';
  const points = pointsOf(car);
  if (src.solid.some((p) => reaches(p, points, car)) || src.trees.some((t) => covers(car, t, TRUNK))) return 'solid';
  for (const line of car.beside) {
    const mine = projectOnLine(line, [...car.at]);
    const dir = directionAt(line, mine.s);
    const long = car.half[0] * Math.abs(dot(car.dir, dir)) + car.half[1] * Math.abs(dot(left(car.dir), dir));
    for (const stop of src.stops) {
      const q = projectOnLine(line, [...stop]);
      if (q.d < line.hw + 4 && q.u * mine.u >= 0 && Math.abs(q.s - mine.s) < STOP_CLEAR + long) return 'bus-stop';
    }
  }
  return car;
}

/** The order of two places where only one can stay: by their area, then their number in it. */
const before = (a: Space, b: Space): boolean => (a.osm === b.osm ? a.k < b.k : a.osm < b.osm);

/** Whether two cars on both sides of a street leave too little between them, on any piece of it. */
const narrow = (a: Space, b: Space): boolean =>
  [...a.beside, ...b.beside].some((line) => {
    const [p, q] = [across(line, a), across(line, b)];
    if (!p || !q || p.s0 > q.s1 + GAP_ALONG || q.s0 > p.s1 + GAP_ALONG) return false;
    const [low, high] = p.u0 + p.u1 < q.u0 + q.u1 ? [p, q] : [q, p];
    return Math.max(line.hw + low.u0, high.u0 - low.u1, line.hw - high.u1) < needOf(line);
  });

const cm = (v: number): number => Math.round(v * 100) / 100;
const TURN = 2 * Math.PI;

/** The parking spaces and the streets with mapped parking in one tile. */
export function placeParking(src: ParkingSources): { objects: MapObject[]; counts: ParkingCounts } {
  const { rect, origin } = src;
  const inside = ([e, n]: V): boolean => e >= rect.minE && e < rect.maxE && n >= rect.minN && n < rect.maxN;
  const counts: ParkingCounts = { areas: 0, placed: 0, left: {} };
  const leave = (at: V, why: NoSpace, n = 1): void => {
    if (n && inside(at)) counts.left[why] = (counts.left[why] ?? 0) + n;
  };
  const settled: Space[] = [];
  for (const area of src.areas) {
    if (area.kind !== 'parking') continue;
    const first = area.polygons[0]?.[0]?.[0];
    if (first && inside(first)) counts.areas++;
    const { spaces, lost } = rowsOf(area, src.lines);
    if (first) leave(first, 'no-road', lost);
    for (const s of spaces) {
      const r = settle(s, src);
      if (typeof r === 'string') leave(s.at, r);
      else settled.push(r);
    }
  }
  const objects: MapObject[] = [];
  const place = ([e, n]: V): { x: number; z: number } => ({ x: cm(e - origin.e0), z: cm(origin.n0 - n) });
  for (const s of settled) {
    if (!inside(s.at)) continue;
    // against all others, also those that a third one takes away: so every tile finds the same
    const others = settled.filter((o) => o !== s && distance(o.at, s.at) < 2 * STREET_REACH && before(o, s));
    const why = others.some((o) => overlap(o, s)) ? 'double' : others.some((o) => narrow(s, o)) ? 'room' : undefined;
    if (why) {
      leave(s.at, why);
      continue;
    }
    counts.placed++;
    objects.push({ kind: 'parking-space', osm: s.osm, ...place(s.at), heading: cm((Math.atan2(s.dir[0], s.dir[1]) + TURN) % TURN) });
  }
  for (const { osm, pts } of src.streets)
    for (let i = 0; i + 1 < pts.length; i++) {
      const [a, b] = [pts[i]!, pts[i + 1]!];
      const l = distance(a, b);
      const n = Math.ceil(l / STREET_PIECE);
      for (let k = 0; k < n; k++) {
        const at: V = [a[0] + ((b[0] - a[0]) * (k + 0.5)) / n, a[1] + ((b[1] - a[1]) * (k + 0.5)) / n];
        if (inside(at)) objects.push({ kind: 'parking-street', osm, ...place(at), heading: cm((Math.atan2(b[0] - a[0], b[1] - a[1]) + TURN) % Math.PI) % cm(Math.PI), length: cm(l / n) });
      }
    }
  return { objects, counts };
}

const WHY: Readonly<Record<NoSpace, string>> = { 'no-road': 'areas (or parts of them) at no drawn street', 'on-road': 'on another road or a bridge', room: `with less than ${FREE_WIDTH} m free to drive`, solid: 'in a building, a tree or a traffic island', 'bus-stop': 'at a bus stop', double: 'over another one' };

/** The counts of several tiles in words, for the build log. */
export function parkingLine(list: readonly ParkingCounts[]): string | undefined {
  const sum = (f: (c: ParkingCounts) => number): number => list.reduce((s, c) => s + f(c), 0);
  if (!sum((c) => c.areas)) return undefined;
  const why = (Object.keys(WHY) as NoSpace[]).map((k) => [k, sum((c) => c.left[k] ?? 0)] as const).filter(([, n]) => n);
  return `objects: ${sum((c) => c.placed)} places for cars in ${sum((c) => c.areas)} mapped parking areas beside the streets${why.length ? `; left out: ${why.map(([k, n]) => `${n} ${WHY[k]}`).join(', ')}` : ''}`;
}

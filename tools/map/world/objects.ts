/**
 * Puts mapped objects in their place on the drawn map (the layer `objects`).
 * An OpenStreetMap point fits the OpenStreetMap road, not the drawn one, and
 * only the build knows where the drawn road runs and how wide it is. The
 * rules are in tools/osm-import/README.md, "Matching".
 */
import type { Polygon, Rect } from '../../lib/geometry.ts';
import { distance, footOf, placeOn, type P } from '../../lib/polyline.ts';
import { MATCH_ANGLE, type MappedObject } from '../../osm-additions/format.ts';
import { pointInPolygon } from '../../house/geometry.ts';
import { directionAt, pointAt, projectOnLine, type NetLine } from '../road-network.ts';
import { CALMING, isCalming, OBJECT_KINDS, type CalmingKind, type MapObject, type ObjectKind } from './objects-format.ts';

/** A crossing is moved at most this far to the middle of its road, m. */
export const CROSSING_REACH = 8;
/** A drawn line is the one of a swissTLM3D line when it passes this close to it, m (the network moves lines a little where roads meet). */
const SAME_LINE = 1.5;
/** An object beside the road stands this far from its edge at least when it had to be moved, m. */
const VERGE = 0.5;
/** And is moved at most this far, m. */
const MOVE_REACH = 8;
/** A bus stop on a one-way road farther, from one side of it to the other, m. */
const STOP_REACH = 12;
/** Two roads this far apart in height cross each other on a bridge, m (a drawn line keeps the heights of its line of swissTLM3D). */
const SAME_HEIGHT = 2;
/** Parallel crossings closer than this are one, m: a road mapped as two carriageways and drawn as one has two. */
const ONE_CROSSING = 3;
/** An object beside the road looks to a street no farther than this from its middle, m. */
const LOOK_REACH = 20;
/** A traffic light goes back along its road at most this far to stand clear of the junction, m (cut.ts reads the lines as far). */
const LIGHT_REACH = 25;
/** And on at most this far, m. */
const LIGHT_ON = 8;
/** The lane of a light can lie this far beyond the drawn edge of its road, m. */
const LANE_REACH = 6;
/** A speed table this near to where roads meet is the whole junction, m: its ramps are on each road that leads there. */
const IN_JUNCTION = 3;
/** A raised junction reaches at most this far along a road, m: roads that part at a sharp angle have a long junction. */
const JUNCTION_REACH = 14;
/** The flat of a table begins this far before the junction, m. */
const BEFORE_JUNCTION = 0.5;
/** The middle of a crossing is this far before a junction, m (half its bars, viewer/src/street-life.ts `ZEBRA`). */
const CLEAR_CROSSING = 1.6;
/** Two cushions lie side by side on a road of this width, m: one for each direction. */
const TWO_CUSHIONS = 5;
/**
 * How each kind stands beside the road. `clear`: the room it needs beside the drawn width, m. `pushes`: how often it is
 * moved off a road, as beyond one there can be another. `looks`: what it turns to when OpenStreetMap has no direction.
 */
const BESIDE: Readonly<Partial<Record<ObjectKind, { clear: number; pushes: number; looks?: 'road' | 'street' }>>> = {
  'street-lamp': { clear: 0, pushes: 1, looks: 'road' },
  bench: { clear: VERGE, pushes: 3, looks: 'road' },
  fountain: { clear: 1, pushes: 3 },
  'bus-stop': { clear: VERGE, pushes: 3, looks: 'street' },
};

/** Why an object is not on the map. */
export type LeftOut = 'no-road' | 'unpaved' | 'double' | 'on-road' | 'in-building';

export interface ObjectCounts {
  /** On the map. */
  placed: number;
  /** Crossings without paint among them. */
  unmarked?: number;
  /** Moved by more than a decimetre. */
  moved: number;
  left: Partial<Record<LeftOut, number>>;
}

/** A line of swissTLM3D with its heights (NaN where it has none). */
export interface SourceLine {
  pts: readonly P[];
  zs: readonly number[];
}

export interface Placing {
  /** The tile, whose west and south edges belong to it. */
  rect: Rect;
  origin: { e0: number; n0: number };
  /** The mapped objects in the tile and a margin round it. */
  objects: readonly MappedObject[];
  /** The drawn lines near the tile. */
  lines: readonly NetLine[];
  /** The lines of swissTLM3D near the tile that objects name. */
  sources: ReadonlyMap<string, readonly SourceLine[]>;
  buildings: readonly Polygon[];
}

interface Placed {
  o: MappedObject;
  at: P;
  heading?: number;
  /** The drawn road a crossing or a speed table is on. */
  line?: NetLine;
  /** The size of a speed table and the like. */
  size?: Required<Pick<MapObject, 'length' | 'width' | 'height'>> & Pick<MapObject, 'guessed'>;
}

const cm = (v: number): number => Math.round(v * 100) / 100;
const HALF_TURN = Math.PI;
/** A direction (E, N) as radians clockwise from north. */
const bearing = ([e, n]: P): number => (Math.atan2(e, n) + 2 * HALF_TURN) % (2 * HALF_TURN);

/** The angle between two roads (their bearings), whichever way they run, 0 to π/2. */
const angleBetween = (a: number, b: number): number => Math.asin(Math.min(1, Math.abs(Math.sin(a - b))));
const PARALLEL = (MATCH_ANGLE * Math.PI) / 180;

/** Whether two drawn lines are one road: the same line, or two that meet (so at one height). */
const sameRoad = (a: NetLine, b: NetLine): boolean => a === b || a.nodes.some((n) => n >= 0 && b.nodes.includes(n));

/** The height `s` metres along a line. */
function heightOn(pts: readonly P[], zs: readonly number[], s: number): number {
  let from = 0;
  for (let i = 0; ; i++) {
    const l = distance(pts[i]!, pts[i + 1]!);
    if (s > from + l && i + 2 < pts.length) {
      from += l;
      continue;
    }
    return zs[i]! + (zs[i + 1]! - zs[i]!) * (l ? Math.max(0, Math.min(1, (s - from) / l)) : 0);
  }
}

/** The drawn road that an object of a road is on, and where. Without a match it is one of those that `guess` passes. */
function roadOf(o: MappedObject, open: readonly NetLine[], sources: Placing['sources'], guess: (l: NetLine) => boolean = (l) => l.surface === 'paved'): { line: NetLine; s: number } | LeftOut {
  const p: P = [o.e, o.n];
  const near = open.flatMap((line) => {
    const { s, d } = projectOnLine(line, [...p]);
    return d <= CROSSING_REACH ? [{ line, s, d }] : [];
  });
  let on: (typeof near)[number] | undefined;
  let best = Infinity;
  /** The height of its road, where its line of swissTLM3D is known. */
  let level: { d: number; height: number } | undefined;
  for (const { pts, zs } of o.uuid === null ? [] : (sources.get(o.uuid) ?? [])) {
    // the drawn line that runs where the line of swissTLM3D does: also in its direction (the other roads of a junction
    // start there too) and at its height (a bridge over it does not)
    const { s: along, at, d: away } = footOf(pts, p);
    const turn = bearing(placeOn(pts, along).dir);
    const height = heightOn(pts, zs, along);
    if (!level || away < level.d) level = { d: away, height };
    for (const c of near) {
      const { s, d } = projectOnLine(c.line, [...at]);
      if (d >= SAME_LINE || Math.abs(heightOn(c.line.pts, c.line.zs, s) - height) > SAME_HEIGHT) continue;
      const angle = angleBetween(bearing(directionAt(c.line, s)), turn);
      if (angle > Math.PI / 4) continue;
      // (at a bend the two can take different segments: a road that turns away counts only without a parallel one)
      const cost = d + (angle > PARALLEL ? SAME_LINE + angle : 0);
      if (cost < best) [best, on] = [cost, c];
    }
  }
  if (!on) {
    // the road has no match: the one drawn road that runs the same way here
    const turn = o.direction === null ? undefined : (o.direction * Math.PI) / 180;
    const same = near.filter(({ line, s }) => guess(line) && !(level && Math.abs(heightOn(line.pts, line.zs, s) - level.height) > SAME_HEIGHT) && (turn === undefined || angleBetween(bearing(directionAt(line, s)), turn) <= PARALLEL));
    // (where that road is cut in two, the end of the one piece lies beside the other)
    const beside = same.filter(({ line, s }) => s > 0 && s < line.length);
    if (beside.length > 1 || !same.length) return 'no-road';
    on = beside[0] ?? same.reduce((a, b) => (b.d < a.d ? b : a));
  }
  return on.line.surface === 'paved' ? on : 'unpaved';
}

/** The middle of the drawn road a crossing is on. */
function crossing(o: MappedObject, open: readonly NetLine[], sources: Placing['sources']): Placed | LeftOut {
  const on = roadOf(o, open, sources);
  if (typeof on === 'string') return on;
  return { o, at: pointAt(on.line, on.s), heading: alongRoad(directionAt(on.line, on.s)), line: on.line };
}

/** Along a road, 0 to π (rounded first: a road that runs north has 0, not π). */
const alongRoad = (dir: P): number => cm(bearing(dir) % HALF_TURN) % cm(HALF_TURN);

/**
 * A speed table and the like on the middle of its drawn road, from edge to edge. In a junction a table is the whole
 * junction: a piece along each road there, whose ramp lies outside of it (they overlap, and the viewer takes the higher
 * one). Near a junction it lies before it, as the crossing on it does. A cushion leaves room beside it: two on a wide road.
 */
function calming(o: MappedObject & { kind: CalmingKind }, open: readonly NetLine[], sources: Placing['sources']): Placed[] | LeftOut {
  const on = roadOf(o, open, sources);
  if (typeof on === 'string') return on;
  const { line } = on;
  const spec = CALMING[o.kind];
  const guessed = (['length', 'width', 'height'] as const).filter((k) => o[k] === undefined && (k !== 'width' || 'width' in spec));
  const size = (length: number, width: number): Placed['size'] => ({ length: cm(length), width: cm(width), height: o.height ?? spec.height, ...(guessed.length ? { guessed } : {}) });
  const length = o.length ?? spec.length;
  if ('width' in spec) {
    const width = o.width ?? spec.width;
    const at = pointAt(line, on.s);
    const dir = directionAt(line, on.s);
    const aside = 2 * line.hw >= TWO_CUSHIONS ? [line.hw / 2, -line.hw / 2] : [0];
    return aside.map((u) => ({ o, at: [at[0] + dir[1] * u, at[1] - dir[0] * u], heading: alongRoad(dir), line, size: size(length, width) }));
  }
  const last = on.s > line.length / 2;
  const node = line.nodes[last ? 1 : 0];
  const arms = node < 0 ? [] : open.filter(isStreet).flatMap((l) => l.nodes.flatMap((n, end) => (n === node ? [{ l, end }] : [])));
  const trim = line.trim[last ? 1 : 0];
  let { s } = on;
  if (arms.length > 2) {
    const away = last ? line.length - s : s;
    if (o.kind === 'speed-table' && o.length === undefined && away <= IN_JUNCTION) {
      return arms.map(({ l, end }): Placed => {
        const ramp = CALMING['speed-table'].ramp;
        const flat = Math.min(JUNCTION_REACH, l.length - ramp, Math.max(l.trim[end]!, ...arms.map((a) => (a.l === l ? 0 : a.l.hw))) + BEFORE_JUNCTION);
        const [from, to] = [-ramp, Math.max(flat, 0) + ramp];
        const [a, b] = [pointAt(l, end ? l.length : 0), pointAt(l, end ? l.length - to : to)];
        const dir: P = [(b[0] - a[0]) / to, (b[1] - a[1]) / to];
        const middle = (from + to) / 2;
        return { o, at: [a[0] + dir[0] * middle, a[1] + dir[1] * middle], heading: alongRoad(dir), line: l, size: size(to - from, 2 * l.hw) };
      });
    }
    // (the middle, where the crossing is, is clear of the junction)
    const least = trim + CLEAR_CROSSING;
    if (away < least && line.length > least) s = last ? line.length - least : least;
  }
  const dir = directionAt(line, s);
  return [{ o, at: pointAt(line, s), heading: alongRoad(dir), line, size: size(length, 2 * line.hw) }];
}

const inBuilding = (at: P, buildings: readonly Polygon[]): boolean => buildings.some(([outer, ...holes]) => pointInPolygon([...at], outer!) && !holes.some((h) => pointInPolygon([...at], h)));

/** A street for cars, not a footpath. */
const isStreet = (l: NetLine): boolean => l.surface === 'paved' && !/Weg|Spur/.test(l.kind);

/** `d` metres on along a line (back when negative), over its ends to the line that goes straight on. `way`: 1 when the traffic drives along the line, −1 against it. */
function onward(from: { line: NetLine; s: number; way: 1 | -1 }, d: number, open: readonly NetLine[]): { line: NetLine; s: number; way: 1 | -1 } | undefined {
  let { line, s, way } = from;
  s += way * d;
  // (not by the sign of d: at the end of a line, s can be over it by a rounding error when d is 0)
  const ahead = s > line.length === way > 0;
  // (a short line can be passed whole)
  for (let i = 0; i < 4 && (s < 0 || s > line.length); i++) {
    const last = line;
    const node = last.nodes[s < 0 ? 0 : 1];
    const over = s < 0 ? -s : s - last.length;
    // out of the line at this end
    const dir = bearing(directionAt(last, s < 0 ? 0 : last.length)) + (s < 0 ? HALF_TURN : 0);
    let turn = Math.PI / 4;
    for (const l of node < 0 ? [] : open) {
      const end = l === last || l.surface !== 'paved' ? -1 : l.nodes.indexOf(node);
      if (end < 0) continue;
      const out = bearing(directionAt(l, end ? l.length : 0)) + (end ? HALF_TURN : 0);
      const angle = Math.acos(Math.max(-1, Math.min(1, Math.cos(out - dir))));
      if (angle < turn) [turn, line, s, way] = [angle, l, end ? l.length - over : over, end > 0 === ahead ? -1 : 1];
    }
    if (line === last) return undefined;
  }
  return s < 0 || s > line.length ? undefined : { line, s, way };
}

/** The road that a light beside it is for: its lane has a way of its own in OpenStreetMap, but not on the map. */
function roadOfLane(o: MappedObject, travel: number, open: readonly NetLine[]): { line: NetLine; s: number } | undefined {
  let best: { line: NetLine; s: number; gap: number } | undefined;
  for (const line of open) {
    if (!isStreet(line)) continue;
    const { s, d, u } = projectOnLine(line, [o.e, o.n]);
    const turn = bearing(directionAt(line, s)) - travel;
    const right = Math.cos(turn) >= 0 ? -u : u;
    if (d - line.hw <= LANE_REACH && right > 0 && Math.abs(right - d) < 0.1 && angleBetween(turn, 0) <= PARALLEL && (!best || d - line.hw < best.gap)) best = { line, s, gap: d - line.hw };
  }
  return best;
}

/** The place just beyond the right edge of a road (`dir`: the way the traffic drives), and of the lanes drawn beside it as roads of their own; undefined when another road is there. */
function rightEdge(from: { line: NetLine; s: number }, dir: P, open: readonly NetLine[]): P | undefined {
  let on: { line: NetLine; s: number } | undefined = from;
  for (let i = 0; i < 3; i++) {
    const c = pointAt(on.line, on.s);
    const out = on.line.hw + VERGE;
    const at: P = [c[0] + dir[1] * out, c[1] - dir[0] * out];
    const over = open.map((line) => ({ line, ...projectOnLine(line, [...at]) })).filter(({ line, d }) => d < line.hw);
    if (!over.length) return at;
    on = over.find(({ line, s }) => line !== on!.line && isStreet(line) && angleBetween(bearing(directionAt(line, s)), bearing(dir)) <= PARALLEL);
    if (!on) return undefined;
  }
  return undefined;
}

/**
 * The post of a traffic light: at the right edge of its road, seen in the direction of its traffic. In a junction it goes
 * back along the road, or a little on, to the nearest place that is on no road, not in the drawn junction and in no building.
 */
function light(o: MappedObject, open: readonly NetLine[], sources: Placing['sources'], buildings: readonly Polygon[]): Placed | LeftOut {
  const travel = (o.direction! * Math.PI) / 180;
  let on = roadOf(o, open, sources, isStreet);
  if (on === 'no-road') on = roadOfLane(o, travel, open) ?? on;
  if (typeof on === 'string') return on;
  const from = { ...on, way: Math.cos(bearing(directionAt(on.line, on.s)) - travel) >= 0 ? (1 as const) : (-1 as const) };
  let why: LeftOut = 'on-road';
  for (let back = 0; back <= LIGHT_REACH; back++)
    // (on the far side of a side road only when that is much nearer)
    for (const d of back && back % 3 === 0 && back / 3 <= LIGHT_ON ? [-back, back / 3] : [-back]) {
      const p = onward(from, d, open);
      if (!p || p.s < p.line.trim[0] || p.s > p.line.length - p.line.trim[1]) continue;
      const dir = directionAt(p.line, p.s).map((v) => v * p.way) as [number, number];
      const at = rightEdge(p, dir, open);
      if (!at) continue;
      if (inBuilding(at, buildings)) why = 'in-building';
      else return { o, at, heading: (bearing(dir) + HALF_TURN) % (2 * HALF_TURN) };
    }
  return why;
}

/** Where an object beside the road stands, clear of the drawn roads and the buildings. */
function beside(o: MappedObject, open: readonly NetLine[], buildings: readonly Polygon[]): Placed | LeftOut {
  const { clear, pushes, looks } = BESIDE[o.kind]!;
  let at: P = [o.e, o.n];
  /** The road it is deepest in. */
  const over = (p: P) =>
    open
      .map((line) => ({ line, ...projectOnLine(line, [...p]) }))
      .filter(({ line, d }) => d < line.hw + clear - 1e-6)
      .sort((a, b) => a.line.hw - a.d - (b.line.hw - b.d))[0];
  let first: P | undefined;
  let reach = MOVE_REACH;
  if (o.kind === 'bus-stop' && o.direction !== null) {
    // on a one-way road: beyond the right edge, also when the drawn road lies beside the mapped one
    const travel = (o.direction * Math.PI) / 180;
    first = [Math.cos(travel), -Math.sin(travel)];
    reach = STOP_REACH;
    const road = open
      .filter(isStreet)
      .map((line) => ({ line, ...projectOnLine(line, [o.e, o.n]) }))
      .filter(({ line, s, d }) => d <= MOVE_REACH && angleBetween(bearing(directionAt(line, s)), travel) <= PARALLEL)
      .reduce<{ line: NetLine; s: number; d: number } | undefined>((a, b) => (a && a.d <= b.d ? a : b), undefined);
    if (road) {
      const c = pointAt(road.line, road.s);
      const far = road.line.hw + Math.max(VERGE, clear);
      if ((at[0] - c[0]) * first[0] + (at[1] - c[1]) * first[1] < far) at = [c[0] + first[0] * far, c[1] + first[1] * far];
    }
  }
  let on = over(at);
  for (let i = 0; on && i < pushes; i++, on = over(at)) {
    const c = pointAt(on.line, on.s);
    const dir = directionAt(on.line, on.s);
    // away from the middle; from the middle itself to the right
    let out: P = on.d > 0.01 ? [(at[0] - c[0]) / on.d, (at[1] - c[1]) / on.d] : [dir[1], -dir[0]];
    // (over a road beside the first one, not back onto that)
    if (first && out[0] * first[0] + out[1] * first[1] < -0.5) out = [-out[0], -out[1]];
    first ??= out;
    const far = on.line.hw + Math.max(VERGE, clear);
    at = [c[0] + out[0] * far, c[1] + out[1] * far];
  }
  if (on || distance(at, [o.e, o.n]) > reach) return 'on-road';
  if (inBuilding(at, buildings)) return 'in-building';
  if (o.direction !== null && o.kind !== 'bus-stop') return { o, at, heading: (o.direction * Math.PI) / 180 };
  if (!looks) return { o, at };
  let street: { line: NetLine; s: number; d: number } | undefined;
  for (const line of open) {
    if (looks === 'street' && !isStreet(line)) continue;
    const { s, d } = projectOnLine(line, [...at]);
    // to the edge: a wide road lights up sooner than a path beside it
    if (d - line.hw < (street ? street.d - street.line.hw : LOOK_REACH - line.hw)) street = { line, s, d };
  }
  if (!street) return { o, at };
  const c = pointAt(street.line, street.s);
  return { o, at, heading: bearing([c[0] - at[0], c[1] - at[1]]) };
}

/** The objects of one tile, and what became of those mapped in it. */
export function placeObjects({ rect, origin, objects, lines, sources, buildings }: Placing): { objects: MapObject[]; counts: Partial<Record<ObjectKind, ObjectCounts>> } {
  const inside = ([e, n]: P): boolean => e >= rect.minE && e < rect.maxE && n >= rect.minN && n < rect.maxN;
  const open = lines.filter((l) => !l.tunnel);
  const counts: Partial<Record<ObjectKind, ObjectCounts>> = {};
  const of = (o: MappedObject): ObjectCounts => (counts[o.kind] ??= { placed: 0, moved: 0, left: {} });
  const leave = (o: MappedObject, why: LeftOut): void => {
    // counted where it is mapped, so once
    if (inside([o.e, o.n])) of(o).left[why] = (of(o).left[why] ?? 0) + 1;
  };
  const number = (o: MappedObject): number => Number(o.osm.slice(1));
  // (nodes before ways; the last ones are for several objects of one id)
  const byId = (a: MappedObject, b: MappedObject): number => (a.osm[0]! < b.osm[0]! ? -1 : a.osm[0]! > b.osm[0]! ? 1 : number(a) - number(b)) || (a.direction ?? 0) - (b.direction ?? 0) || a.e - b.e || a.n - b.n;
  // one order for all tiles: painted crossings before the others, then by id
  const order = [...objects].sort((a, b) => OBJECT_KINDS.indexOf(a.kind) - OBJECT_KINDS.indexOf(b.kind) || Number(b.marked) - Number(a.marked) || byId(a, b));
  const placed: Placed[] = [];
  for (const o of order) {
    const r = isCalming(o.kind) ? calming({ ...o, kind: o.kind }, open, sources) : o.kind === 'crossing' ? crossing(o, open, sources) : o.kind === 'traffic-light' ? light(o, open, sources, buildings) : beside(o, open, buildings);
    if (typeof r === 'string') leave(o, r);
    else placed.push(...[r].flat().map((p): Placed => ({ ...p, at: [cm(p.at[0]), cm(p.at[1])] })));
  }
  const out: MapObject[] = [];
  // the crossings and speed tables that stay, also those beyond the edge: the next tile decides the same
  const onRoad: Placed[] = [];
  for (const p of placed) {
    if (p.line) {
      // (two roads that meet have one each, close together; the pieces of one junction belong together)
      if (onRoad.some((q) => q.o.kind === p.o.kind && q.o.osm !== p.o.osm && distance(p.at, q.at) < ONE_CROSSING && angleBetween(p.heading!, q.heading!) <= PARALLEL && sameRoad(p.line!, q.line!))) {
        leave(p.o, 'double');
        continue;
      }
      onRoad.push(p);
    }
    if (!inside(p.at)) continue;
    const c = of(p.o);
    c.placed++;
    if (distance(p.at, [p.o.e, p.o.n]) > 0.1) c.moved++;
    if (p.o.marked === false) c.unmarked = (c.unmarked ?? 0) + 1;
    out.push({ kind: p.o.kind, osm: p.o.osm, x: cm(p.at[0] - origin.e0), z: cm(origin.n0 - p.at[1]), ...(p.heading === undefined ? {} : { heading: cm(p.heading) }), ...(p.o.marked === false ? { marked: false as const } : {}), ...(p.o.shelter ? { shelter: true as const } : {}), ...(p.o.bench ? { bench: true as const } : {}), ...p.size });
  }
  return { objects: out, counts };
}

/** The counts of several tiles together. */
export function addCounts(list: readonly Partial<Record<string, ObjectCounts>>[]): Record<string, ObjectCounts> {
  const out: Record<string, ObjectCounts> = {};
  for (const counts of list)
    for (const [kind, c] of Object.entries(counts)) {
      const t = (out[kind] ??= { placed: 0, moved: 0, left: {} });
      t.placed += c!.placed;
      t.moved += c!.moved;
      if (c!.unmarked) t.unmarked = (t.unmarked ?? 0) + c!.unmarked;
      for (const [why, n] of Object.entries(c!.left) as [LeftOut, number][]) t.left[why] = (t.left[why] ?? 0) + n;
    }
  return out;
}

const WHY: Readonly<Record<LeftOut, string>> = { 'no-road': 'no drawn road of theirs', unpaved: 'on an unpaved road', double: 'twice on one road', 'on-road': 'on a road also after the move', 'in-building': 'in a building' };

/** A line per kind for the build log. */
export function countLines(counts: Readonly<Record<string, ObjectCounts>>): string[] {
  return Object.entries(counts).map(([kind, c]) => {
    const left = Object.entries(c.left) as [LeftOut, number][];
    return `objects: ${c.placed} of kind ${kind}${c.unmarked ? ` (${c.unmarked} without paint)` : ''}, ${c.moved} of them moved to fit the drawn roads${left.length ? `; left out: ${left.map(([why, n]) => `${n} ${WHY[why]}`).join(', ')}` : ''}`;
  });
}

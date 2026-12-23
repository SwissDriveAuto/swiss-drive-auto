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
import { OBJECT_KINDS, type MapObject, type ObjectKind } from './objects-format.ts';

/** A crossing is moved at most this far to the middle of its road, m. */
export const CROSSING_REACH = 8;
/** A drawn line is the one of a swissTLM3D line when it passes this close to it, m (the network moves lines a little where roads meet). */
const SAME_LINE = 1.5;
/** An object beside the road stands this far from its edge at least when it had to be moved, m. */
const VERGE = 0.5;
/** Two roads this far apart in height cross each other on a bridge, m (a drawn line keeps the heights of its line of swissTLM3D). */
const SAME_HEIGHT = 2;
/** Parallel crossings closer than this are one, m: a road mapped as two carriageways and drawn as one has two. */
const ONE_CROSSING = 3;
/** A lamp lights a street no farther than this from its middle, m. */
const LAMP_REACH = 20;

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
  /** The drawn road a crossing is on. */
  line?: NetLine;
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

/** The middle of the drawn road a crossing is on. */
function crossing(o: MappedObject, open: readonly NetLine[], sources: Placing['sources']): Placed | LeftOut {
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
    const same = near.filter(({ line, s }) => line.surface === 'paved' && !(level && Math.abs(heightOn(line.pts, line.zs, s) - level.height) > SAME_HEIGHT) && (turn === undefined || angleBetween(bearing(directionAt(line, s)), turn) <= PARALLEL));
    // (where that road is cut in two, the end of the one piece lies beside the other)
    const beside = same.filter(({ line, s }) => s > 0 && s < line.length);
    if (beside.length > 1 || !same.length) return 'no-road';
    on = beside[0] ?? same.reduce((a, b) => (b.d < a.d ? b : a));
  }
  if (on.line.surface !== 'paved') return 'unpaved';
  // (rounded first: a road that runs north has 0, not π)
  return { o, at: pointAt(on.line, on.s), heading: cm(bearing(directionAt(on.line, on.s)) % HALF_TURN) % cm(HALF_TURN), line: on.line };
}

/** Where a post beside the road stands, clear of the drawn roads and the buildings. */
function beside(o: MappedObject, open: readonly NetLine[], buildings: readonly Polygon[]): Placed | LeftOut {
  let at: P = [o.e, o.n];
  const over = (p: P) => open.map((line) => ({ line, ...projectOnLine(line, [...p]) })).filter(({ line, d }) => d < line.hw);
  const on = over(at).sort((a, b) => a.line.hw - a.d - (b.line.hw - b.d))[0];
  if (on) {
    const c = pointAt(on.line, on.s);
    const dir = directionAt(on.line, on.s);
    // away from the middle; from the middle itself to the right
    const out: P = on.d > 0.01 ? [(at[0] - c[0]) / on.d, (at[1] - c[1]) / on.d] : [dir[1], -dir[0]];
    at = [c[0] + out[0] * (on.line.hw + VERGE), c[1] + out[1] * (on.line.hw + VERGE)];
    if (over(at).length) return 'on-road';
  }
  if (buildings.some(([outer, ...holes]) => pointInPolygon([...at], outer!) && !holes.some((h) => pointInPolygon([...at], h)))) return 'in-building';
  if (o.direction !== null) return { o, at, heading: (o.direction * Math.PI) / 180 };
  let street: { line: NetLine; s: number; d: number } | undefined;
  for (const line of open) {
    const { s, d } = projectOnLine(line, [...at]);
    // to the edge: a wide road lights up sooner than a path beside it
    if (d - line.hw < (street ? street.d - street.line.hw : LAMP_REACH - line.hw)) street = { line, s, d };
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
  // one order for all tiles: painted crossings before the others, then by id
  const order = [...objects].sort((a, b) => OBJECT_KINDS.indexOf(a.kind) - OBJECT_KINDS.indexOf(b.kind) || Number(b.marked) - Number(a.marked) || number(a) - number(b));
  const placed: Placed[] = [];
  for (const o of order) {
    const r = o.kind === 'crossing' ? crossing(o, open, sources) : beside(o, open, buildings);
    if (typeof r === 'string') leave(o, r);
    else placed.push({ ...r, at: [cm(r.at[0]), cm(r.at[1])] });
  }
  const out: MapObject[] = [];
  // the crossings that stay, also those beyond the edge: the next tile decides the same
  const crossings: Placed[] = [];
  for (const p of placed) {
    if (p.o.kind === 'crossing') {
      // (two roads that meet have one each, close together)
      if (crossings.some((q) => distance(p.at, q.at) < ONE_CROSSING && angleBetween(p.heading!, q.heading!) <= PARALLEL && sameRoad(p.line!, q.line!))) {
        leave(p.o, 'double');
        continue;
      }
      crossings.push(p);
    }
    if (!inside(p.at)) continue;
    const c = of(p.o);
    c.placed++;
    if (distance(p.at, [p.o.e, p.o.n]) > 0.1) c.moved++;
    if (p.o.marked === false) c.unmarked = (c.unmarked ?? 0) + 1;
    out.push({ kind: p.o.kind, osm: p.o.osm, x: cm(p.at[0] - origin.e0), z: cm(origin.n0 - p.at[1]), ...(p.heading === undefined ? {} : { heading: cm(p.heading) }), ...(p.o.marked === false ? { marked: false as const } : {}) });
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

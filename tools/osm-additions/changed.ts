/**
 * Finds where the roads were rebuilt since swissTLM3D: groups of roads that
 * run elsewhere in OpenStreetMap, and which source is newer there
 * (tools/map/README.md, "Newer roads"). replace.ts puts them into the build.
 *
 * Only geometry counts. A road that is one line in one source and two in the
 * other, a slip lane mapped beside its carriageway, and a tunnel (which
 * OpenStreetMap maps as a rough line) are the same road.
 */
import { distance, placeOn, type P } from '../lib/polyline.ts';
import type { Rect } from '../lib/geometry.ts';
import type { LocalMap } from '../osm-import/features.ts';
import { MAIN_OSM, MAIN_TLM, nearestAlong, stationsOf } from './compare.ts';
import { drawnPoints, forCars, osmRoads, SegmentIndex, STATION_STEP, tlmLines, type OsmRoad, type TlmLine } from './match.ts';

/** A road of the other source this near is the same one, m; one line for two carriageways lies further from each, and a slip lane beside its carriageway further still. */
const SAME = 8;
const SAME_DIVIDED = 14;
const SLIP_LANE = 20;
/** A stretch that agrees for less than this does not end a changed one, and a changed one shorter than this is none, m. */
const GAP = 25;
const LEAST = 25;
/** Within a group a road is the same one only this near, m, and shorter stretches count. */
const CLOSE = 4;
const CLOSE_GAP = 10;
/** Changed roads this near to each other are one group, m. */
const TOGETHER = 40;
/** A group needs so much of a main road that swissTLM3D does not have, m. */
const LEAST_NEW = 60;
/** A group is no larger than this, m: both blocks at an edge must see all of it. */
export const LARGEST_GROUP = 800;
/** Where no old road says how old swissTLM3D is, the roads this far around say it, m. */
export const AROUND = 150;
/** So much of the new roads has some road of swissTLM3D around it. */
const INSIDE = 0.9;
/** This share of the length of the new roads was edited after swissTLM3D. */
const NEWER = 0.5;

/** An edit alone can be a road that was only drawn better: so much of the new roads runs through new nodes, or so much of the old ones is gone, as a share of the length of the new ones. */
const PROOF = 0.5;
/** The largest node number of OpenStreetMap at the end of each half year from the middle of 2015 on, thousand millions, from the roads of the country: the numbers only grow, so a node above it was made later. */
const NODE_NUMBERS: readonly number[] = [3.63, 3.92, 4.27, 4.58, 4.94, 5.31, 5.73, 6.18, 6.58, 7.10, 7.67, 8.28, 8.88, 9.38, 9.86, 10.30, 11.02, 11.47, 12.02, 12.47, 12.97, 13.42, 13.98, 14.49];
function lastNodeAt(time: number): number {
  const at = (time / (365.25 * 86400) + 1970 - 2015) * 2 - 1;
  const i = Math.max(0, Math.min(NODE_NUMBERS.length - 2, Math.floor(at)));
  return 1e9 * (NODE_NUMBERS[i]! + (at - i) * (NODE_NUMBERS[i + 1]! - NODE_NUMBERS[i]!));
}

/** The classes of swissTLM3D that a rebuilt junction can take out: the smaller ones OpenStreetMap often lacks. */
const REMOVABLE: ReadonlySet<string> = new Set([...MAIN_TLM, '4m Strasse', 'Verbindung']);
/** Roads of OpenStreetMap that swissTLM3D has as streets. */
const STREETS: ReadonlySet<string> = new Set([...MAIN_OSM, 'residential', 'unclassified', 'living_street']);
const isLink = (r: OsmRoad): boolean => r.group === 'ramp' || r.group === 'link';
const CARRIAGEWAYS = new Set(['Autobahn', 'Autostrasse']);

/** The columns that say how old a line is. */
export const DATE_COLUMNS = ['herkunft_jahr', 'herkunft_monat', 'revision_jahr', 'revision_monat'] as const;

/** A stretch of a road, from `from` to `to` metres along it, that the other source does not have. */
export interface Stretch<T> {
  road: T;
  from: number;
  to: number;
}

export interface ChangedGroup {
  /** What OpenStreetMap has and swissTLM3D not, and the other way round. */
  added: Stretch<OsmRoad>[];
  gone: Stretch<TlmLine>[];
  rect: Rect;
  /** When swissTLM3D looked at the place last (from its images, or a revision), and the median edit of the new roads, s since 1970. */
  tlmDate: number;
  osmDate: number;
  /** Share of the length of the new roads whose points were edited after swissTLM3D. */
  newer: number;
  /** Why it is not taken. */
  kept?: string;
  /** And where, if one place decides. */
  place?: P;
}

const lengthOf = (pts: readonly P[]): number => pts.reduce((s, p, i) => (i ? s + distance(p, pts[i - 1]!) : 0), 0);

/** The changed stretches of a road. */
function stretches<T extends { pts: readonly P[] }>(road: T, isSame: (at: P, dir: P) => boolean, gap = GAP, least = LEAST, spacing = STATION_STEP): Stretch<T>[] {
  const out: Stretch<T>[] = [];
  const length = lengthOf(road.pts);
  for (const { s, at, dir, step } of stationsOf(road.pts, length, 0, spacing)) {
    if (isSame(at, dir)) continue;
    const last = out[out.length - 1];
    const [from, to] = [s - step / 2, s + step / 2];
    if (last && from - last.to < gap) last.to = to;
    else out.push({ road, from, to });
  }
  return out.filter((x) => x.to - x.from >= least || x.to - x.from > 0.8 * length).map((x) => ({ ...x, from: x.from < 1 ? 0 : x.from, to: x.to > length - 1 ? length : x.to }));
}

const monthOf = (year: unknown, month: unknown): number => (typeof year === 'number' && year > 1900 ? Date.UTC(year, typeof month === 'number' && month >= 1 ? month - 1 : 11) / 1000 : 0);
/** When swissTLM3D looked at a line last. */
export const lineDate = (row: Record<string, unknown>): number => Math.max(monthOf(row.herkunft_jahr, row.herkunft_monat), monthOf(row.revision_jahr, row.revision_monat));

/** The roads for cars of an extract. (A way at the edge of the extract can lack nodes.) */
export const carRoads = (map: LocalMap): OsmRoad[] => osmRoads(map).filter((r) => forCars(r) && r.refs.length === r.pts.length);

/** The groups of changed roads. `rows`: with `MATCH_COLUMNS` and `DATE_COLUMNS`; `map` read with its dates. */
export function changedRoads(map: LocalMap, rows: readonly Record<string, unknown>[], roads = carRoads(map), lines = tlmLines(rows)): ChangedGroup[] {
  const dates = new Map(rows.map((r) => [r.uuid as string, lineDate(r)]));
  const drawn = lines.map((line) => ({ line, pts: drawnPoints(line) }));
  const [tlm, osm] = [new SegmentIndex(drawn), new SegmentIndex(roads)];
  // a road that OpenStreetMap has as a path, or as one under construction, is no road that is gone (one that is only `proposed` is not there)
  const paths = new SegmentIndex(osmRoads(map).filter((r) => !forCars(r)));
  const sites = new SegmentIndex([...map.osm.ways.values()].filter((w) => w.tags.highway === 'construction').map((w) => ({ pts: map.points(w.refs) })));
  /** `same`: how near a road must be to be the same one. `wanted`: which places are looked at; the others count as unchanged. */
  const newIn = (r: OsmRoad, same: number, wanted: (p: P) => boolean = () => true, ...lengths: [number?, number?, number?]): Stretch<OsmRoad>[] => {
    if (!STREETS.has(r.tags.highway!) || r.level === 'tunnel') return [];
    return stretches(r, (at, dir) => {
      if (!wanted(at) || nearestAlong(tlm, at, dir, same)) return true;
      if (r.oneWay && nearestAlong(tlm, at, dir, SAME_DIVIDED, (x) => !x.line.divided && x.line.width >= 5)) return true;
      return (isLink(r) || r.group === 'motorway') && !!nearestAlong(tlm, at, dir, SLIP_LANE, (x) => CARRIAGEWAYS.has(x.line.kind) || x.line.accepts.has('ramp'));
    }, ...lengths);
  };
  const goneOf = (x: { line: TlmLine; pts: readonly P[] }, same: number, wanted: (p: P) => boolean = () => true, ...lengths: [number?, number?, number?]): Stretch<TlmLine>[] => {
    const { line } = x;
    if (!REMOVABLE.has(line.kind) || line.level === 'tunnel' || line.connector) return [];
    return stretches(x, (at, dir) => !wanted(at) || !!nearestAlong(osm, at, dir, same) || !!nearestAlong(sites, at, dir, SAME) || (!MAIN_TLM.has(line.kind) && !!nearestAlong(paths, at, dir, SAME)) || (!line.divided && !!nearestAlong(osm, at, dir, SAME_DIVIDED, (r) => !!r.oneWay)) || (line.offset > 0 && !!nearestAlong(osm, at, dir, SLIP_LANE, (r) => r.group === 'motorway' || r.group === 'trunk')), ...lengths).map((y) => ({ ...y, road: line }));
  };
  /** The same roads again, looked at closely: what changed in the group begins before it is `SAME` apart. */
  const closely = (g: Pick<ChangedGroup, 'added' | 'gone'>): Pick<ChangedGroup, 'added' | 'gone'> => {
    const places = new SegmentIndex([...g.added.map((x) => ({ pts: cut(x) })), ...g.gone.map((x) => ({ pts: cut({ ...x, road: { pts: drawnPoints(x.road) } }) }))]);
    const wanted = (p: P): boolean => !places.near(p, TOGETHER).next().done;
    const near = <T extends { pts: readonly P[] }>(x: T): boolean => [...stationsOf(x.pts)].some(({ at }) => wanted(at));
    return { added: roads.filter(near).flatMap((r) => newIn(r, CLOSE, wanted, CLOSE_GAP, CLOSE_GAP, 3)), gone: drawn.filter(near).flatMap((x) => goneOf(x, CLOSE, wanted, CLOSE_GAP, CLOSE_GAP, 3)) };
  };
  const added = roads.flatMap((r) => newIn(r, SAME));
  const gone = drawn.flatMap((x) => goneOf(x, SAME));
  return groups(added, gone).flatMap((g): ChangedGroup[] => {
    const main = g.added.reduce((s, x) => s + (MAIN_OSM.has(x.road.tags.highway!) ? x.to - x.from : 0), 0);
    if (main < LEAST_NEW) return [];
    const places = [...g.added, ...g.gone].flatMap((x) => [...stretchPoints(x)]);
    const rect = { minE: Math.min(...places.map((p) => p[0])), minN: Math.min(...places.map((p) => p[1])), maxE: Math.max(...places.map((p) => p[0])), maxN: Math.max(...places.map((p) => p[1])) };
    const old = g.gone.map((x) => dates.get(x.road.uuid) ?? 0);
    if (!old.length) for (const x of g.added) for (const p of stretchPoints(x)) for (const { item } of tlm.near(p, AROUND)) old.push(dates.get(item.line.uuid) ?? 0);
    const tlmDate = old.length ? Math.max(...old) : 0;
    const edits = g.added.flatMap((x) => editsOf(map, x));
    const all = edits.reduce((s, x) => s + x.length, 0);
    const newer = edits.reduce((s, x) => s + (x.edited > tlmDate ? x.length : 0), 0) / (all || 1);
    const osmDate = medianDate(edits);
    const out: ChangedGroup = { ...g, rect, tlmDate, osmDate, newer };
    const near = g.added.flatMap((x) => [...stretchPoints(x)]).map((p) => !tlm.near(p, AROUND).next().done);
    if (!tlmDate || near.filter(Boolean).length < INSIDE * near.length) out.kept = 'no road of swissTLM3D near it, as beyond the border';
    else if (Math.max(rect.maxE - rect.minE, rect.maxN - rect.minN) > LARGEST_GROUP) out.kept = 'too large';
    else if (newer < NEWER) out.kept = 'swissTLM3D is newer';
    else {
      const last = lastNodeAt(tlmDate);
      const made = edits.reduce((s, x) => s + (x.node > last ? x.length : 0), 0);
      const lost = g.gone.reduce((s, x) => s + x.to - x.from, 0);
      if (Math.max(made, lost) < PROOF * all) out.kept = 'only an edit of a road that was there before';
    }
    return [out.kept ? out : { ...out, ...closely(g) }];
  });
}

/** The points of a stretch. */
export function cut(x: Stretch<{ pts: readonly P[] }>): P[] {
  const out = [placeOn(x.road.pts, x.from).at];
  let s = 0;
  x.road.pts.forEach((p, i) => {
    if (i) s += distance(p, x.road.pts[i - 1]!);
    if (s > x.from + 0.05 && s < x.to - 0.05) out.push(p);
  });
  return [...out, placeOn(x.road.pts, x.to).at];
}

function* stretchPoints(x: Stretch<{ pts: readonly P[] }>): Generator<P> {
  for (const { s, at } of stationsOf(x.road.pts)) if (s >= x.from && s <= x.to) yield at;
}

/** The parts of a stretch between two points of its way, with the later edit of the two, and the newer of the two. */
function editsOf(map: LocalMap, x: Stretch<OsmRoad>): { length: number; edited: number; node: number }[] {
  const out: { length: number; edited: number; node: number }[] = [];
  let s = 0;
  for (let i = 0; i + 1 < x.road.pts.length; i++) {
    const l = distance(x.road.pts[i]!, x.road.pts[i + 1]!);
    const inside = Math.min(x.to, s + l) - Math.max(x.from, s);
    s += l;
    if (inside > 0) out.push({ length: inside, edited: Math.max(...[i, i + 1].map((k) => map.osm.editedNodes?.get(x.road.refs[k]!) ?? 0)), node: Math.max(x.road.refs[i]!, x.road.refs[i + 1]!) });
  }
  return out;
}

function medianDate(edits: { length: number; edited: number }[]): number {
  const half = edits.reduce((s, x) => s + x.length, 0) / 2;
  let sum = 0;
  for (const x of [...edits].sort((a, b) => a.edited - b.edited)) if ((sum += x.length) >= half) return x.edited;
  return 0;
}

/** Puts the stretches together that lie near each other. */
function groups(added: Stretch<OsmRoad>[], gone: Stretch<TlmLine>[]): Pick<ChangedGroup, 'added' | 'gone'>[] {
  const all = [...added.map((x) => ({ x, osm: true })), ...gone.map((x) => ({ x, osm: false }))];
  const parent = all.map((_, i) => i);
  const root = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!;
    return i;
  };
  const cells = new Map<string, { i: number; p: P }[]>();
  const cell = (v: number): number => Math.floor(v / TOGETHER);
  all.forEach(({ x }, i) => {
    for (const p of stretchPoints(x)) {
      for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (const o of cells.get(`${cell(p[0]) + a},${cell(p[1]) + b}`) ?? []) if (distance(o.p, p) <= TOGETHER) parent[root(i)] = root(o.i);
      const k = `${cell(p[0])},${cell(p[1])}`;
      (cells.get(k) ?? cells.set(k, []).get(k)!).push({ i, p });
    }
  });
  const out = new Map<number, Pick<ChangedGroup, 'added' | 'gone'>>();
  all.forEach(({ x, osm }, i) => {
    const g = out.get(root(i)) ?? out.set(root(i), { added: [], gone: [] }).get(root(i))!;
    if (osm) g.added.push(x as Stretch<OsmRoad>);
    else g.gone.push(x as Stretch<TlmLine>);
  });
  return [...out.values()].filter((g) => g.added.length);
}

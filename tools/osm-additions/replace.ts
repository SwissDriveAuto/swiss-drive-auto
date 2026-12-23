/**
 * Puts a group of changed roads (changed.ts) into the network of swissTLM3D:
 * the old roads go, the new ones of OpenStreetMap come, and both meet in one
 * node wherever a road goes on (tools/map/README.md, "Newer roads").
 *
 * The whole group is changed or nothing: where an end finds no road, a road
 * would lose its connection, or a height is not known, the group stays as
 * swissTLM3D has it, with the reason.
 */
import { distance, footOf, placeOn, type P } from '../lib/polyline.ts';
import { pad, rectsOverlap, type Rect } from '../lib/geometry.ts';
import type { LocalMap } from '../osm-import/features.ts';
import { parseGpkgLines } from '../map/geopackage.ts';
import { lineId, NEW_ROAD_COLUMNS, newRoadId } from '../map/newer-roads.ts';
import { smoothstep } from '../map/road-shift.ts';
import { CLEARANCE, crossing, roadClass } from '../osm-import/roads.ts';
import type { Tags } from '../osm-import/pbf.ts';
import { carRoads, changedRoads, cut, type ChangedGroup, type Stretch } from './changed.ts';
import { MAIN_OSM, MAIN_TLM } from './compare.ts';
import { drawnPoints, SegmentIndex, tlmLines, type Group, type OsmRoad, type TlmLine } from './match.ts';

type P3 = [number, number, number];

/** A rest of an old road shorter than this goes with it, m. */
const REST = 15;
/** A new road follows its way back to the old network for so far, m, until it is this near to it. */
const BACK = 80;
const ON_ROAD = 1;
/** A ramp ends beside its carriageway, this far from the middle of it, m; and is led back to a road within so far. */
const BESIDE = 9;
const BACK_REACH = 20;
/** Two roads meet only where their heights differ by no more than this, m: a street under a bridge does not join it. */
const SAME_LEVEL = 1.5;
/** The roads that can join a carriageway of a motorway or an expressway. */
const LINKS: ReadonlySet<Group> = new Set(['ramp', 'link', 'trunk']);
/** Where it comes no nearer than this, there is no road to join, m. */
const JOIN = 9;
/** A road meets a node of the other rather than its line within this distance along it, m. */
const TO_NODE = 10;
/** Its points move onto the road that it joins, less and less over so many times the move, at least so far, m. */
const FADE = 8;
const LEAST_FADE = 15;
/** An old road that lost the road at its end goes on to a new one up to this far, m. */
const LOOSE = 30;
/** Longer than this, m, it does not turn by more than 60° to get there. */
const SHARP = 6;
/** A rest of an old road that ends nowhere goes when it is no longer than this, m. */
const STUB = 60;
/** A difference in height up to this is no fault of the ground, m. */
const LEVEL = 3;
/** An old road beside a new one goes when the new one leads from end to end of it on a way no longer than this many times its length, m. */
const DETOUR = 1.5;
/** Spacing of the points of a new road, m, and the steepest that the ground may be along it. */
const STEP = 10;
const STEEPEST = 0.16;
/** The old bridge whose heights a new one takes lies at most this far beside it, m. */
const OLD_BRIDGE = 12;
/** A bridge rises to what it needs over at most so far, m, and at most so steeply. */
const RISE = 150;
const BRIDGE_GRADE = 0.06;
/** So much of a road comes with the new one that ends at it where there is no old one, m, and so often. */
const MORE = 40;
const ROUNDS = 20;
/** How far around a group its network is looked at, m. */
export const NETWORK = 250;
const GRID = 0.05;

const keyOf = (p: readonly number[]): string => `${Math.round(p[0]! / GRID)},${Math.round(p[1]! / GRID)}`;
const lengthOf = (pts: readonly (readonly number[])[]): number => pts.reduce((s, p, i) => (i ? s + Math.hypot(p[0]! - pts[i - 1]![0]!, p[1]! - pts[i - 1]![1]!) : 0), 0);

type Column = (typeof NEW_ROAD_COLUMNS)[number];

export interface NewRoad {
  values: Record<Column, string | null>;
  /** Flat [E, N, H, …]. */
  line: number[];
}

export interface Replacement {
  /** The lines of swissTLM3D that are not built, by `lineId`. */
  old: string[];
  roads: NewRoad[];
}

/** A line of the network while it changes. */
interface Edge {
  pts: P3[];
  /** Its values, and those that say what it joins. */
  values: NewRoad['values'];
  main: boolean;
  /** For cars, and no path or connector. */
  street: boolean;
  own: boolean;
  /** Of swissTLM3D: its line, and from where to where of it. */
  tlm?: { line: TlmLine; from: number; to: number; length: number };
  osm?: OsmRoad;
  connector?: boolean;
}

class Refused extends Error {
  readonly place: P | undefined;
  constructor(why: string, place?: readonly number[]) {
    super(why);
    this.place = place && [place[0]!, place[1]!];
  }
}
/** A new road ends at others that the old network does not have either: they come too. */
class Missing extends Error {
  readonly node: number;
  constructor(node: number) {
    super();
    this.node = node;
  }
}

export interface ReplaceInput {
  map: LocalMap;
  /** Rows of the road table with `NEW_ROAD_COLUMNS`, the columns of `changedRoads` and `geom`. */
  rows: readonly Record<string, unknown>[];
  /** Rows of the railway table with `kunstbaute` and `geom`: a new bridge leaves room for them. */
  rails?: readonly Record<string, unknown>[];
  /** The day of the OpenStreetMap data (default: today). */
  date?: string;
  /** The ground, m; NaN where it is not known. */
  groundIn: (rect: Rect) => Promise<(e: number, n: number) => number>;
}

/** A group with what it does to the network, or with the reason in `kept`. */
export interface GroupResult {
  group: ChangedGroup;
  replacement?: Replacement;
}

/** The groups of an area that meet a rectangle. */
export async function newerRoads(input: ReplaceInput, meets: Rect): Promise<GroupResult[]> {
  const day = (input.date ?? new Date().toISOString()).slice(0, 10);
  const rails = (input.rails ?? []).flatMap((r) => (r.kunstbaute === 'Tunnel' || r.kunstbaute === 'Galerie' || !(r.geom instanceof Uint8Array) ? [] : parseGpkgLines(r.geom).map((l): Crossed => ({ pts: Array.from({ length: l.length / 3 }, (_, i): P3 => [l[3 * i]!, l[3 * i + 1]!, l[3 * i + 2]!]), own: /Bruecke/.test(String(r.kunstbaute)), clear: CLEARANCE.rail }))));
  const [roads, lines] = [carRoads(input.map), tlmLines(input.rows)];
  const rowOf = new Map(input.rows.map((r) => [r.uuid as string, r]));
  const near = (r: Rect, pts: readonly P[]): boolean => pts.some((p, i) => i > 0 && rectsOverlap(r, { minE: Math.min(p[0], pts[i - 1]![0]), minN: Math.min(p[1], pts[i - 1]![1]), maxE: Math.max(p[0], pts[i - 1]![0]), maxN: Math.max(p[1], pts[i - 1]![1]) }));
  const attempt = async (group: ChangedGroup): Promise<GroupResult> => {
    if (group.kept) return { group };
    const wide = pad(group.rect, NETWORK);
    try {
      return { group, replacement: withMissing(group, { lines: lines.filter((l) => near(wide, l.pts)), rowOf, roads: roads.filter((r) => near(wide, r.pts)), rails: rails.filter((r) => near(wide, r.pts.map((p): P => [p[0], p[1]]))), ground: await input.groundIn(wide), day }) };
    } catch (err) {
      if (!(err instanceof Refused)) throw err;
      return { group: { ...group, kept: err.message, ...(err.place ? { place: err.place } : {}) } };
    }
  };
  // from west to east, so that the blocks beside each other take them in the same order
  const groups = changedRoads(input.map, input.rows, roads, lines).sort((a, b) => a.rect.minE - b.rect.minE || a.rect.minN - b.rect.minN);
  const out: GroupResult[] = [];
  for (const group of groups) {
    if (!rectsOverlap(group.rect, meets)) continue;
    let result = await attempt(group);
    // two groups that change the same line are one
    for (let other; (other = result.replacement && out.find((o) => o.replacement?.old.some((id) => result.replacement!.old.includes(id)))); ) {
      const both = await attempt(joined(other.group, result.group));
      if (!both.replacement) {
        result = { group: { ...result.group, kept: 'it changes the same road as the place beside it' } };
        break;
      }
      out.splice(out.indexOf(other), 1);
      result = both;
    }
    out.push(result);
  }
  return out;
}

const joined = (a: ChangedGroup, b: ChangedGroup): ChangedGroup => ({
  added: [...a.added, ...b.added],
  gone: [...a.gone, ...b.gone],
  rect: { minE: Math.min(a.rect.minE, b.rect.minE), minN: Math.min(a.rect.minN, b.rect.minN), maxE: Math.max(a.rect.maxE, b.rect.maxE), maxN: Math.max(a.rect.maxN, b.rect.maxN) },
  tlmDate: Math.max(a.tlmDate, b.tlmDate),
  osmDate: Math.min(a.osmDate, b.osmDate),
  newer: Math.min(a.newer, b.newer),
});

const valueOf = (row: Record<string, unknown>, k: Column): string | null => (typeof row[k] === 'string' ? (row[k] as string) : null);

/** What lies around a group. */
interface Around {
  lines: readonly TlmLine[];
  rowOf: ReadonlyMap<string, Record<string, unknown>>;
  roads: readonly OsmRoad[];
  rails: readonly Crossed[];
  ground: (e: number, n: number) => number;
  day: string;
}
/** What a new road can cross at another height, and the free height that it needs below a bridge, m. */
interface Crossed {
  pts: readonly P3[];
  own: boolean;
  clear: number;
}

/** A note of a mapper that the way is not where the road is. */
const SHAPE_NOTE = /tra[cç]|trazado|g[eé]om|orthophoto|luftbild|imagery|aerial|align|verlauf|lage\b|position|genau|exakt|exact|shape|survey|coordin/i;
/** Whether OpenStreetMap itself says that a road is not sure, not there for long, not open yet or closed. */
export function isDoubtful(t: Tags, day: string): boolean {
  const opens = /^\d{4}(-\d\d){0,2}$/.exec(t.opening_date ?? '')?.[0];
  return SHAPE_NOTE.test(t.fixme ?? t.FIXME ?? '') || [t.access, t.motor_vehicle ?? t.vehicle].some((v) => v === 'no' || v === 'private') || t.temporary === 'yes' || Object.keys(t).some((k) => k.startsWith('temporary:')) || (!!opens && opens > day);
}

/** Replaces a group, and takes the short roads with it that turn out to be new too. */
function withMissing(group: ChangedGroup, around: Around): Replacement {
  const { roads } = around;
  let added = group.added;
  for (let i = 0; ; i++) {
    try {
      return replaceGroup({ ...group, added }, around);
    } catch (err) {
      if (!(err instanceof Missing)) throw err;
      const more = roads.filter((r) => r.refs.includes(err.node) && r.level !== 'tunnel' && r.group !== 'motorway' && !MINOR.has(r.tags.highway!)).flatMap((road): Stretch<OsmRoad>[] => {
        const length = lengthOf(road.pts);
        const own = added.find((x) => x.road === road);
        const s = lengthOf(road.pts.slice(0, road.refs.indexOf(err.node) + 1));
        const to = { road, from: Math.max(0, Math.min(own?.from ?? s, s - MORE)), to: Math.min(length, Math.max(own?.to ?? s, s + MORE)) };
        return own && to.from >= own.from && to.to <= own.to ? [] : [to];
      });
      if (!more.length || i >= ROUNDS) throw new Refused('no road to join at the end of a new one');
      added = [...added.filter((x) => !more.some((m) => m.road === x.road)), ...more];
    }
  }
}

function replaceGroup(group: ChangedGroup, { lines, rowOf, roads, rails, ground, day }: Around): Replacement {
  if (group.gone.some((x) => x.road.offset > 0) || group.added.some((x) => x.road.group === 'motorway')) throw new Refused('a carriageway of a motorway');
  const rings = new Set(roads.filter((r) => isRing(r.tags)));
  const added = withRings(group.added, rings);
  const doubtful = added.find((x) => isDoubtful(x.road.tags, day));
  if (doubtful) throw new Refused('OpenStreetMap says that a road there is not sure, not open or not for all', placeOn(doubtful.road.pts, doubtful.from).at);
  const before: Edge[] = lines.map((line) => {
    const row = rowOf.get(line.uuid)!;
    return {
      pts: line.pts.map((p, i): P3 => [p[0], p[1], line.zs[i]!]),
      values: Object.fromEntries(NEW_ROAD_COLUMNS.map((k) => [k, valueOf(row, k)])) as NewRoad['values'],
      main: MAIN_TLM.has(line.kind) && !line.connector,
      street: !line.accepts.has('path') && !line.connector,
      own: line.level !== 'open',
      ...(line.connector ? { connector: true } : {}),
      tlm: { line, from: 0, to: line.length, length: line.length },
    };
  });
  const old = components(before);
  const net = new Net(before, ground);
  // what goes
  const lost = new Map<TlmLine, Stretch<TlmLine>[]>();
  for (const x of [...group.gone, ...insideRings(added, rings, lines)]) lost.set(x.road, [...(lost.get(x.road) ?? []), x]);
  for (const [line, list] of lost) {
    const edge = before.find((e) => e.tlm!.line === line);
    if (edge) net.take(edge, list);
  }
  // what comes
  const pieces = layPieces(added, roads, net);
  for (const x of pieces) net.lay(x);
  net.joinLoose();
  net.dropDoubles();
  net.dropScraps();
  net.check(old);
  return resultOf(net, before, rails, ground);
}

/** The values of a connector of swissTLM3D (roads.ts, `isConnector`). */
const CONNECTOR: NewRoad['values'] = { uuid: '', objektart: 'Verbindung', belagsart: 'k_W', kunstbaute: 'Keine', richtungsgetrennt: 'Wahr', kreisel: 'Falsch', befahrbarkeit: 'Wahr', verkehrsbeschraenkung: 'Keine', verkehrsbedeutung: 'Hochleistungsstrasse', strassenname: null, name: null, nummer: null };

const endsOf = (e: Edge): [P3, P3] => [e.pts[0]!, e.pts[e.pts.length - 1]!];

const isWhole = (e: Edge): boolean => !e.tlm || (e.tlm.from === 0 && e.tlm.to === e.tlm.length);

const isRing = (t: Tags): boolean => t.junction === 'roundabout' || t.junction === 'circular';

/** A roundabout comes whole: with a part of its ring, all of its ways. */
function withRings(added: readonly Stretch<OsmRoad>[], rings: ReadonlySet<OsmRoad>): Stretch<OsmRoad>[] {
  const whole = new Set(added.map((x) => x.road).filter((r) => rings.has(r)));
  for (let more = true; more; ) {
    more = false;
    for (const r of rings) {
      if (whole.has(r) || ![...whole].some((o) => o.refs.some((id) => id === r.refs[0] || id === r.refs[r.refs.length - 1]))) continue;
      whole.add(r);
      more = true;
    }
  }
  return [...added.filter((x) => !whole.has(x.road)), ...[...whole].map((road) => ({ road, from: 0, to: lengthOf(road.pts) }))];
}

/** The old roads that run through a new roundabout. */
function insideRings(added: readonly Stretch<OsmRoad>[], rings: ReadonlySet<OsmRoad>, lines: readonly TlmLine[]): Stretch<TlmLine>[] {
  const out: Stretch<TlmLine>[] = [];
  const left = new Set(added.map((x) => x.road).filter((r) => rings.has(r)));
  while (left.size) {
    const [first] = left;
    left.delete(first!);
    const ring = [first!];
    for (let i = 0; i < ring.length; i++) for (const r of left) if (r.refs.some((id) => ring[i]!.refs.includes(id))) (ring.push(r), left.delete(r));
    const pts = ring.flatMap((r) => [...r.pts]);
    const middle: P = [(Math.min(...pts.map((p) => p[0])) + Math.max(...pts.map((p) => p[0]))) / 2, (Math.min(...pts.map((p) => p[1])) + Math.max(...pts.map((p) => p[1]))) / 2];
    const radius = Math.max(...pts.map((p) => distance(p, middle)));
    for (const line of lines) {
      if (line.level !== 'open' || line.connector || line.offset || footOf(line.pts, middle).d > radius) continue;
      let [from, to] = [Infinity, -Infinity];
      for (let s = 0; s <= line.length; s += 1) if (distance(placeOn(line.pts, s).at, middle) <= radius + 2) [from, to] = [Math.min(from, s), Math.max(to, s)];
      if (to > from) out.push({ road: line, from, to });
    }
  }
  return out;
}

/** A new road from one junction to the next, before it is joined: its points, and the OpenStreetMap node at each end. */
interface Piece {
  road: OsmRoad;
  pts: P[];
  ends: [number, number];
  /** Which of its ends lie on a road that stays. */
  joins: [boolean, boolean];
}

/** The stretches as pieces between junctions; an end that a road of the old network goes on from is led back to that road. */
function layPieces(added: readonly Stretch<OsmRoad>[], roads: readonly OsmRoad[], net: Net): Piece[] {
  const waysAt = new Map<number, Set<OsmRoad>>();
  for (const r of roads) for (const id of r.refs) (waysAt.get(id) ?? waysAt.set(id, new Set()).get(id)!).add(r);
  const whole = added.map((x) => ({ ...x, ...ledBack(x, net) }));
  const inPiece = new Map<number, number>();
  for (const x of whole) forEachNode(x, (id) => inPiece.set(id, (inPiece.get(id) ?? 0) + 1));
  const out: Piece[] = [];
  let made = -1;
  for (const x of whole) {
    const own = new Set(whole.filter((y) => y.road === x.road).map((y) => y.road));
    /** Another road of today that is not new here: the old network has it. */
    const stays = (id: number): boolean => [...(waysAt.get(id) ?? [])].some((r) => !own.has(r) && r.level !== 'tunnel' && !(MINOR.has(r.tags.highway!) && !r.tags.name) && !whole.some((y) => y.road === r && nodeIn(y, id)));
    const nodes: { s: number; id: number; joins: boolean }[] = [];
    forEachNode(x, (id, s) => {
      const end = s < x.from + 0.01 || s > x.to - 0.01;
      const shared = inPiece.get(id)! > 1;
      if (end || shared || stays(id)) nodes.push({ s, id, joins: stays(id) || (end && !shared && (waysAt.get(id)?.size ?? 0) > 1) });
    });
    if (!nodes.length || nodes[0]!.s > x.from + 0.01) nodes.unshift({ s: x.from, id: made--, joins: true });
    if (nodes[nodes.length - 1]!.s < x.to - 0.01) nodes.push({ s: x.to, id: made--, joins: true });
    for (let i = 0; i + 1 < nodes.length; i++) {
      const [a, b] = [nodes[i]!, nodes[i + 1]!];
      if (b.s - a.s < 0.5) continue;
      out.push({ road: x.road, pts: cut({ road: x.road, from: a.s, to: b.s }), ends: [a.id, b.id], joins: [a.joins, b.joins] });
    }
  }
  return out;
}

const MINOR = new Set(['service', 'track', 'pedestrian']);

function forEachNode(x: Stretch<OsmRoad>, f: (id: number, s: number) => void): void {
  let s = 0;
  x.road.pts.forEach((p, i) => {
    if (i) s += distance(p, x.road.pts[i - 1]!);
    if (s >= x.from - 0.01 && s <= x.to + 0.01) f(x.road.refs[i]!, s);
  });
}

function nodeIn(x: Stretch<OsmRoad>, id: number): boolean {
  let found = false;
  forEachNode(x, (n) => (found ||= n === id));
  return found;
}

/** Where a stretch begins inside its way, it follows the way back until it lies on the road that stays. */
function ledBack(x: Stretch<OsmRoad>, net: Net): { from: number; to: number } {
  const length = lengthOf(x.road.pts);
  const lead = (from: number, step: 1 | -1): number => {
    let best = { s: from, d: Infinity };
    for (let k = 0; k <= BACK; k++) {
      const s = from + k * step;
      if (s < 0 || s > length) return k ? (step < 0 ? 0 : length) : from;
      const { at, dir } = placeOn(x.road.pts, s);
      const near = net.nearest(x.road, at, dir, BACK_REACH);
      const d = near?.d ?? Infinity;
      if (d < best.d - 0.05) best = { s, d };
      if (best.d <= (near?.edge.tlm!.line.offset ? BESIDE : ON_ROAD)) break;
    }
    return best.s;
  };
  return { from: x.from > 0 ? lead(x.from, -1) : 0, to: x.to < length ? lead(x.to, 1) : length };
}

/** The network of a group while its roads change. */
class Net {
  readonly edges = new Set<Edge>();
  /** The line ends at each node. */
  private readonly nodes = new Map<string, Set<Edge>>();
  /** Nodes that lost a road, and the places of the nodes of OpenStreetMap in the network. */
  readonly touched = new Set<string>();
  private readonly placed = new Map<number, P3>();

  private readonly ground: (e: number, n: number) => number;

  constructor(edges: readonly Edge[], ground: (e: number, n: number) => number) {
    this.ground = ground;
    for (const e of edges) this.add(e);
  }

  add(e: Edge): void {
    this.edges.add(e);
    for (const k of endsOf(e).map(keyOf)) (this.nodes.get(k) ?? this.nodes.set(k, new Set()).get(k)!).add(e);
  }

  /** Takes an edge out, to put it back in another form. */
  private lift(e: Edge): void {
    this.edges.delete(e);
    for (const p of endsOf(e)) this.nodes.get(keyOf(p))?.delete(e);
  }

  remove(e: Edge): void {
    this.lift(e);
    for (const p of endsOf(e)) this.touched.add(keyOf(p));
  }

  at = (p: readonly number[]): Edge[] => [...(this.nodes.get(keyOf(p)) ?? [])];

  /** Takes stretches out of a line of swissTLM3D. */
  take(e: Edge, list: readonly Stretch<TlmLine>[]): void {
    const { line, length } = e.tlm!;
    const kept: [number, number][] = [];
    let s = 0;
    for (const x of [...list].sort((a, b) => a.from - b.from)) {
      if (x.from - s > REST) kept.push([s, x.from]);
      s = Math.max(s, x.to);
    }
    if (length - s > REST) kept.push([s, length]);
    if (kept.length === 1 && kept[0]![0] === 0 && kept[0]![1] === length) return;
    if (e.values.kreisel === 'Wahr' && kept.length) throw new Refused('a part of a roundabout of swissTLM3D');
    this.lift(e);
    if (kept[0]?.[0] !== 0) this.touched.add(keyOf(e.pts[0]!));
    if (kept[kept.length - 1]?.[1] !== length) this.touched.add(keyOf(e.pts[e.pts.length - 1]!));
    for (const [from, to] of kept) {
      const rest = part(e.pts, from, to);
      if (from > 0) this.touched.add(keyOf(rest[0]!));
      if (to < length) this.touched.add(keyOf(rest[rest.length - 1]!));
      this.add({ ...e, pts: rest, tlm: { line, from, to, length } });
    }
  }

  /** Whether a road can join an edge at a place of it: a street joins no motorway, and a road on the ground no bridge above it. */
  private canJoin(road: OsmRoad, edge: Edge, s: number, p: P, at: P): boolean {
    if (edge.tlm!.line.offset && !LINKS.has(road.group)) return false;
    if (road.level !== 'open') return true;
    const z = part(edge.pts, s, s + 0.01)[0]![2];
    const off = [p, at].map((q) => Math.abs(z - this.ground(q[0], q[1]))).filter((d) => !Number.isNaN(d));
    return !off.length || Math.min(...off) <= SAME_LEVEL;
  }

  /** The nearest street of swissTLM3D that stays, runs along `dir` and that the new road can join. */
  nearest(road: OsmRoad, p: P, dir?: P, reach = JOIN): { edge: Edge; s: number; d: number; at: P } | undefined {
    let best: { edge: Edge; s: number; d: number; at: P } | undefined;
    for (const edge of this.edges) {
      if (!edge.street || !edge.tlm || edge.tlm.line.level === 'tunnel') continue;
      const { line } = edge.tlm;
      const pts = edge.pts.map((q): P => [q[0], q[1]]);
      const foot = footOf(drawnPoints({ ...line, pts }), p);
      if (foot.d > reach || (best && foot.d >= best.d)) continue;
      if (dir) {
        const along = placeOn(pts, foot.s).dir;
        if (Math.abs(along[0] * dir[0] + along[1] * dir[1]) < 0.77) continue;
      }
      if (this.canJoin(road, edge, foot.s, p, foot.at)) best = { edge, ...foot };
    }
    return best;
  }

  /** A node on an edge near `s` metres along it: one of its ends, or a new one that cuts it. */
  nodeOn(edge: Edge, s: number, toNode = TO_NODE): P3 {
    const length = lengthOf(edge.pts);
    if (s <= Math.min(toNode, length / 2)) return edge.pts[0]!;
    if (s >= length - Math.min(toNode, length / 2)) return edge.pts[edge.pts.length - 1]!;
    if (edge.values.kreisel === 'Wahr' && edge.tlm) throw new Refused('a road that joins a roundabout of swissTLM3D between its roads', part(edge.pts, s, length)[0]);
    this.lift(edge);
    const [a, b] = [part(edge.pts, 0, s), part(edge.pts, s, length)];
    const from = edge.tlm?.from ?? 0;
    this.add({ ...edge, pts: a, ...(edge.tlm ? { tlm: { ...edge.tlm, to: from + s } } : {}) });
    this.add({ ...edge, pts: b, ...(edge.tlm ? { tlm: { ...edge.tlm, from: from + s } } : {}) });
    return b[0]!;
  }

  /** Where a node of a new road lies: on the road that it joins, else as mapped. */
  private place(road: OsmRoad, id: number, p: P, joins: boolean, dir: P, main: boolean): P3 {
    const known = this.placed.get(id);
    if (known) return known;
    let at: P3 = [p[0], p[1], NaN];
    if (joins) {
      // the end of an old road that lost its other half comes first: the new road is that half
      const found = this.nearest(road, p, dir) ?? this.nearest(road, p);
      if (found) {
        const node = this.nodeOn(found.edge, found.s);
        // a ramp ends beside its carriageway, and a connector ties the two together, as in swissTLM3D
        if (found.edge.tlm!.line.offset) this.add({ pts: [node, at], values: CONNECTOR, main: false, street: false, own: found.edge.own, connector: true });
        else at = node;
      } else if (main && id >= 0) throw new Missing(id);
      else if (main) throw new Refused('no road to join at the end of a new one', p);
    }
    this.placed.set(id, at);
    return at;
  }

  /** Puts a new road into the network. */
  lay(x: Piece): void {
    const length = lengthOf(x.pts);
    const dir = placeOn(x.pts, 0).dir;
    const out = placeOn(x.pts, length).dir;
    const main = MAIN_OSM.has(x.road.tags.highway!);
    const a = this.place(x.road, x.ends[0], x.pts[0]!, x.joins[0], dir, main);
    const b = this.place(x.road, x.ends[1], x.pts[x.pts.length - 1]!, x.joins[1], out, main);
    const [da, db] = [[a[0] - x.pts[0]![0], a[1] - x.pts[0]![1]], [b[0] - x.pts[x.pts.length - 1]![0], b[1] - x.pts[x.pts.length - 1]![1]]] as const;
    const reach = (d: readonly [number, number] | readonly number[]): number => Math.min(length, Math.max(LEAST_FADE, FADE * Math.hypot(d[0]!, d[1]!)));
    const [ra, rb] = [reach(da), reach(db)];
    const pts: P3[] = [];
    // its own points, and more where it moves
    const places = [0, length];
    let s = 0;
    for (let i = 1; i + 1 < x.pts.length; i++) places.push((s += distance(x.pts[i]!, x.pts[i - 1]!)));
    for (let k = 5; k < Math.max(ra, rb); k += 5) places.push(...[k < ra && Math.hypot(...da) > 0.2 ? k : 0, k < rb && Math.hypot(...db) > 0.2 ? length - k : 0]);
    let last = -Infinity;
    for (const at of [...new Set(places)].sort((p, q) => p - q)) {
      if (at - last < 0.3 || (at > length - 0.3 && at < length)) continue;
      last = at;
      const [e, n] = placeOn(x.pts, at).at;
      const [fa, fb] = [Math.max(0, 1 - at / ra), Math.max(0, 1 - (length - at) / rb)];
      pts.push([e + da[0] * fa + db[0] * fb, n + da[1] * fa + db[1] * fb, NaN]);
    }
    pts[0] = a;
    pts[pts.length - 1] = b;
    if (keyOf(a) === keyOf(b)) return;
    const cls = roadClass(x.road.tags);
    if (!cls) throw new Refused('a road that is not drawn');
    this.add({ pts, values: valuesFor(x.road, cls, x.road.oneWay !== 0), main, street: true, own: x.road.level === 'bridge', osm: x.road });
  }

  /** The old roads whose end lost its road go on to the new one, or stay as they are when they have others there. */
  joinLoose(): void {
    const alone = (p: P3, e: Edge): boolean => this.touched.has(keyOf(p)) && this.at(p).every((o) => o === e || (!!e.connector && !!o.connector));
    for (let more = true; more; ) {
      more = false;
      for (const e of [...this.edges]) {
        // a connector ties two roads together: without one of them it is nothing. A rest beside the new road that has taken
        // its place, and a short ramp that nothing leads to
        const goes = e.connector || (!e.osm && e.street && (!isWhole(e) || e.tlm!.line.accepts.has('ramp')) && lengthOf(e.pts) <= STUB);
        if (!goes || !endsOf(e).some((p) => alone(p, e))) continue;
        this.remove(e);
        more = true;
      }
    }
    for (const e of [...this.edges]) {
      if (!e.street || e.osm) continue;
      for (const last of [false, true]) {
        if (!this.edges.has(e)) continue;
        const p = e.pts[last ? e.pts.length - 1 : 0]!;
        const k = keyOf(p);
        if (this.at(p).length > 1) continue;
        const lost = this.touched.has(k);
        const to = this.meets(e, p) ? this.newRoadNear(p, lost ? LOOSE : JOIN) : undefined;
        if (!to) {
          if (lost && e.main) throw new Refused('a main road would end where its road goes', p);
          continue;
        }
        const node = this.nodeOn(to.edge, to.s, 5);
        const before = e.pts[last ? e.pts.length - 2 : 1]!;
        const [[a, b], [c, d]] = [[p[0] - before[0], p[1] - before[1]], [node[0] - p[0], node[1] - p[1]]] as [[number, number], [number, number]];
        if (Math.hypot(c, d) > SHARP && a * c + b * d < 0.5 * Math.hypot(a, b) * Math.hypot(c, d)) throw new Refused('an old road beside the new one would have to turn sharply to join it', p);
        this.lift(e);
        e.pts = last ? [...e.pts, node] : [node, ...e.pts];
        this.add(e);
      }
    }
  }

  /** Whether an old road is at the height of the new ones on the ground at its end, and no carriageway of a motorway. */
  private meets(e: Edge, p: P3): boolean {
    return !e.tlm!.line.offset && !(Math.abs(p[2] - this.ground(p[0], p[1])) > SAME_LEVEL + (e.own ? 0 : LEVEL));
  }

  private newRoadNear(p: P3, reach: number): { edge: Edge; s: number } | undefined {
    let best: { edge: Edge; s: number; d: number } | undefined;
    for (const edge of this.edges) {
      if (!edge.osm || edge.own) continue;
      const { s, d } = footOf(edge.pts.map((q): P => [q[0], q[1]]), [p[0], p[1]]);
      if (d <= reach && (!best || d < best.d)) best = { edge, s, d };
    }
    return best;
  }

  /** A rest of an old road beside a new one goes: the arm that a roundabout had before, from the street to the ring, or a longer one that lies along the new road all the way. */
  dropDoubles(): void {
    for (const e of [...this.edges]) {
      const length = lengthOf(e.pts);
      if (e.osm || !e.tlm || !e.street || isWhole(e) || (length > STUB && !this.isAlongNew(e))) continue;
      const [from, to] = endsOf(e).map(keyOf) as [string, string];
      if (this.newWay(from, to, DETOUR * length + REST)) this.remove(e);
    }
  }

  private isAlongNew(e: Edge): boolean {
    const pts = e.pts.map((p): P => [p[0], p[1]]);
    const added = [...this.edges].filter((o) => o.osm).map((o) => o.pts.map((p): P => [p[0], p[1]]));
    for (let s = 0; s <= lengthOf(pts); s += STEP) {
      const { at } = placeOn(pts, s);
      if (!added.some((o) => footOf(o, at).d <= BESIDE)) return false;
    }
    return true;
  }

  /** Whether new roads alone lead from one node to another within `most` metres. */
  private newWay(from: string, to: string, most: number): boolean {
    const best = new Map([[from, 0]]);
    for (const [k, d] of best) {
      if (k === to) return true;
      for (const e of this.nodes.get(k) ?? []) {
        if (!e.osm) continue;
        const [a, b] = endsOf(e).map(keyOf) as [string, string];
        const [next, far] = [a === k ? b : a, d + lengthOf(e.pts)];
        if (far > most || far >= (best.get(next) ?? Infinity)) continue;
        // (again at the end of the list, so that what follows from it is looked at again)
        best.delete(next);
        best.set(next, far);
      }
    }
    return false;
  }

  /** Rests of old roads that lead nowhere at both ends go too. */
  dropScraps(): void {
    for (const e of [...this.edges]) {
      if (e.osm || !e.tlm || isWhole(e)) continue;
      if (endsOf(e).every((p) => this.at(p).length < 2)) this.remove(e);
    }
  }

  /** Every street that met a changed road still reaches the streets that it reached before. */
  check(old: ReadonlyMap<string, string>): void {
    const now = components([...this.edges]);
    const groups = new Map<string, Set<string>>();
    for (const e of this.edges) {
      if (e.osm || !e.street || !e.tlm) continue;
      const { line } = e.tlm;
      const was = old.get(keyOf([line.pts[0]![0], line.pts[0]![1]]))!;
      (groups.get(was) ?? groups.set(was, new Set()).get(was)!).add(now.get(keyOf(e.pts[0]!))!);
    }
    for (const parts of groups.values()) if (parts.size > 1) throw new Refused('a street would lose its connection');
  }
}

/** The connected parts of a network of streets, by node. */
function components(edges: readonly Edge[]): Map<string, string> {
  const parent = new Map<string, string>();
  const root = (k: string): string => {
    let r = k;
    while ((parent.get(r) ?? r) !== r) r = parent.get(r)!;
    parent.set(k, r);
    return r;
  };
  for (const e of edges) {
    if (!e.street && !e.connector) continue;
    const [a, b] = [root(keyOf(e.pts[0]!)), root(keyOf(e.pts[e.pts.length - 1]!))];
    parent.set(a, b);
    if (!parent.has(b)) parent.set(b, b);
  }
  return new Map([...parent.keys()].map((k) => [k, root(k)]));
}

/** The part of a line with heights from `from` to `to` metres along it. */
function part(pts: readonly P3[], from: number, to: number): P3[] {
  const at = (s: number): P3 => {
    let sum = 0;
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1]!, pts[i]!];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (sum + l >= s || i === pts.length - 1) {
        const t = l ? Math.max(0, Math.min(1, (s - sum) / l)) : 0;
        return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
      }
      sum += l;
    }
    return pts[0]!;
  };
  const out: P3[] = [from <= 0 ? pts[0]! : at(from)];
  let s = 0;
  for (let i = 1; i < pts.length; i++) {
    s += Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
    if (s > from + GRID && s < to - GRID) out.push(pts[i]!);
  }
  out.push(to >= s - 1e-6 ? pts[pts.length - 1]! : at(to));
  return out;
}

/** The signed number of a road, as the address layer writes it: "A2 · E35", or "13". */
function routeNumber(t: Tags): string | null {
  const all = [t.ref, t.int_ref].flatMap((v) => (v ?? '').split(';')).map((v) => v.replace(/\s/g, '')).filter((v) => /^[AE]?\d+[a-z]?$/.test(v));
  return [...new Set(all)].join(' · ') || null;
}

const UNPAVED = /^(unpaved|gravel|ground|dirt|earth|grass|compacted|fine_gravel|sand)$/;

/** The values of a new road in the terms of swissTLM3D, as the import has them (osm-import/roads.ts). */
function valuesFor(road: OsmRoad, cls: NonNullable<ReturnType<typeof roadClass>>, oneWay: boolean): NewRoad['values'] {
  const t = road.tags;
  return {
    uuid: '',
    objektart: cls.objektart,
    belagsart: UNPAVED.test(t.surface ?? '') ? 'Natur' : 'Hart',
    kunstbaute: road.level === 'bridge' ? 'Bruecke' : 'Keine',
    richtungsgetrennt: oneWay && !isRing(t) ? 'Wahr' : 'Falsch',
    kreisel: isRing(t) ? 'Wahr' : 'Falsch',
    befahrbarkeit: 'Wahr',
    verkehrsbeschraenkung: [t.access, t.vehicle, t.motor_vehicle].includes('no') ? 'Allgemeines Fahrverbot' : 'Keine',
    verkehrsbedeutung: cls.main ?? 'k_W',
    strassenname: t.name ?? null,
    name: null,
    nummer: routeNumber(t),
  };
}

/** What changed, with the heights of the new roads. */
function resultOf(net: Net, before: readonly Edge[], rails: readonly Crossed[], ground: (e: number, n: number) => number): Replacement {
  const out: Replacement = { old: [], roads: [] };
  const still = net.edges;
  const lineOf = (e: Edge): string => lineId(e.tlm!.line.uuid, e.tlm!.line.pts.flatMap((p) => [p[0], p[1], 0]));
  // (an old line can have lost nothing but be led on: the same edge with other points)
  const own = new Set(before.filter((e) => !still.has(e) || e.pts.length !== e.tlm!.line.pts.length).map((e) => e.tlm!.line));
  for (const e of before) if (own.has(e.tlm!.line)) out.old.push(lineOf(e));
  const { heights, nodes } = heightsOf([...still], before, rails, ground);
  const used = new Set<string>();
  for (const e of still) {
    if (e.osm) {
      let at = Math.round(footOf(e.osm.pts, [e.pts[0]![0], e.pts[0]![1]]).s * 10);
      while (used.has(newRoadId(e.osm.way, at))) at++;
      const uuid = newRoadId(e.osm.way, at);
      used.add(uuid);
      const line = e.pts.map((p, i): P3 => [p[0], p[1], heights.get(e)![i]!]);
      out.roads.push({ values: { ...e.values, uuid }, line: (e.osm.oneWay === -1 ? line.reverse() : line).flat() });
    } else if (!e.tlm) out.roads.push({ values: { ...CONNECTOR, uuid: `connector-${keyOf(e.pts[1]!).replace(',', '-')}` }, line: e.pts.flatMap((p) => [p[0], p[1], nodes.get(keyOf(p))!]) });
    else if (own.has(e.tlm.line)) out.roads.push({ values: e.values, line: e.pts.flatMap((p) => [p[0], p[1], Number.isNaN(p[2]) ? nodes.get(keyOf(p))! : p[2]]) });
  }
  // the same order in every block
  const order = (r: NewRoad): string => `${r.values.uuid} ${r.line.slice(0, 2).join(' ')}`;
  out.roads.sort((a, b) => (order(a) < order(b) ? -1 : 1));
  out.old.sort();
  return out;
}

/** The heights of the new roads: on the ground, on the old bridge where there was one, and the same where roads meet. */
function heightsOf(edges: readonly Edge[], before: readonly Edge[], rails: readonly Crossed[], ground: (e: number, n: number) => number): { heights: Map<Edge, number[]>; nodes: Map<string, number> } {
  const bridges = new SegmentIndex(before.filter((e) => e.street && e.tlm!.line.level === 'bridge').map((e) => ({ pts: e.pts.map((p): P => [p[0], p[1]]), e })));
  const oldHeight = (p: readonly number[]): number | undefined => {
    let best: { d: number; z: number } | undefined;
    for (const { item, i, d, at } of bridges.near([p[0]!, p[1]!], OLD_BRIDGE)) {
      if (best && d >= best.d) continue;
      const [a, b] = [item.e.pts[i]!, item.e.pts[i + 1]!];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      best = { d, z: a[2] + (l ? (Math.hypot(at[0] - a[0], at[1] - a[1]) / l) * (b[2] - a[2]) : 0) };
    }
    return best?.z;
  };
  const nodes = new Map<string, number>();
  for (const e of edges) if (!e.osm) for (const p of endsOf(e)) if (!Number.isNaN(p[2])) nodes.set(keyOf(p), p[2]);
  const added = edges.filter((e) => e.osm);
  for (const e of added) {
    const more: P3[] = [];
    e.pts.forEach((p, i) => {
      const l = i ? Math.hypot(p[0] - e.pts[i - 1]![0], p[1] - e.pts[i - 1]![1]) : 0;
      const steps = Math.ceil(l / STEP);
      for (let k = 1; k < steps; k++) more.push([e.pts[i - 1]![0] + ((p[0] - e.pts[i - 1]![0]) * k) / steps, e.pts[i - 1]![1] + ((p[1] - e.pts[i - 1]![1]) * k) / steps, NaN]);
      more.push(p);
    });
    e.pts = more;
  }
  const heightOf = (p: readonly number[], own: boolean): number => {
    const z = (own ? oldHeight(p) : undefined) ?? ground(p[0]!, p[1]!);
    if (Number.isNaN(z)) throw new Refused('no heights of the ground');
    return z;
  };
  // a ramp begins at the height of its carriageway
  for (const e of edges) {
    if (e.osm || e.tlm) continue;
    const [z, end] = [nodes.get(keyOf(e.pts[0]!))!, e.pts[1]!];
    const under = ground(end[0], end[1]);
    if (!Number.isNaN(under) && Math.abs(under - z) > SAME_LEVEL) throw new Refused('a ramp and its carriageway are not at the same height', end);
    nodes.set(keyOf(end), z);
  }
  // the end of a bridge first: a road on the ground meets it there
  for (const own of [true, false]) for (const e of added) if (e.own === own) for (const p of endsOf(e)) if (!nodes.has(keyOf(p))) nodes.set(keyOf(p), heightOf(p, own));
  const out = new Map<Edge, number[]>();
  for (const e of added) {
    const [za, zb] = [nodes.get(keyOf(e.pts[0]!))!, nodes.get(keyOf(e.pts[e.pts.length - 1]!))!];
    const length = lengthOf(e.pts);
    const along = e.pts.map(() => 0);
    for (let i = 1; i < e.pts.length; i++) along[i] = along[i - 1]! + Math.hypot(e.pts[i]![0] - e.pts[i - 1]![0], e.pts[i]![1] - e.pts[i - 1]![1]);
    const zs = e.pts.map((p, i) => (i === 0 ? za : i === e.pts.length - 1 ? zb : e.own ? (oldHeight(p) ?? za + ((zb - za) * along[i]!) / length) : heightOf(p, false)));
    // the grade over two steps, so that a kerb or a wall beside the road does not count
    for (let i = 1, j = 0; i < zs.length; i++) {
      while (along[i]! - along[j + 1]! >= 2 * STEP) j++;
      if (Math.abs(zs[i]! - zs[j]!) > Math.max(LEVEL, STEEPEST * (along[i]! - along[j]!))) throw new Refused('the ground is older than the road: too steep', e.pts[i]);
    }
    out.set(e, zs);
  }
  const others = [...edges.filter((e) => !e.connector).map((e): Crossed & { edge: Edge } => ({ edge: e, pts: e.pts, own: e.own, clear: e.street ? CLEARANCE.road : CLEARANCE.foot })), ...rails];
  for (const e of added) if (e.own) liftBridge(e, others, out);
  checkCrossings(added, others, out);
  return { heights: out, nodes };
}

interface Crossing {
  /** The place along the new road, m, how high it is there, and the other one. */
  s: number;
  z: number;
  other: number;
  at: P3;
}

/** Where a road crosses another one, but for its own ends, where the two meet. */
function* crossingsOf(e: Edge, o: Crossed & { edge?: Edge }, heights: ReadonlyMap<Edge, number[]>): Generator<Crossing> {
  const [zs, others] = [heights.get(e)!, o.edge && heights.get(o.edge)];
  const length = lengthOf(e.pts);
  let from = 0;
  for (let i = 0; i + 1 < e.pts.length; i++) {
    const [a, b] = [e.pts[i]!, e.pts[i + 1]!];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (let k = 0; k + 1 < o.pts.length; k++) {
      const [c, d] = [o.pts[k]!, o.pts[k + 1]!];
      if (Math.min(c[0], d[0]) > Math.max(a[0], b[0]) || Math.max(c[0], d[0]) < Math.min(a[0], b[0]) || Math.min(c[1], d[1]) > Math.max(a[1], b[1]) || Math.max(c[1], d[1]) < Math.min(a[1], b[1])) continue;
      const [p, q, u, v] = [a, b, c, d].map((x): P => [x[0], x[1]]) as [P, P, P, P];
      const t = crossing(p, q, u, v);
      if (t === undefined) continue;
      const s = from + t * l;
      if (s < 1 || s > length - 1) continue;
      const w = crossing(u, v, p, q) ?? 0;
      const [z0, z1] = [others?.[k] ?? c[2], others?.[k + 1] ?? d[2]];
      yield { s, z: zs[i]! + t * (zs[i + 1]! - zs[i]!), other: z0 + w * (z1 - z0), at: a };
    }
    from += l;
  }
}

/** Raises a new bridge between its ends, evenly, until there is room for what goes under it. */
function liftBridge(e: Edge, others: readonly (Crossed & { edge?: Edge })[], heights: Map<Edge, number[]>): void {
  const length = lengthOf(e.pts);
  const rise = Math.min(length / 2, RISE);
  const shape = (s: number): number => smoothstep(s / rise) * smoothstep((length - s) / rise);
  let need = 0;
  for (const o of others) {
    if (o.edge === e || o.own) continue;
    for (const { s, z, other } of crossingsOf(e, o, heights)) {
      const lack = other + o.clear - z;
      // (what lies above it already goes over it)
      if (lack > 0 && lack < 2 * o.clear) need = Math.max(need, lack / Math.max(shape(s), 1e-3));
    }
  }
  if (!need) return;
  const zs = heights.get(e)!;
  const grade = Math.abs(zs[zs.length - 1]! - zs[0]!) / length + (1.5 * need) / rise;
  if (grade > BRIDGE_GRADE) return;
  let s = 0;
  heights.set(e, zs.map((z, i) => {
    if (i) s += Math.hypot(e.pts[i]![0] - e.pts[i - 1]![0], e.pts[i]![1] - e.pts[i - 1]![1]);
    return z + need * shape(s);
  }));
}

/** A new bridge leaves room for what goes under it, and a new road below a bridge has room too. */
function checkCrossings(added: readonly Edge[], others: readonly (Crossed & { edge?: Edge })[], heights: ReadonlyMap<Edge, number[]>): void {
  for (const e of added)
    for (const o of others) {
      if (o.edge === e || (!e.own && !o.own)) continue;
      // (the heights of the sources are some decimetres off)
      for (const { z, other, at } of crossingsOf(e, o, heights)) if (Math.abs(z - other) < (z > other ? o.clear : CLEARANCE.road) - 1.5) throw new Refused('no room under a new bridge', at);
    }
}

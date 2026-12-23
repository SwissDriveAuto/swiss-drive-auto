/**
 * The width of the roads, measured in the road areas of the cadastral survey
 * (docs/cadastral-survey.md, "Road widths"; the final rule is in
 * tools/map/README.md). One width per swissTLM3D line, for the paved classes
 * from "3m Strasse" to "10m Strasse".
 *
 * A width depends only on what lies on the line itself and within a fixed
 * reach along its road, never on the block that asks for it: two blocks that
 * share a line give it the same width.
 */
import { pad, pointsBox, type Polygon, type Rect } from '../lib/geometry.ts';
import { classifyRoad, ROAD_COLUMNS, type RoadAttributes } from '../map/roads.ts';
import { parseGpkgLines, type Polyline3 } from '../map/geopackage.ts';

/**
 * The classes that are measured. Motorways, expressways, ramps, access roads
 * and squares never are, nor are roundabouts: their line runs beside the
 * middle of the ring, and the drawn ring would leave its outer edge free.
 */
const MEASURED = new Set(['3m Strasse', '4m Strasse', '6m Strasse', '8m Strasse', '10m Strasse']);

/** The numbers of the rule, m (or shares of the class width). */
export const RULE = {
  /** Distance of the stations along a line. */
  step: 5,
  /** The first and the last metres of a line are not used: a road gets wider at a junction. */
  ends: 10,
  /** A line shorter than this uses its middle third, and a piece shorter than this fits the roads beside it. */
  short: 30,
  /** Lines whose widths differ less than this are one piece. */
  alike: 0.3,
  /** A line is measured together with the road it goes on in, up to this far from its ends. */
  along: 100,
  /** A ray stops after this many class widths. */
  ray: 1.5,
  /** A station counts when the road is this many class widths wide there. */
  valid: [0.6, 2.2],
  /** How far the wider side may count more than the narrower one: twice what the drawn road may lie over the real edge. */
  aside: 1,
  /** The narrowest and the widest road: a share of the class width, and metres more than it. */
  least: 0.8,
  most: 3,
  /** No road is measured narrower: the viewer drives cars, and puts rails on bridges, from this width on. */
  drivable: 3,
  /** A line needs this many valid stations, and this share of all. */
  stations: 4,
  share: 0.5,
  /** Areas of the mask closer than this to each other are one. */
  gap: 0.1,
} as const;

/** How a width was found: measured, at the lower or upper limit of its class, that of the roads at the ends of a bridge or a tunnel, or that of the roads beside a short piece. */
export type WidthSource = 'measured' | 'least' | 'most' | 'structure' | 'between';

export interface RoadWidth {
  /** The swissTLM3D line. */
  uuid: string;
  width: number;
  /** Share of the stations that were valid. */
  share: number;
  source: WidthSource;
}

type P2 = readonly [number, number];

// ------------------------------------------------------------------ the mask

/** The kinds of the survey's areas that count as road. */
export type MaskKind = 'road' | 'island';

const CELL = 10;
const cellKey = (x: number, y: number): number => x * 4_000_000 + y;

/** Areas as directed edges in a grid: their inside lies to the left of each edge. */
export class RoadMask {
  private readonly cells = new Map<number, number[]>();
  /** Per edge: from (e, n), to (e, n), whether it is of an island, the source. */
  private readonly edges: number[] = [];

  add(polygon: Polygon, kind: MaskKind, source = 0): void {
    for (const [k, ring] of polygon.entries()) {
      let area = 0;
      const [e0, n0] = ring[0]!;
      for (let i = 0; i + 1 < ring.length; i++) area += (ring[i]![0] - e0) * (ring[i + 1]![1] - n0) - (ring[i + 1]![0] - e0) * (ring[i]![1] - n0);
      // the outer ring counter-clockwise, holes clockwise
      const pts = area > 0 === (k === 0) ? ring : [...ring].reverse();
      for (let i = 0; i + 1 < pts.length; i++) {
        const [a, b] = [pts[i]!, pts[i + 1]!];
        const id = this.edges.length;
        this.edges.push(a[0], a[1], b[0], b[1], kind === 'island' ? 1 : 0, source);
        for (let x = Math.floor(Math.min(a[0], b[0]) / CELL); x <= Math.floor(Math.max(a[0], b[0]) / CELL); x++)
          for (let y = Math.floor(Math.min(a[1], b[1]) / CELL); y <= Math.floor(Math.max(a[1], b[1]) / CELL); y++) {
            const list = this.cells.get(cellKey(x, y));
            if (list) list.push(id);
            else this.cells.set(cellKey(x, y), [id]);
          }
      }
    }
  }

  /** How far the road reaches from p (in it) in the direction d, at most `reach`; undefined when it does not end before. `used` gets the sources of the edge. */
  reach(p: P2, d: P2, reach: number, islands: boolean, used?: Set<number>): number | undefined {
    const [x1, y1] = [p[0] + d[0] * reach, p[1] + d[1] * reach];
    const seen = new Set<number>();
    const hits: { t: number; by: 1 | -1; source: number }[] = [];
    for (let x = Math.floor(Math.min(p[0], x1) / CELL); x <= Math.floor(Math.max(p[0], x1) / CELL); x++)
      for (let y = Math.floor(Math.min(p[1], y1) / CELL); y <= Math.floor(Math.max(p[1], y1) / CELL); y++)
        for (const id of this.cells.get(cellKey(x, y)) ?? []) {
          if (seen.has(id)) continue;
          seen.add(id);
          const E = this.edges;
          if (E[id + 4] && !islands) continue;
          // the sides of the ray on which the edge starts and ends
          const [ax, ay, bx, by] = [E[id]! - p[0], E[id + 1]! - p[1], E[id + 2]! - p[0], E[id + 3]! - p[1]];
          const [sa, sb] = [d[0] * ay - d[1] * ax, d[0] * by - d[1] * bx];
          if (sa >= 0 === sb >= 0) continue;
          const f = sa / (sa - sb);
          const t = (ax + (bx - ax) * f) * d[0] + (ay + (by - ay) * f) * d[1];
          // the inside is to the left of the edge: an edge that crosses from left to right is entered
          if (t > 0 && t <= reach) hits.push({ t, by: sa > 0 ? 1 : -1, source: E[id + 5]! });
        }
    hits.sort((a, b) => a.t - b.t || b.by - a.by);
    let depth = 1;
    for (const [i, h] of hits.entries()) {
      depth += h.by;
      if (depth > 0) continue;
      const next = hits[i + 1];
      if (next && next.by > 0 && next.t - h.t <= RULE.gap) continue;
      used?.add(h.source);
      return h.t;
    }
    return undefined;
  }
}

// ------------------------------------------------------------------ the roads

/** A swissTLM3D line, as the rule sees it. */
interface Road {
  uuid: string;
  points: Polyline3;
  length: number;
  /** The width of its class. */
  own: number;
  /** Its class; lines are measured together only with their like. */
  like: string;
  paved: boolean;
  measured: boolean;
  /** On a bridge, in a tunnel or a gallery, under a bridge. */
  structure: boolean;
  /** Traffic islands in it count as road. */
  islands: boolean;
  /** One carriageway of a divided road. */
  divided: boolean;
}

/** An end of a road. */
interface End {
  road: Road;
  atStart: boolean;
}

export interface WidthSources {
  /** Road rows of swissTLM3D (`WIDTH_COLUMNS` and `geom`) whose box meets a rectangle. */
  rows(rect: Rect): Record<string, unknown>[];
  /** Adds the road and island areas that meet the rectangle to the mask. The same area may come again. */
  mask(rect: Rect): RoadMask;
}

export const WIDTH_COLUMNS = ['uuid', ...ROAD_COLUMNS] as const;

const NODE_GRID = 0.02;
/** Two roads go on in each other when they turn less than this at their node. */
const GOES_ON = Math.cos(Math.PI / 3);
const nodeKey = (p: P2): string => `${Math.round(p[0] / NODE_GRID)},${Math.round(p[1] / NODE_GRID)}`;
const STRUCTURES = /Bruecke|Tunnel|Galerie|Unterfuehrung|Steg|Staudamm|Staumauer/;

function roadOf(row: Record<string, unknown>): Road | undefined {
  const a = row as unknown as RoadAttributes & { uuid: string | null; geom: unknown };
  if (!a.uuid || !(a.geom instanceof Uint8Array)) return undefined;
  const c = classifyRoad(a, { tunnels: true });
  if (typeof c === 'string' || c.connector) return undefined;
  const [points, ...more] = parseGpkgLines(a.geom);
  // (one line per row in swissTLM3D: more would have to share their stations)
  if (!points || points.length < 6 || more.length) return undefined;
  let length = 0;
  for (let i = 3; i < points.length; i += 3) length += Math.hypot(points[i]! - points[i - 3]!, points[i + 1]! - points[i - 2]!);
  const divided = a.richtungsgetrennt === 'Wahr';
  const ring = a.kreisel === 'Wahr';
  const paved = c.surface === 'paved';
  return { uuid: a.uuid, points, length, own: c.width, like: `${a.objektart}:${divided}:${ring}`, paved, measured: paved && !ring && MEASURED.has(a.objektart), structure: STRUCTURES.test(a.kunstbaute ?? ''), islands: !divided, divided };
}

const endPoint = ({ road: { points: p }, atStart }: End): P2 => (atStart ? [p[0]!, p[1]!] : [p[p.length - 3]!, p[p.length - 2]!]);

/** The way out of a road at its end, over its last metres (a tiny segment does not decide). */
function wayOut(end: End): P2 {
  const p = end.road.points;
  const n = p.length / 3;
  const [e, m] = endPoint(end);
  for (let k = 1; k < n; k++) {
    const i = (end.atStart ? k : n - 1 - k) * 3;
    const d = Math.hypot(e - p[i]!, m - p[i + 1]!);
    if (d >= 3 || (k === n - 1 && d > 0)) return [(e - p[i]!) / d, (m - p[i + 1]!) / d];
  }
  return [0, 0];
}

/** The station width from the reach to both sides, or undefined where it is no width of this road. */
export function stationWidth(left: number | undefined, right: number | undefined, own: number): number | undefined {
  if (left === undefined || right === undefined) return undefined;
  const all = left + right;
  if (all < RULE.valid[0] * own || all > RULE.valid[1] * own) return undefined;
  return 2 * Math.min(left, right) + Math.min(Math.abs(left - right), RULE.aside);
}

const median = (v: readonly number[]): number => {
  const s = [...v].sort((a, b) => a - b);
  const k = s.length >> 1;
  return s.length % 2 ? s[k]! : (s[k - 1]! + s[k]!) / 2;
};
const leastWidth = (own: number): number => Math.max(RULE.least * own, RULE.drivable);
const round = (w: number): number => Math.round(w * 10) / 10;

interface Station {
  /** Distance from the start of its road, m. */
  s: number;
  width: number | undefined;
}

/** Measures roads and remembers what it measured. */
export class RoadMeasure {
  /** The sources (numbers of `RoadMask.add`) that gave an edge of a measured road. */
  readonly used = new Set<number>();
  private readonly sources: WidthSources;
  private readonly loaded: Rect;
  private readonly roads = new Map<string, Road>();
  private readonly nodes = new Map<string, End[]>();
  private readonly stationsOf = new Map<Road, Station[]>();
  private readonly firsts = new Map<Road, RoadWidth | undefined>();
  private readonly results = new Map<Road, RoadWidth | undefined>();

  /** `rect`: where most of the roads asked for are (read at once). */
  constructor(rect: Rect, sources: WidthSources) {
    this.sources = sources;
    this.loaded = pad(rect, 500);
    for (const row of sources.rows(this.loaded)) {
      const road = this.know(row);
      if (!road) continue;
      for (const atStart of [true, false]) {
        const p = endPoint({ road, atStart });
        // (the nodes outside are looked up one by one, with all their roads)
        if (!this.inside(p)) continue;
        const k = nodeKey(p);
        this.nodes.set(k, [...(this.nodes.get(k) ?? []), { road, atStart }]);
      }
    }
  }

  private inside([e, n]: P2): boolean {
    const r = this.loaded;
    return e > r.minE && e < r.maxE && n > r.minN && n < r.maxN;
  }

  private know(row: Record<string, unknown>): Road | undefined {
    const known = this.roads.get(row.uuid as string);
    if (known) return known;
    const road = roadOf(row);
    if (road) this.roads.set(road.uuid, road);
    return road;
  }

  private endsAt(p: P2): End[] {
    const k = nodeKey(p);
    let ends = this.nodes.get(k);
    if (!ends) {
      ends = [];
      if (!this.inside(p))
        for (const row of this.sources.rows({ minE: p[0] - 0.1, minN: p[1] - 0.1, maxE: p[0] + 0.1, maxN: p[1] + 0.1 })) {
          const road = this.know(row);
          for (const atStart of road ? [true, false] : []) if (nodeKey(endPoint({ road: road!, atStart })) === k) ends.push({ road: road!, atStart });
        }
      this.nodes.set(k, ends);
    }
    return ends;
  }

  /**
   * The road that goes on past an end: of the pairs of paved roads within 60°
   * of straight on, those of the same kind first, then the straightest. The
   * order of the data does not matter.
   */
  private next(end: End): End | undefined {
    const ends = this.endsAt(endPoint(end)).filter((e) => e.road.paved);
    const ways = ends.map(wayOut);
    const pairs: { a: End; b: End; same: boolean; straight: number; id: string }[] = [];
    for (const [i, a] of ends.entries())
      for (const [j, b] of ends.entries()) {
        if (j <= i || a.road === b.road) continue;
        const straight = -(ways[i]![0] * ways[j]![0] + ways[i]![1] * ways[j]![1]);
        if (straight >= GOES_ON) pairs.push({ a, b, same: a.road.like === b.road.like, straight, id: [a.road.uuid, b.road.uuid].sort().join() });
      }
    pairs.sort((x, y) => Number(y.same) - Number(x.same) || y.straight - x.straight || (x.id < y.id ? -1 : 1));
    const taken = new Set<End>();
    for (const { a, b } of pairs) {
      if (taken.has(a) || taken.has(b)) continue;
      for (const [one, other] of [[a, b], [b, a]] as const) if (one.road === end.road && one.atStart === end.atStart) return other;
      taken.add(a).add(b);
    }
    return undefined;
  }

  private stations(road: Road): Station[] {
    const known = this.stationsOf.get(road);
    if (known) return known;
    const { points: p, length, own } = road;
    const [from, to] = length < RULE.short ? [length / 3, (2 * length) / 3] : [RULE.ends, length - RULE.ends];
    const reach = RULE.ray * own;
    const mask = this.sources.mask(pad(pointsBox(p), reach));
    const out: Station[] = [];
    let at = 0;
    let i = 3;
    for (let s = from; s <= to; s += RULE.step) {
      let l = Math.hypot(p[i]! - p[i - 3]!, p[i + 1]! - p[i - 2]!);
      while (at + l < s && i + 3 < p.length) {
        at += l;
        i += 3;
        l = Math.hypot(p[i]! - p[i - 3]!, p[i + 1]! - p[i - 2]!);
      }
      if (l === 0) continue;
      const [de, dn] = [(p[i]! - p[i - 3]!) / l, (p[i + 1]! - p[i - 2]!) / l];
      const c: P2 = [p[i - 3]! + de * (s - at), p[i - 2]! + dn * (s - at)];
      const edges = new Set<number>();
      const width = stationWidth(mask.reach(c, [-dn, de], reach, road.islands, edges), mask.reach(c, [dn, -de], reach, road.islands, edges), own);
      if (width !== undefined) for (const e of edges) this.used.add(e);
      out.push({ s, width });
    }
    this.stationsOf.set(road, out);
    return out;
  }

  /** The stations of a road and of the like roads it goes on in, up to RULE.along from its ends; those on a structure do not count, but the road goes on over them. */
  private pool(road: Road): Station[] {
    const out = [...this.stations(road)];
    const seen = new Set([road]);
    for (const atStart of [true, false]) {
      let end: End | undefined = { road, atStart };
      let gone = 0;
      while (gone < RULE.along && (end = this.next(end)) && end.road.like === road.like && !seen.has(end.road)) {
        const { road: other, atStart: from }: End = end;
        seen.add(other);
        if (!other.structure) for (const x of this.stations(other)) if (gone + (from ? x.s : other.length - x.s) <= RULE.along) out.push(x);
        gone += other.length;
        end = { road: other, atStart: !from };
      }
    }
    return out;
  }

  /** The measured width of a road, by its class limits; undefined where the survey does not say it. */
  private fromStations(road: Road, stations: readonly Station[]): RoadWidth | undefined {
    const valid = stations.flatMap((s) => s.width ?? []);
    const share = stations.length ? valid.length / stations.length : 0;
    if (valid.length < RULE.stations || share < RULE.share) return undefined;
    const w = median(valid);
    const least = leastWidth(road.own);
    const most = road.own + RULE.most;
    return { uuid: road.uuid, width: round(Math.min(most, Math.max(least, w))), share: Math.round(share * 100) / 100, source: w < least ? 'least' : w > most ? 'most' : 'measured' };
  }

  /** The width a road is drawn with so far. */
  private readonly drawn = (road: Road, width: RoadWidth | undefined): number => width?.width ?? road.own;

  private measured(road: Road): RoadWidth | undefined {
    if (!road.measured || road.structure) return undefined;
    if (!this.firsts.has(road)) this.firsts.set(road, this.fromStations(road, this.pool(road)));
    return this.firsts.get(road);
  }

  /** Follows a road from an end while `on` holds: the length of what holds, and the first road after it. */
  private follow(end: End, on: (r: Road) => boolean): { roads: Road[]; after: Road | undefined } {
    const roads: Road[] = [];
    let at: End | undefined = end;
    while ((at = this.next(at)) && at.road !== end.road && !roads.includes(at.road)) {
      if (!on(at.road)) return { roads, after: at.road };
      roads.push(at.road);
      at = { road: at.road, atStart: !at.atStart };
    }
    return { roads, after: undefined };
  }

  /** A piece of one width that is shorter than RULE.short is not narrower or wider than both roads it lies between. One carriageway of a divided road is only compared with its like. A bridge between is as wide as its ends later, so it does not count. */
  private open(road: Road): RoadWidth | undefined {
    const own = this.measured(road);
    if (!road.measured || road.structure || road.length >= RULE.short) return own;
    const now = this.drawn(road, own);
    const [a, b] = [true, false].map((atStart) => this.follow({ road, atStart }, (r) => r.structure || Math.abs(this.drawn(r, this.measured(r)) - now) < RULE.alike));
    if (!a!.after || !b!.after || a!.after.divided !== road.divided || b!.after.divided !== road.divided) return own;
    if ([road, ...a!.roads, ...b!.roads].reduce((l, r) => l + (r.structure ? 0 : r.length), 0) >= RULE.short) return own;
    const beside = [a!.after, b!.after].map((r) => this.drawn(r, this.measured(r)));
    const width = Math.max(RULE.drivable, Math.min(Math.max(...beside), Math.max(Math.min(...beside), now)));
    return width === now ? own : { uuid: road.uuid, width, share: own?.share ?? 0, source: 'between' };
  }

  /**
   * Everything on one bridge or in one tunnel has one width: that of the
   * narrower road at its two ends. Where a road of the same class goes on at
   * an end, roads of another class do not count.
   */
  private onStructure(road: Road): RoadWidth | undefined {
    const ways = [true, false].map((atStart) => this.follow({ road, atStart }, (r) => r.structure));
    const main = [road, ...ways.flatMap((w) => w.roads)].reduce((a, b) => (b.own > a.own || (b.own === a.own && b.like < a.like) ? b : a));
    const after = ways.flatMap((w) => w.after ?? []);
    const like = after.filter((r) => r.like === main.like);
    const ends = (like.length ? like : after).map((r) => ({ r, width: this.open(r) }));
    if (!ends.some((e) => e.width)) return undefined;
    const width = Math.max(leastWidth(main.own), Math.min(...ends.map((e) => this.drawn(e.r, e.width))));
    return { uuid: road.uuid, width: round(width), share: 0, source: 'structure' };
  }

  private widthOf(road: Road): RoadWidth | undefined {
    if (!road.measured) return undefined;
    if (!this.results.has(road)) this.results.set(road, road.structure ? this.onStructure(road) : this.open(road));
    return this.results.get(road);
  }

  /** The widths of the roads whose box meets `rect`, by their `uuid`; those that keep the width of their class are left out. */
  widths(rect: Rect): RoadWidth[] {
    const out: RoadWidth[] = [];
    for (const road of this.roads.values()) {
      const b = pointsBox(road.points);
      if (b.maxE < rect.minE || b.minE > rect.maxE || b.maxN < rect.minN || b.minN > rect.maxN) continue;
      const w = this.widthOf(road);
      if (w) out.push(w);
    }
    return out.sort((a, b) => (a.uuid < b.uuid ? -1 : 1));
  }
}

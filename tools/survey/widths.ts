/**
 * The width of the roads, measured in the road areas of the cadastral survey
 * (docs/cadastral-survey.md, "Road widths"; the final rule is in
 * tools/map/README.md). One width per swissTLM3D line, for the paved classes
 * from "3m Strasse" to "10m Strasse". The line of a two-way road lies in its
 * middle, that of one carriageway of a divided road on its inner edge.
 *
 * A width depends only on what lies on the line itself and within a fixed
 * reach along its road, never on the block that asks for it: two blocks that
 * share a line give it the same width.
 */
import { pad, pointsBox, rectsOverlap, type Polygon, type Rect } from '../lib/geometry.ts';
import { placeOn } from '../lib/polyline.ts';
import { classifyRoad, ROAD_COLUMNS, type RoadAttributes } from '../map/roads.ts';
import { parseGpkgLines, type Polyline3 } from '../map/geopackage.ts';
import { closedRings, ringWidth } from '../map/road-rings.ts';
import { MEASURED_CLASSES, PAVED_STEP, type PavedReach, type RoadWidth } from './format.ts';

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
  /** A station is close to the width of its line when it differs by no more. */
  close: 0.5,
  /** A road beside a carriageway ends the carriageway where it runs along it within this angle (cosine), and is no path. One that lies higher or lower by more than `level` limits the width of the whole line. */
  beside: { parallel: 0.9, width: 3, level: 0.3 },
  /** A line needs this many valid stations, and this share of all. */
  stations: 4,
  share: 0.5,
  /** On a roundabout, whose line is the edge of the island: a station each so many metres, measured from so far outside the line, and the share of them that lies below its width (at the mouths of the roads the ring is open). */
  ring: { step: 1.5, inside: 1.5, below: 0.3 },
  /** The carriageway of a motorway: its paved width is looked for from so far beside its line, on its first lane, and this far, m. */
  motorway: { inside: 3, reach: 35 },
  /** Areas of the mask closer than this to each other are one. */
  gap: 0.1,
} as const;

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

  /** How far the road reaches from p (in it) in the direction d, at most `reach`; undefined when it does not end before. `used` gets the sources of the areas up to there. */
  reach(p: P2, d: P2, reach: number, islands: boolean, used?: Set<number>): number | undefined {
    // (from a little behind p: it may lie on the seam of two areas)
    const [x0, y0] = [p[0] - d[0] * RULE.gap, p[1] - d[1] * RULE.gap];
    const [x1, y1] = [p[0] + d[0] * reach, p[1] + d[1] * reach];
    const seen = new Set<number>();
    const hits: { t: number; by: 1 | -1; source: number }[] = [];
    for (let x = Math.floor(Math.min(x0, x1) / CELL); x <= Math.floor(Math.max(x0, x1) / CELL); x++)
      for (let y = Math.floor(Math.min(y0, y1) / CELL); y <= Math.floor(Math.max(y0, y1) / CELL); y++)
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
          if (t > -RULE.gap && t <= reach) hits.push({ t, by: sa > 0 ? 1 : -1, source: E[id + 5]! });
        }
    hits.sort((a, b) => a.t - b.t || a.by - b.by);
    let depth = hits[0]?.by === 1 && hits[0].t <= RULE.gap ? 0 : 1;
    for (const [i, h] of hits.entries()) {
      depth += h.by;
      if (h.by > 0 || depth > 0) continue;
      const next = hits[i + 1];
      if (next && next.by > 0 && next.t - h.t <= RULE.gap) continue;
      // (every area that the ray leaves on its way: one that only joins two others carries the road too)
      if (used) for (const o of hits.slice(0, i)) if (o.by < 0 && o.t > 0) used.add(o.source);
      used?.add(h.source);
      return Math.max(0, h.t);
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
  /** Its class (`objektart`). */
  kind: string;
  /** The same with its form; lines are measured together only with their like. */
  like: string;
  paved: boolean;
  measured: boolean;
  /** On a bridge, or in a tunnel (also a gallery, or under a bridge). */
  structure?: 'bridge' | 'tunnel';
  /** Traffic islands in it count as road. */
  islands: boolean;
  /** One carriageway of a divided road. */
  divided: boolean;
  /** A piece of a roundabout. */
  ring: boolean;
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
const structureOf = (kunstbaute: string | null): Road['structure'] => {
  // ("Bruecke mit Galerie" is a bridge)
  if (/Bruecke|Steg|Staudamm|Staumauer/.test(kunstbaute ?? '')) return 'bridge';
  return /Tunnel|Galerie|Unterfuehrung/.test(kunstbaute ?? '') ? 'tunnel' : undefined;
};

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
  const structure = structureOf(a.kunstbaute);
  return { uuid: a.uuid, points, length, own: c.width, kind: a.objektart, like: `${a.objektart}:${divided}:${ring}`, paved, measured: paved && !ring && MEASURED_CLASSES.has(a.objektart), ...(structure ? { structure } : {}), islands: !divided, divided, ring };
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

/** The width of one carriageway from the reach to the right of its line, which is its inner edge; undefined where it is no width of this road. */
export const carriagewayWidth = (right: number | undefined, own: number): number | undefined => (right === undefined || right < RULE.valid[0] * own || right > RULE.valid[1] * own ? undefined : right);

/** How far right of p (E, N, H), along d, the nearest of these roads begins that run along the carriageway in the direction `way`, and the nearest at another height; Infinity without one. */
function besideAt(p: readonly [number, number, number], d: P2, way: P2, reach: number, roads: readonly Road[]): { any: number; apart: number } {
  const out = { any: Infinity, apart: Infinity };
  for (const { points: q, own, divided } of roads)
    for (let i = 3; i < q.length; i += 3) {
      const [ax, ay, bx, by] = [q[i - 3]! - p[0], q[i - 2]! - p[1], q[i]! - p[0], q[i + 1]! - p[1]];
      const [sa, sb] = [d[0] * ay - d[1] * ax, d[0] * by - d[1] * bx];
      if (sa >= 0 === sb >= 0) continue;
      const f = sa / (sa - sb);
      const t = (ax + (bx - ax) * f) * d[0] + (ay + (by - ay) * f) * d[1];
      const along = ((bx - ax) * way[0] + (by - ay) * way[1]) / Math.hypot(bx - ax, by - ay);
      if (t <= 0 || t > reach + own || Math.abs(along) < RULE.beside.parallel) continue;
      // (its line is its middle; that of a carriageway its left edge: the near one, or the far one where it comes the other way)
      const begins = t - (divided ? (along > 0 ? 0 : own) : own / 2);
      out.any = Math.min(out.any, begins);
      if (Math.abs(q[i - 1]! + (q[i + 2]! - q[i - 1]!) * f - p[2]) > RULE.beside.level) out.apart = Math.min(out.apart, begins);
    }
  return out;
}

const median = (v: readonly number[]): number => {
  const s = [...v].sort((a, b) => a - b);
  const k = s.length >> 1;
  return s.length % 2 ? s[k]! : (s[k - 1]! + s[k]!) / 2;
};
const leastWidth = (own: number): number => Math.max(RULE.least * own, RULE.drivable);
const round = (w: number): number => Math.round(w * 10) / 10;
const hundredths = (v: number): number => Math.round(v * 100) / 100;

interface Station {
  /** Distance from the start of its road, m. */
  s: number;
  width: number | undefined;
  /** For a carriageway: how far right of its line a road at another height begins, m. */
  room?: number;
  /** The sources (numbers of `RoadMask.add`) of the edges that gave its width. */
  from: ReadonlySet<number>;
}

/** The width found for a road, and the sources of every measurement it depends on. */
interface Found {
  row: RoadWidth;
  from: ReadonlySet<number>;
}

const union = (found: readonly (Found | undefined)[]): Set<number> => new Set(found.flatMap((f) => (f ? [...f.from] : [])));

/** Measures roads and remembers what it measured. */
export class RoadMeasure {
  /** The sources (numbers of `RoadMask.add`) that the widths given out by `widths` were measured in. */
  readonly used = new Set<number>();
  private readonly sources: WidthSources;
  private readonly loaded: Rect;
  private readonly roads = new Map<string, Road>();
  /** Those read at once: all in `loaded`. */
  private readonly first: { road: Road; box: Rect }[] = [];
  private readonly nodes = new Map<string, End[]>();
  private readonly stationsOf = new Map<Road, Station[]>();
  private readonly firsts = new Map<Road, Found | undefined>();
  private readonly results = new Map<Road, Found | undefined>();

  /** `rect`: where most of the roads asked for are (read at once). */
  constructor(rect: Rect, sources: WidthSources) {
    this.sources = sources;
    this.loaded = pad(rect, 500);
    for (const row of sources.rows(this.loaded)) {
      const road = this.know(row);
      if (!road) continue;
      this.first.push({ road, box: pointsBox(road.points) });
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
    const beside = road.divided ? this.besides(road, reach) : [];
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
      const toRight = (from: P2, far: number): number | undefined => mask.reach(from, [dn, -de], far, road.islands, edges);
      let width: number | undefined;
      let room: number | undefined;
      if (road.divided) {
        const next = besideAt([...c, p[i - 1]! + ((p[i + 2]! - p[i - 1]!) * (s - at)) / l], [dn, -de], [de, dn], reach, beside);
        room = next.apart;
        // from the middle of the class width: the line itself may lie on the island
        const right = toRight([c[0] + (dn * own) / 2, c[1] - (de * own) / 2], RULE.valid[1] * own);
        const inRoad = right === undefined ? undefined : Math.min(own / 2 + right, next.any);
        width = carriagewayWidth(inRoad, own);
      } else width = stationWidth(mask.reach(c, [-dn, de], reach, road.islands, edges), toRight(c, reach), own);
      out.push({ s, width, ...(room === undefined ? {} : { room }), from: edges });
    }
    this.stationsOf.set(road, out);
    return out;
  }

  /** The roads for cars that can run beside a carriageway, on the same level. */
  private besides(road: Road, reach: number): Road[] {
    const near = pad(pointsBox(road.points), reach + road.own);
    const whole = this.inside([near.minE, near.minN]) && this.inside([near.maxE, near.maxN]);
    const roads = whole ? this.first.flatMap((x) => (rectsOverlap(x.box, near) ? [x.road] : [])) : this.sources.rows(near).flatMap((row) => this.know(row) ?? []);
    return roads.filter((o) => o !== road && o.paved && !o.ring && o.own >= RULE.beside.width && o.structure === road.structure);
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
  private fromStations(road: Road, stations: readonly Station[]): Found | undefined {
    const counted = stations.filter((s) => s.width !== undefined);
    const valid = counted.map((s) => s.width!);
    const share = stations.length ? valid.length / stations.length : 0;
    if (valid.length < RULE.stations || share < RULE.share) return undefined;
    const w = median(valid);
    const least = leastWidth(road.own);
    // (no wider than its class where it would reach over a road that lies higher or lower)
    const room = Math.min(...this.stations(road).map((s) => s.room ?? Infinity));
    const most = Math.max(road.own, Math.min(road.own + RULE.most, room));
    const width = round(Math.min(most, Math.max(least, w)));
    const own = this.stations(road).flatMap((s) => s.width ?? []);
    const close = own.length ? { close: hundredths(own.filter((v) => Math.abs(v - width) <= RULE.close + 1e-6).length / own.length) } : {};
    const row: RoadWidth = { uuid: road.uuid, width, share: hundredths(share), source: w < least ? 'least' : w > most ? 'most' : 'measured', ...close };
    return { row, from: new Set(counted.flatMap((s) => [...s.from])) };
  }

  /** The width a road is drawn with so far. */
  private readonly drawn = (road: Road, found: Found | undefined): number => found?.row.width ?? road.own;

  private measured(road: Road): Found | undefined {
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

  /**
   * A piece of one width that is shorter than RULE.short is not narrower or
   * wider than both roads it lies between. One carriageway of
   * a divided road and a two-way road are not compared. A bridge between is as wide as its ends
   * later, so it does not count. A width of a class alone changes nothing:
   * the piece or the road that gives it the width was measured.
   */
  private open(road: Road): Found | undefined {
    const own = this.measured(road);
    if (!road.measured || road.structure || road.length >= RULE.short) return own;
    const now = this.drawn(road, own);
    const [a, b] = [true, false].map((atStart) => this.follow({ road, atStart }, (r) => r.divided === road.divided && (!!r.structure || Math.abs(this.drawn(r, this.measured(r)) - now) < RULE.alike)));
    if (!a!.after || !b!.after || a!.after.divided !== road.divided || b!.after.divided !== road.divided) return own;
    if ([road, ...a!.roads, ...b!.roads].reduce((l, r) => l + (r.structure ? 0 : r.length), 0) >= RULE.short) return own;
    const beside = [a!.after, b!.after].map((r) => ({ found: this.measured(r), width: this.drawn(r, this.measured(r)) }));
    const [least, most] = [Math.min(...beside.map((x) => x.width)), Math.max(...beside.map((x) => x.width))];
    const fitting = Math.min(most, Math.max(least, now));
    const width = Math.max(RULE.drivable, fitting);
    if (width === now || !(own || beside.some((x) => x.found && x.width === fitting))) return own;
    return { row: { uuid: road.uuid, width, share: own?.row.share ?? 0, source: 'between' }, from: union([own, ...beside.map((x) => x.found)]) };
  }

  /**
   * Everything on one bridge or in one tunnel has one width: that of the
   * narrower road at its two ends, if that one was measured. Where the
   * structure is of one class and a road of that class goes on at an end,
   * roads of another class do not count. A bridge that ends at a tunnel is
   * another structure: only one that has no road at either end (`among`: not
   * asked for by such a one) takes the width of those beside it. One
   * carriageway and a two-way road give each other no width.
   */
  private onStructure(road: Road, among = false): Found | undefined {
    const ways = [true, false].map((atStart) => this.follow({ road, atStart }, (r) => r.structure === road.structure && r.divided === road.divided));
    const all = [road, ...ways.flatMap((w) => w.roads)];
    const main = all.reduce((a, b) => (b.own > a.own || (b.own === a.own && b.like < a.like) ? b : a));
    const beside = ways.flatMap((w) => (w.after?.divided === road.divided ? w.after : []));
    const roads = beside.filter((r) => !r.structure);
    const after = roads.length || among ? roads : beside;
    const like = all.every((r) => r.like === main.like) ? after.filter((r) => r.like === main.like) : [];
    const ends = (like.length ? like : after).map((r) => {
      const found = !r.structure ? this.open(r) : r.measured ? this.onStructure(r, true) : undefined;
      return { found, width: this.drawn(r, found) };
    });
    const least = Math.min(...ends.map((e) => e.width));
    if (!ends.some((e) => e.found && e.width === least)) return undefined;
    return { row: { uuid: road.uuid, width: round(Math.max(leastWidth(main.own), least)), share: 0, source: 'structure' }, from: union(ends.map((e) => e.found)) };
  }

  /**
   * All of a roundabout has one width: from its line, which is the edge of
   * the island (with its paved rim), to the outer edge of the road. Between
   * the roads that meet it the edge is as far away as the ring is wide, at
   * their mouths further.
   */
  private measureRing(road: Road): void {
    const near = new Set([road]);
    for (const r of near) for (const atStart of [true, false]) for (const e of this.endsAt(endPoint({ road: r, atStart }))) if (e.road.ring) near.add(e.road);
    const ring = closedRings([...near].map((r) => ({ id: r.uuid, points: r.points, width: r.own }))).find((x) => x.some((p) => p.line.id === road.uuid));
    const pieces = ring?.map((p) => ({ road: this.roads.get(p.line.id)!, flip: p.flip })) ?? [];
    for (const p of [{ road }, ...pieces]) this.results.set(p.road, undefined);
    if (!pieces.length || pieces.some((p) => p.road.structure || !p.road.paved)) return;
    const own = ringWidth(ring!);
    const reach = own + RULE.most + 2;
    const found: number[] = [];
    const from = new Set<number>();
    let stations = 0;
    for (const { road: { points: p }, flip } of pieces) {
      const mask = this.sources.mask(pad(pointsBox(p), reach + RULE.ring.inside));
      for (let i = 3; i < p.length; i += 3) {
        const l = Math.hypot(p[i]! - p[i - 3]!, p[i + 1]! - p[i - 2]!);
        const n = Math.max(1, Math.round(l / RULE.ring.step));
        // (counter-clockwise: outside is on the right)
        const out: P2 = [((p[i + 1]! - p[i - 2]!) / l) * (flip ? -1 : 1), ((p[i - 3]! - p[i]!) / l) * (flip ? -1 : 1)];
        for (let k = 0; l > 0 && k < n; k++) {
          stations++;
          const t = (k + 0.5) / n;
          const c: P2 = [p[i - 3]! + (p[i]! - p[i - 3]!) * t + out[0] * RULE.ring.inside, p[i - 2]! + (p[i + 1]! - p[i - 2]!) * t + out[1] * RULE.ring.inside];
          const d = mask.reach(c, out, reach, true, from);
          if (d !== undefined && d > 0) found.push(d + RULE.ring.inside);
        }
      }
    }
    const share = found.length / stations;
    if (found.length < RULE.stations || share < RULE.share) return;
    const w = found.sort((a, b) => a - b)[Math.floor(RULE.ring.below * (found.length - 1))]!;
    const [least, most] = [leastWidth(own), own + RULE.most];
    const row = { width: round(Math.min(most, Math.max(least, w))), share: hundredths(share), source: w < least ? 'least' : w > most ? 'most' : 'measured' } as const;
    for (const p of pieces) if (MEASURED_CLASSES.has(p.road.like.split(':')[0]!)) this.results.set(p.road, { row: { uuid: p.road.uuid, ...row }, from });
  }

  private widthOf(road: Road): Found | undefined {
    if (road.ring && !this.results.has(road)) this.measureRing(road);
    if (!road.measured) return this.results.get(road);
    if (!this.results.has(road)) this.results.set(road, road.structure ? this.onStructure(road) : this.open(road));
    return this.results.get(road);
  }

  /** The widths of the roads whose box meets `rect`, by their `uuid`; those that keep the width of their class are left out. */
  widths(rect: Rect): RoadWidth[] {
    const out: RoadWidth[] = [];
    for (const road of this.roads.values()) {
      const b = pointsBox(road.points);
      if (b.maxE < rect.minE || b.minE > rect.maxE || b.maxN < rect.minN || b.minN > rect.maxN) continue;
      const found = this.widthOf(road);
      if (!found) continue;
      out.push(found.row);
      for (const source of found.from) this.used.add(source);
    }
    return out.sort((a, b) => (a.uuid < b.uuid ? -1 : 1));
  }

  /** How far the paved ground of the motorways reaches beside their lines, for those whose box meets `rect` and that the survey has. */
  paved(rect: Rect): { uuid: string; reach: PavedReach }[] {
    const { inside, reach } = RULE.motorway;
    const out: { uuid: string; reach: PavedReach }[] = [];
    for (const road of this.roads.values()) {
      if (road.kind !== 'Autobahn' || !road.divided || road.structure === 'tunnel' || !rectsOverlap(pointsBox(road.points), rect)) continue;
      const mask = this.sources.mask(pad(pointsBox(road.points), reach));
      const pts: [number, number][] = [];
      for (let i = 0; i < road.points.length; i += 3) pts.push([road.points[i]!, road.points[i + 1]!]);
      const n = Math.max(1, Math.round(road.length / PAVED_STEP));
      const found = Array.from({ length: n }, (_, i) => {
        const { at, dir } = placeOn(pts, ((i + 0.5) * road.length) / n, inside);
        const d = mask.reach(at, [dir[1], -dir[0]], reach - inside, false, this.used);
        return d === undefined ? null : round(inside + d);
      });
      if (found.some((v) => v !== null)) out.push({ uuid: road.uuid, reach: found });
    }
    return out.sort((a, b) => (a.uuid < b.uuid ? -1 : 1));
  }
}

/**
 * What an extract has of airports and airfields (`aeroway=…`): the runways, the centre lines of the taxiways, the
 * places where an aircraft holds, the stands, the lights, the windsocks, the fences, and the outlines of the terminals,
 * hangars and control towers with the gates. The paved ground itself comes from swissTLM3D, which has its exact
 * outline: it puts a runway into its middle and cuts a yellow line where the paving ends (tools/map/README.md,
 * "Airports").
 */
import { pointInPolygon } from '../house/geometry.ts';
import { boundingRect, pad, rectsOverlap, type Polygon, type Rect } from '../lib/geometry.ts';
import { distance, footOf, placeOn, type P } from '../lib/polyline.ts';
import type { LocalMap } from '../osm-import/features.ts';
import type { OsmWay, Tags } from '../osm-import/pbf.ts';
import type { HoldingKind, LightColour, LightKind, MappedAirport } from './format.ts';

/** The table of swissTLM3D with the paved ground of airports, and its kinds. */
export const TLM_PAVED = 'tlm_bauten_verkehrsbaute_ply';
const [TLM_RUNWAY, TLM_APRON] = ['Hartbelagpiste', 'Rollfeld Hartbelag'];
/** How far around the area the paved ground is read, m: more than half the longest runway of the country. */
export const PAVED_REACH = 4000;
/** What reaches this near to the edge of the area is in the file, m. */
const AIRPORT_MARGIN = 150;
/** Compass north lies this far east of true north in Switzerland (2026), degrees. A runway has its number from the compass. */
const MAGNETIC = 3;

/** The paved ground of swissTLM3D. */
export interface PavedGround {
  runways: Polygon[];
  aprons: Polygon[];
}

export function pavedGround(rows: readonly { objektart?: unknown; polygons: readonly Polygon[] }[]): PavedGround {
  const of = (kind: string): Polygon[] => rows.filter((r) => r.objektart === kind).flatMap((r) => r.polygons);
  return { runways: of(TLM_RUNWAY!), aprons: of(TLM_APRON!) };
}

const GRASS = new Set(['grass', 'ground', 'dirt', 'earth', 'gravel', 'fine_gravel', 'unpaved', 'compacted', 'sand']);
/** A runway shorter than this is one for models or helicopters, m. */
const SHORTEST = 250;
/** Two pieces of a runway that go on in each other: the cosine of the largest angle between them. */
const STRAIGHT = Math.cos((6 * Math.PI) / 180);

/** The number of a runway seen when landing along a compass direction (degrees from true north), with its letter. */
export const runwayNumber = (direction: number): string => String(Math.round((((direction - MAGNETIC) % 360) + 360) % 360 / 10) || 36).padStart(2, '0');

/** The names at both ends of a runway that runs along `direction` (degrees): of its `ref` the one that fits each end, else from the direction. */
export function runwayNames(ref: string | undefined, direction: number): [string, string] {
  const names = (ref ?? '').toUpperCase().split(/[/;-]/).flatMap((v) => {
    const m = /^\s*(\d{1,2})\s*([LCR]?)\s*$/.exec(v);
    return m && Number(m[1]) >= 1 && Number(m[1]) <= 36 ? [`${m[1]!.padStart(2, '0')}${m[2]}`] : [];
  });
  const guess: [string, string] = [runwayNumber(direction), runwayNumber(direction + 180)];
  if (names.length !== 2) return guess;
  const off = (name: string, to: string): number => Math.abs(((Number.parseInt(name, 10) - Number.parseInt(to, 10) + 54) % 36) - 18);
  const [a, b] = names as [string, string];
  return off(a, guess[0]) <= off(b, guess[0]) ? [a, b] : [b, a];
}

export const number = (v: string | undefined, least: number, most: number): number | undefined => {
  const n = Number(/^(\d+(?:[.,]\d+)?)\s*m?$/.exec(v?.trim() ?? '')?.[1]?.replace(',', '.'));
  return n >= least && n <= most ? n : undefined;
};
const unit = (a: P, b: P): P => {
  const l = distance(a, b) || 1;
  return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
};
const along = (p: P, d: P, s: number): P => [p[0] + d[0] * s, p[1] + d[1] * s];
export const lengthOf = (pts: readonly P[]): number => pts.reduce((s, p, i) => (i ? s + distance(pts[i - 1]!, p) : 0), 0);
const middle = (list: number[]): number => list.sort((a, b) => a - b)[list.length >> 1]!;
const onGround = (t: Tags): boolean => !(Number(t.layer) < 0) && (!t.tunnel || t.tunnel === 'no') && t.area !== 'yes' && !t.construction && !t.abandoned && !t.disused;

/** Whether a place is on one of the polygons, by their boxes first. */
class Ground {
  private readonly list: { polygon: Polygon; rect: Rect }[];
  constructor(polygons: readonly Polygon[]) {
    this.list = polygons.map((polygon) => ({ polygon, rect: boundingRect([polygon]) }));
  }
  get empty(): boolean {
    return !this.list.length;
  }
  has([e, n]: P): boolean {
    return this.list.some(({ polygon: [outer, ...holes], rect: r }) => e >= r.minE && e <= r.maxE && n >= r.minN && n <= r.maxN && pointInPolygon([e, n], outer!) && !holes.some((h) => pointInPolygon([e, n], h)));
  }
  /** How far the ground goes on from a place, m; at most `most`. */
  reach(p: P, dir: P, most: number): number {
    let s = 0;
    while (s < most && this.has(along(p, dir, s + 0.5))) s += 0.5;
    return s;
  }
}

type RunwayPart = 'runway' | 'displaced' | 'stopway';
const partOf = (t: Tags): RunwayPart | undefined =>
  t.aeroway === 'stopway' || (t.aeroway === 'runway' && ['stopway', 'blast_pad', 'blastpad'].includes(t.runway ?? '')) ? 'stopway' : t.aeroway === 'runway' ? (t.runway === 'displaced_threshold' ? 'displaced' : 'runway') : undefined;

interface Piece {
  way: OsmWay;
  part: RunwayPart;
  pts: P[];
}

/** The runways: pieces that go on in each other are one, with what lies before the threshold at each end. */
function runwaysOf(map: LocalMap, paved: PavedGround): MappedAirport[] {
  const pieces = [...map.osm.ways.values()].flatMap((way): Piece[] => {
    const part = partOf(way.tags);
    if (!part || !onGround(way.tags) || way.refs[0] === way.refs.at(-1)) return [];
    const pts = map.points(way.refs);
    return pts.length > 1 ? [{ way, part, pts }] : [];
  });
  const used = new Set<Piece>();
  const hard = new Ground(paved.runways);
  return pieces.filter((p) => p.part === 'runway').sort((a, b) => lengthOf(b.pts) - lengthOf(a.pts) || a.way.id - b.way.id).flatMap((first): MappedAirport[] => {
    if (used.has(first)) return [];
    used.add(first);
    let [pts, refs] = [first.pts, first.way.refs];
    const all = [first];
    const before = { displaced: [0, 0] as [number, number], stopway: [0, 0] as [number, number] };
    for (const end of [0, 1] as const) {
      // (outside a displaced threshold there is no more runway, and outside a stopway nothing)
      let last: RunwayPart = 'runway';
      for (;;) {
        const [node, from, to] = end ? [refs.at(-1)!, pts[0]!, pts.at(-1)!] : [refs[0]!, pts.at(-1)!, pts[0]!];
        const dir = unit(from, to);
        const next = pieces.find((p) => {
          if (used.has(p) || (last !== 'runway' && p.part === 'runway') || (last === 'stopway' && p.part !== 'stopway')) return false;
          const ahead = p.way.refs[0] === node ? unit(p.pts[0]!, p.pts.at(-1)!) : p.way.refs.at(-1) === node ? unit(p.pts.at(-1)!, p.pts[0]!) : undefined;
          return !!ahead && ahead[0] * dir[0] + ahead[1] * dir[1] > STRAIGHT;
        });
        if (!next) break;
        used.add(next);
        all.push(next);
        last = next.part;
        if (last !== 'runway') before[last][end] += lengthOf(next.pts);
        const turned = (next.way.refs[0] === node) === !!end;
        const [more, ids] = [turned ? next.pts : [...next.pts].reverse(), turned ? next.way.refs : [...next.way.refs].reverse()];
        [pts, refs] = end ? [[...pts, ...more.slice(1)], [...refs, ...ids.slice(1)]] : [[...more.slice(0, -1), ...pts], [...ids.slice(0, -1), ...refs]];
      }
    }
    const tag = (k: string): string | undefined => all.map((p) => p.way.tags[k]).find(Boolean);
    let [a, b] = [pts[0]!, pts.at(-1)!];
    const length = distance(a, b);
    const ref = tag('ref');
    if (length < SHORTEST || /^\s*H/i.test(ref ?? '')) return [];
    const dir = unit(a, b);
    const left: P = [-dir[1], dir[0]];
    // the paving on both sides, every 50 m: its middle is the middle of the runway
    const sides: [number, number][] = [];
    for (let s = 25; s < length; s += 50) if (hard.has(along(a, dir, s))) sides.push([hard.reach(along(a, dir, s), left, 60), hard.reach(along(a, dir, s), [dir[1], -dir[0]], 60)]);
    const surface = tag('surface');
    const paving = sides.length > length / 100 ? sides : undefined;
    const grass = surface ? GRASS.has(surface) : !paving;
    // without the ground of a paved runway its paint would lie on a meadow
    if (!grass && !paving && !hard.empty) return [];
    let width = number(tag('width'), 8, 90);
    if (!grass && paving) {
      const [l, r] = [middle(paving.map((s) => s[0])), middle(paving.map((s) => s[1]))];
      const shift = (l - r) / 2;
      if (Math.abs(shift) < 8) [a, b] = [along(a, left, shift), along(b, left, shift)];
      width = Math.min(width ?? Infinity, l + r);
    }
    width ??= grass ? 30 : length >= 2400 ? 45 : length >= 1200 ? 30 : 20;
    const names = runwayNames(ref, (Math.atan2(dir[0], dir[1]) * 180) / Math.PI);
    const stop = before.stopway;
    return [{
      kind: 'runway', osm: `w${first.way.id}`, line: [along(a, dir, stop[0]), along(b, dir, -stop[1])], detail: grass ? 'grass' : 'hard', width,
      names: names.join('/'), displaced: before.displaced, stopway: stop,
    }];
  });
}

/** The parts of a line where `on` says so, looked at every 2 m. */
function partsWhere(pts: readonly P[], on: (p: P) => boolean): P[][] {
  const out: P[][] = [];
  let part: P[] | undefined;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [a, b] = [pts[i]!, pts[i + 1]!];
    const steps = Math.max(1, Math.ceil(distance(a, b) / 2));
    for (let k = 0; k < steps; k++) {
      const at = (t: number): P => [a[0] + ((b[0] - a[0]) * t) / steps, a[1] + ((b[1] - a[1]) * t) / steps];
      if (!on(at(k + 0.5))) {
        part = undefined;
        continue;
      }
      if (!part) out.push((part = [at(k)]));
      // (a straight piece has only its ends)
      if (k && part.length > 1) part.pop();
      part.push(at(k + 1));
    }
  }
  return out.filter((p) => lengthOf(p) > 1);
}

/** Whether a place is on a runway or at most `more` m beside it. */
const onRunway = (runways: readonly MappedAirport[], p: P, more = 0): boolean => runways.some((r) => footOf(r.line, p).d <= r.width! / 2 + more);

/** Places to hold this near to each other are one line across the taxiway, m. */
const SAME_LINE = 25;

/** The lines across the taxiways, with the runway on the left of each. */
function holdingsOf(map: LocalMap, taxiways: readonly { way: OsmWay; pts: P[] }[], runways: readonly MappedAirport[], paving: Ground): MappedAirport[] {
  const out: MappedAirport[] = [];
  const nodes = map.osm.nodes.filter((x) => x.tags.aeroway === 'holding_position').sort((a, b) => a.id - b.id);
  for (const { id, tags } of nodes) {
    const at = map.at(id);
    const way = taxiways.find((t) => t.way.refs.includes(id));
    if (!at || !way || (!paving.empty && !paving.has(at))) continue;
    const near = runways.map((r) => ({ r, foot: footOf(r.line, at) })).sort((a, b) => a.foot.d - b.foot.d)[0];
    const type = tags['holding_position:type'];
    const kind: HoldingKind = type === 'ILS' ? 'ils' : type === 'runway' || (!type && near && near.foot.d < near.r.width! / 2 + 100) ? 'runway' : 'intermediate';
    const i = way.way.refs.indexOf(id);
    let dir = unit(map.at(way.way.refs[Math.max(0, i - 1)]!) ?? at, map.at(way.way.refs[Math.min(way.way.refs.length - 1, i + 1)]!) ?? at);
    if (!dir[0] && !dir[1]) continue;
    if (near && dir[0] * (near.foot.at[0] - at[0]) + dir[1] * (near.foot.at[1] - at[1]) < 0) dir = [-dir[0], -dir[1]];
    if (out.some((o) => o.detail === kind && footOf(o.line, at).d < 3 && distance(o.line[0]!, at) < SAME_LINE * 2)) continue;
    const right: P = [dir[1], -dir[0]];
    const reach = (d: P): number => (paving.empty ? 7.5 : Math.max(2, Math.min(SAME_LINE, paving.reach(at, d, SAME_LINE) - 0.5)));
    out.push({ kind: 'holding', osm: `n${id}`, line: [along(at, right, -reach([-right[0], -right[1]])), along(at, right, reach(right))], detail: kind });
  }
  return out;
}

/** The stands: a line that ends where the nose of the aircraft is. */
function standsOf(map: LocalMap, taxiways: readonly { pts: P[] }[]): MappedAirport[] {
  const fromTaxiway = (p: P): { d: number; at: P } | undefined => taxiways.map((t) => footOf(t.pts, p)).sort((a, b) => a.d - b.d)[0];
  const ways = [...map.osm.ways.values()].filter((w) => w.tags.aeroway === 'parking_position' && onGround(w.tags) && w.refs[0] !== w.refs.at(-1)).flatMap((w): MappedAirport[] => {
    const pts = map.points(w.refs);
    if (pts.length < 2) return [];
    const [first, last] = [fromTaxiway(pts[0]!), fromTaxiway(pts.at(-1)!)];
    return [{ kind: 'stand', osm: `w${w.id}`, line: first && last && first.d > last.d ? pts.reverse() : pts, detail: 'line' }];
  });
  const points = map.osm.nodes.filter((x) => x.tags.aeroway === 'parking_position' && onGround(x.tags)).flatMap((x): MappedAirport[] => {
    const at = map.at(x.id);
    const near = at && fromTaxiway(at);
    // (its direction is not mapped: away from the taxiway)
    return at && near && near.d > 1 && near.d < 100 ? [{ kind: 'stand', osm: `n${x.id}`, line: [along(at, unit(at, near.at), Math.min(near.d, 10)), at], detail: 'point' }] : [];
  });
  return [...ways, ...points];
}

/** The lights that are mapped one by one (`navigationaid=…`), with the colour of those that name none. */
const LIGHTS: Readonly<Record<string, readonly [LightKind, LightColour]>> = {
  rwe: ['edge', 'white'], rwt: ['threshold', 'green'], rwc: ['centre', 'white'], tdz: ['touchdown', 'white'], als: ['approach', 'white'], txe: ['taxiway-edge', 'blue'], txc: ['taxiway-centre', 'green'], rgl: ['guard', 'yellow'],
};
const COLOURS: ReadonlySet<string> = new Set<LightColour>(['white', 'green', 'red', 'blue', 'yellow']);

function lightsOf(map: LocalMap): MappedAirport[] {
  return map.osm.nodes.flatMap(({ id, tags }): MappedAirport[] => {
    if (tags.aeroway !== 'navigationaid') return [];
    // (stop bars have only a description)
    const type = LIGHTS[tags.navigationaid ?? ''] ?? (/^stop ?bar/i.test(tags.description ?? '') ? (['stop-bar', 'red'] as const) : undefined);
    const at = type && map.at(id);
    if (!at) return [];
    const own = tags['light:colour'];
    // where its beam goes, from true north; without it all round
    const beam = /^\d+(\.\d+)?$/.test(tags['light:direction'] ?? '') ? (Number(tags['light:direction']) * Math.PI) / 180 : undefined;
    return [{ kind: 'light', osm: `n${id}`, line: [at, beam === undefined ? at : along(at, [Math.sin(beam), Math.cos(beam)], 1)], detail: `${type[0]} ${own && COLOURS.has(own) ? own : type[1]}` }];
  });
}

const windsocksOf = (map: LocalMap): MappedAirport[] =>
  map.osm.nodes.filter((x) => x.tags.aeroway === 'windsock' || x.tags.man_made === 'windsock').flatMap(({ id }): MappedAirport[] => {
    const at = map.at(id);
    return at ? [{ kind: 'windsock', osm: `n${id}`, line: [at, at] }] : [];
  });

/** A fence of an airport is one that runs along its outline, at most this far from it, or in it, m; most of its points do. */
const FENCE = { near: 30, share: 0.6, shortest: 60, height: 2.5, same: 1.5 } as const;
/** Fences around something else than the airport. */
const OTHER_FENCES = new Set(['wood', 'post_and_rail', 'split_rail', 'railing', 'hedge', 'electric', 'pole']);

function fencesOf(map: LocalMap): MappedAirport[] {
  const grounds = [...map.areas((t) => t.aeroway === 'aerodrome')].flatMap((a) => a.polygons).map((polygon) => ({ polygon, rect: pad(boundingRect([polygon]), FENCE.near) }));
  if (!grounds.length) return [];
  const belongs = (p: P): boolean =>
    grounds.some(({ polygon: [outer], rect: r }) => p[0] >= r.minE && p[0] <= r.maxE && p[1] >= r.minN && p[1] <= r.maxN && (pointInPolygon([p[0], p[1]], outer!) || footOf(outer!, p).d <= FENCE.near));
  const found = [...map.osm.ways.values()].flatMap((w): MappedAirport[] => {
    const t = w.tags;
    if (t.barrier !== 'fence' || t.power || Number(t.layer) || Number(t.level) || OTHER_FENCES.has(t.fence_type ?? '') || /blast/i.test(t.description ?? '')) return [];
    const line = map.points(w.refs);
    const height = number(t.height, 0.5, 6) ?? FENCE.height;
    if (line.length < 2 || height < 1.5 || lengthOf(line) < FENCE.shortest || line.filter(belongs).length < FENCE.share * line.length) return [];
    return [{ kind: 'fence', osm: `w${w.id}`, line, height }];
  });
  // (some are mapped twice, one over the other)
  const kept: MappedAirport[] = [];
  for (const f of found.sort((a, b) => lengthOf(b.line) - lengthOf(a.line) || Number(a.osm.slice(1)) - Number(b.osm.slice(1))))
    if (!kept.some((k) => f.line.filter((p) => footOf(k.line, p).d < FENCE.same).length > 0.8 * f.line.length)) kept.push(f);
  return kept;
}

/** What a building of an airport is; a roof on posts is none. */
function buildingKind(t: Tags): 'terminal' | 'hangar' | 'tower' | undefined {
  if (t.building === 'roof' || t.construction || t.abandoned || t.disused) return undefined;
  if (t.aeroway === 'control_tower' || (t.aeroway === 'tower' && (!t.service || t.service === 'aircraft_control')) || t['tower:type'] === 'airport_control') return 'tower';
  return t.aeroway === 'terminal' ? 'terminal' : t.aeroway === 'hangar' || t.building === 'hangar' ? 'hangar' : undefined;
}

/** The outlines of the buildings, without their courtyards. */
const buildingsOf = (map: LocalMap): MappedAirport[] =>
  [...map.areas((t) => !!buildingKind(t))].flatMap(({ id, tags, polygons }) => polygons.map(([outer]): MappedAirport => ({ kind: buildingKind(tags)!, osm: id, line: outer! })));

const gatesOf = (map: LocalMap): MappedAirport[] =>
  map.osm.nodes.filter((x) => x.tags.aeroway === 'gate').flatMap(({ id, tags }): MappedAirport[] => {
    const at = map.at(id);
    // (a gate on two levels has both: `0;1`)
    const upper = Math.max(...(tags.level ?? '').split(';').map(Number)) >= 1;
    return at ? [{ kind: 'gate', osm: `n${id}`, line: [at, at], ...(upper ? { detail: 'upper' } : {}) }] : [];
  });

/** What reaches into `rect` or a margin round it, in a fixed order. */
export function airportsOf(map: LocalMap, paved: PavedGround, rect: Rect): MappedAirport[] {
  const runways = runwaysOf(map, paved);
  const paving = new Ground([...paved.runways, ...paved.aprons]);
  const taxiways = [...map.osm.ways.values()].filter((w) => (w.tags.aeroway === 'taxiway' || w.tags.aeroway === 'taxilane') && onGround(w.tags)).flatMap((way) => {
    const pts: P[] = map.points(way.refs);
    return pts.length > 1 ? [{ way, pts }] : [];
  });
  /** The yellow line is on paved ground, and not on a runway. */
  const painted = (p: P): boolean => paving.has(p) && !onRunway(runways, p);
  const lines = taxiways.flatMap(({ way, pts }) => (GRASS.has(way.tags.surface ?? '') ? [] : partsWhere(pts, painted).map((line): MappedAirport => ({ kind: 'taxiway', osm: `w${way.id}`, line }))));
  const wide = pad(rect, AIRPORT_MARGIN);
  const order: MappedAirport['kind'][] = ['runway', 'taxiway', 'holding', 'stand', 'light', 'windsock', 'fence', 'terminal', 'hangar', 'tower', 'gate'];
  const id = (o: MappedAirport): number => Number(o.osm.slice(1));
  return [...runways, ...lines, ...holdingsOf(map, taxiways, runways, paving), ...standsOf(map, taxiways), ...lightsOf(map), ...windsocksOf(map), ...fencesOf(map), ...buildingsOf(map), ...gatesOf(map)]
    .filter((o) => rectsOverlap(boundingRect([[o.line.map(([e, n]): [number, number] => [e, n])]]), wide))
    .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || (a.osm[0]! < b.osm[0]! ? -1 : a.osm[0]! > b.osm[0]! ? 1 : id(a) - id(b)) || a.line[0]![0] - b.line[0]![0] || a.line[0]![1] - b.line[0]![1]);
}

/** Where a stand ends: the nose of its aircraft, and the way it looks. */
export function noseOf(line: readonly P[]): { at: P; dir: P } {
  const length = lengthOf(line);
  return { at: line.at(-1)!, dir: unit(placeOn(line, Math.max(0, length - 12)).at, line.at(-1)!) };
}

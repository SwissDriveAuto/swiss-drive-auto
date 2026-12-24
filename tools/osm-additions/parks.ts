/**
 * The public parks and the playgrounds of an area: the ground of the parks (swissTLM3D and `leisure=park`), their paths
 * that swissTLM3D does not have, the mapped flower beds, the playgrounds and their equipment (`playground=*`). Gardens
 * are no parks: most are those of houses. What is private, or lies in something private, is left out. See
 * tools/map/README.md, "Parks and playgrounds".
 */
import { pointInPolygon } from '../house/geometry.ts';
import { boxOf } from '../lib/box.ts';
import { boundingRect, pad, rectsOverlap, signedArea, type Polygon, type Rect } from '../lib/geometry.ts';
import { distance, footOf, type P } from '../lib/polyline.ts';
import type { LocalMap } from '../osm-import/features.ts';
import type { Tags } from '../osm-import/pbf.ts';
import type { PlayItem } from '../map/world/objects-format.ts';
import { isInside } from './areas.ts';
import { compassOf } from './compass.ts';
import { lengthOf, metresOf } from './fences.ts';
import type { MappedFlowerBed, MappedPark, MappedParkPath, MappedPlayground, MappedPlayItem } from './format.ts';
import type { SegmentIndex, TlmLine } from './match.ts';

/** The table and the class of the public parks in swissTLM3D. */
export const TLM_PARKS = 'tlm_areale_nutzungsareal';
const TLM_PARK = 'Oeffentliches Parkareal';
/** They reach over the edge of the area by this, m: more than a playground. */
export const PARKS_MARGIN = 150;

/** What only some may enter. (`customers` is the playground of a restaurant.) */
const CLOSED = new Set(['private', 'no', 'permit', 'residents', 'employees']);
const OPEN = new Set(['yes', 'public', 'permissive', 'customers', 'designated']);
const isClosed = (t: Tags): boolean => CLOSED.has(t.access ?? '') || CLOSED.has(t.foot ?? '');
/** On the ground and outdoors. */
const isOutside = (t: Tags): boolean => !isInside(t) && !(Number(t.layer) > 0) && !(Number(t.level) > 0) && !t.building && t.covered !== 'yes';
/** There today. */
const isThere = (t: Tags): boolean => isOutside(t) && t.disused !== 'yes' && t.abandoned !== 'yes';

/** The equipment that is drawn, by the tag `playground`. What is not here is counted, and nothing else (tools/map/README.md has the list). */
const ITEMS: Readonly<Record<string, PlayItem>> = {
  swing: 'swing', basketswing: 'basket-swing', slide: 'slide', structure: 'play-tower', climbingframe: 'climbing-pyramid', sandpit: 'sandpit', seesaw: 'seesaw', springy: 'spring-rider', roundabout: 'roundabout', playhouse: 'playhouse', balancebeam: 'balance-beam', trampoline: 'trampoline',
};
const valuesOf = (t: Tags): string[] => (t.playground ?? '').split(';').map((v) => v.trim()).filter((v) => v && v !== 'no');

/** The usual widths of ways for walkers, m; other classes are roads. */
const PATHS: Readonly<Record<string, number>> = { footway: 1.8, path: 1.3, pedestrian: 3, steps: 1.8, cycleway: 2.5, track: 2.5 };
/** A path this near to a line of swissTLM3D is that line, m. */
const SAME_PATH = 4;
/** The step in which that is looked at, and the shortest piece that counts, m. */
const STEP = 1;
const SHORTEST = 6;
/** The same item mapped as a point and as an area is this near, m. */
const SAME_ITEM = 1.5;
/** A slide or a beam longer than this follows a hillside, which a straight model cannot, m. */
const LONGEST = 10;
/** A mapped area that is smaller than this is the usual size, and one that is larger is a place with several items, m. */
const ITEM_SIZE = { least: 0.8, most: 12 } as const;

const isOn = ([outer, ...holes]: Polygon, p: P): boolean => pointInPolygon([...p], outer!) && !holes.some((h) => pointInPolygon([...p], h));
const areaOf = (polygons: readonly Polygon[]): number => polygons.reduce((sum, [outer]) => sum + Math.abs(signedArea(outer!)), 0);
const middleOf = (pts: readonly P[]): P => {
  const r = boundingRect([[pts.map(([e, n]): [number, number] => [e, n])]]);
  return [(r.minE + r.maxE) / 2, (r.minN + r.maxN) / 2];
};
const cm = (v: number): number => Math.round(v * 100) / 100;
const tenth = (v: number): number => Math.round(v * 10) / 10;
const compass = ([a, b]: readonly [P, P]): number => (Math.round((Math.atan2(b[0] - a[0], b[1] - a[1]) * 1800) / Math.PI + 3600) % 3600) / 10;
const byId = <T extends { osm: string }>(a: T, b: T): number => (a.osm[0]! < b.osm[0]! ? -1 : a.osm[0]! > b.osm[0]! ? 1 : Number(a.osm.slice(1)) - Number(b.osm.slice(1)));

/** Areas that can be asked quickly whether a place is on one. */
class Places<T> {
  private readonly list: { item: T; polygons: readonly Polygon[]; rect: Rect }[];
  constructor(items: readonly T[], polygonsOf: (item: T) => readonly Polygon[]) {
    this.list = items.map((item) => ({ item, polygons: polygonsOf(item), rect: boundingRect([...polygonsOf(item)]) }));
  }
  at([e, n]: P): T[] {
    return this.list.flatMap(({ item, polygons, rect: r }) => (e >= r.minE && e <= r.maxE && n >= r.minN && n <= r.maxN && polygons.some((p) => isOn(p, [e, n])) ? [item] : []));
  }
}

export interface ParksCut {
  parks: MappedPark[];
  paths: MappedParkPath[];
  beds: MappedFlowerBed[];
  playgrounds: MappedPlayground[];
  items: MappedPlayItem[];
  /** Playgrounds and equipment that are left out as private, and equipment that nobody draws, in the area. */
  closed: number;
  other: number;
}

/** `tlm`: the areas of `TLM_PARKS`. `lines`: the roads and paths of swissTLM3D. */
export function parksOf(map: LocalMap, tlm: readonly { uuid: string; objektart: unknown; polygons: Polygon[] }[], lines: Pick<SegmentIndex<TlmLine>, 'near'>, rect: Rect): ParksCut {
  const wide = pad(rect, PARKS_MARGIN);
  const touches = (polygons: readonly Polygon[]): boolean => polygons.length > 0 && rectsOverlap(boundingRect([...polygons]), wide);
  const near = ([e, n]: P): boolean => e >= wide.minE && e < wide.maxE && n >= wide.minN && n < wide.maxN;
  const inside = ([e, n]: P): boolean => e >= rect.minE && e < rect.maxE && n >= rect.minN && n < rect.maxN;
  const grounds = [...map.areas((t) => ['park', 'garden', 'playground'].includes(t.leisure ?? ''))].filter((a) => touches(a.polygons));
  const closed = new Places(grounds.filter((a) => isClosed(a.tags)), (a) => a.polygons);
  /** Whether nobody may go there: it says so, or it lies in a place that does and says nothing else. */
  const isShut = (t: Tags, p: P, own?: string): boolean => isClosed(t) || (!OPEN.has(t.access ?? '') && closed.at(p).some((a) => a.id !== own));

  const osmParks = grounds.filter((a) => a.tags.leisure === 'park' && isOutside(a.tags) && !isClosed(a.tags));
  // (one that OpenStreetMap knows to be private is that in swissTLM3D too)
  const parks: MappedPark[] = [
    ...tlm.filter((a) => a.objektart === TLM_PARK && touches(a.polygons) && !closed.at(middleOf(a.polygons[0]![0]!)).some((c) => c.tags.leisure === 'park')).map(({ uuid, polygons }) => ({ source: uuid, polygons })),
    ...osmParks.map(({ id, polygons }) => ({ source: id, polygons })),
  ].sort((a, b) => (a.source < b.source ? -1 : 1));
  const inPark = new Places(parks, (p) => p.polygons);

  const paths: MappedParkPath[] = [];
  for (const w of map.osm.ways.values()) {
    const t = w.tags;
    const usual = PATHS[t.highway ?? ''];
    if (!usual || t.area === 'yes' || t.informal === 'yes' || t.surface === 'grass' || ['sidewalk', 'crossing'].includes(t.footway ?? '') || t.tunnel || t.bridge || !isThere(t) || isClosed(t)) continue;
    const pts = map.points(w.refs);
    if (pts.length < 2 || !rectsOverlap(boundingRect([[pts]]), wide)) continue;
    const width = metresOf(t.width, 0.5, 8) ?? usual;
    // the places along it: in a park, and no path of swissTLM3D there
    const places = pts.flatMap((b, i): { p: P; corner: boolean; own: boolean }[] => {
      const a = pts[i - 1];
      const n = a ? Math.max(1, Math.ceil(distance(a, b) / STEP)) : 1;
      return Array.from({ length: n }, (_, k) => {
        const p: P = a ? [a[0] + ((b[0] - a[0]) * (k + 1)) / n, a[1] + ((b[1] - a[1]) * (k + 1)) / n] : b;
        return { p, corner: k === n - 1, own: false };
      });
    });
    const park = places.map(({ p }) => inPark.at(p).length > 0);
    const free = places.map(({ p }, i) => park[i]! && ![...lines.near(p, SAME_PATH)].length);
    // up to the path that it joins
    const reach = Math.ceil(SAME_PATH / STEP);
    let run: P[] = [];
    let own = 0;
    const end = (): void => {
      if (own * STEP >= SHORTEST && lengthOf(run) >= SHORTEST) paths.push({ osm: `w${w.id}`, surface: t.surface ?? null, width, line: run });
      run = [];
      own = 0;
    };
    places.forEach(({ p, corner }, i) => {
      const on = park[i]! && free.slice(Math.max(0, i - reach), i + reach + 1).some(Boolean);
      if (!on) return end();
      if (free[i]) own++;
      const goes = i + 1 < places.length && park[i + 1]! && free.slice(Math.max(0, i + 1 - reach), i + 2 + reach).some(Boolean);
      if (corner || !run.length || !goes) run.push(p);
    });
    end();
  }

  // a bed in a park, a square or a street, not one in a garden
  const gardens = new Places(grounds.filter((a) => a.tags.leisure === 'garden'), (a) => a.polygons);
  const beds = [...map.areas((t) => t.landuse === 'flowerbed' && isThere(t))].filter((a) => touches(a.polygons)).flatMap(({ id, tags, polygons }): MappedFlowerBed[] => {
    const at = middleOf(polygons[0]![0]!);
    return isShut(tags, at) || (gardens.at(at).length && !inPark.at(at).length) ? [] : [{ osm: id, polygons }];
  });

  let shut = 0;
  let other = 0;
  /** All that is mapped as equipment: where, and what it is; also what nobody draws. */
  const things: { osm: string; t: Tags; at: P; ring?: P[]; line?: P[] }[] = [];
  for (const x of map.osm.nodes) {
    const p = x.tags.playground ? map.at(x.id) : undefined;
    if (p && near(p) && x.tags.leisure !== 'playground') things.push({ osm: `n${x.id}`, t: x.tags, at: p });
  }
  for (const w of map.osm.ways.values()) {
    if (!w.tags.playground || w.tags.leisure === 'playground') continue;
    const pts = map.points(w.refs);
    const at = pts.length ? middleOf(pts) : undefined;
    if (at && near(at)) things.push({ osm: `w${w.id}`, t: w.tags, at, ...(pts.length > 3 && w.refs[0] === w.refs.at(-1) ? { ring: pts } : pts.length > 1 ? { line: pts } : {}) });
  }
  const mapped = things.filter(({ t, at }) => {
    if (!valuesOf(t).length || !isThere(t)) return false;
    if (!isShut(t, at)) return true;
    if (inside(at)) shut++;
    return false;
  });

  const areas = grounds.filter((a) => a.tags.leisure === 'playground' && isThere(a.tags)).filter((a) => {
    const at = middleOf(a.polygons[0]![0]!);
    if (!isShut(a.tags, at, a.id)) return true;
    if (inside(at)) shut++;
    return false;
  }).sort((a, b) => areaOf(b.polygons) - areaOf(a.polygons) || (a.id < b.id ? -1 : 1));
  // one that is mapped twice, as a way and as a relation
  const once = areas.filter((a, i) => !areas.slice(0, i).some((o) => areaOf(o.polygons) * 0.8 < areaOf(a.polygons) && o.polygons.some((p) => isOn(p, middleOf(a.polygons[0]![0]!)))));
  const inPlayground = new Places(once, (a) => a.polygons);
  /** The area itself can say what it has (`playground=slide`): at its middle, when it is as small as that. */
  for (const a of once) {
    const box = valuesOf(a.tags).length ? boxOf(a.polygons[0]![0]!) : undefined;
    if (box) mapped.push({ osm: a.id, t: a.tags, at: middleOf(a.polygons[0]![0]!) });
  }
  const playgrounds: MappedPlayground[] = once.map((a) => ({
    osm: a.id,
    surface: a.tags.surface ?? null,
    // (a smaller playground in it is what it has)
    items: mapped.filter(({ at }) => a.polygons.some((p) => isOn(p, at))).length + once.filter((o) => o !== a && areaOf(o.polygons) < areaOf(a.polygons) && a.polygons.some((p) => isOn(p, middleOf(o.polygons[0]![0]!)))).length,
    polygons: a.polygons,
  }));
  for (const x of map.osm.nodes) {
    if (x.tags.leisure !== 'playground' || !isThere(x.tags)) continue;
    const at = map.at(x.id);
    if (!at || !near(at) || inPlayground.at(at).length || areas.some((a) => a.polygons.some(([outer]) => footOf(outer!, at).d < SAME_PLAYGROUND)) || playgrounds.some((p) => p.at && distance(p.at, at) < SAME_PLAYGROUND)) continue;
    if (isShut(x.tags, at)) {
      if (inside(at)) shut++;
      continue;
    }
    if (valuesOf(x.tags).length) mapped.push({ osm: `n${x.id}`, t: x.tags, at });
    playgrounds.push({ osm: `n${x.id}`, surface: x.tags.surface ?? null, items: mapped.filter((m) => distance(m.at, at) < AROUND_POINT).length, polygons: [], at: [cm(at[0]), cm(at[1])] });
  }

  const items: MappedPlayItem[] = [];
  // (the shape first: it says more than the point)
  for (const { osm, t, at, ring, line } of [...mapped].sort((a, b) => Number(!(a.ring || a.line)) - Number(!(b.ring || b.line)) || byId(a, b))) {
    const kinds = valuesOf(t).flatMap((v) => ITEMS[v] ?? []);
    if (!kinds.length) {
      if (inside(at)) other++;
      continue;
    }
    const long = line && lengthOf(line);
    if (long && long > LONGEST) {
      if (inside(at)) other++;
      continue;
    }
    // (of several values the first: they are one thing)
    const item = kinds[0]!;
    if (items.some((o) => o.item === item && distance([o.e, o.n], at) < SAME_ITEM)) continue;
    const box = ring && boxOf(ring);
    const size = box && 2 * box.half[1] >= ITEM_SIZE.least && 2 * box.half[0] <= ITEM_SIZE.most ? box : undefined;
    const seats = /^[1-6]$/.test(t.capacity ?? '') ? Number(t.capacity) : null;
    // (a swing is long across the way that it swings)
    const across = item === 'swing' || item === 'basket-swing';
    const along = line ? compass([line[0]!, line.at(-1)!]) : size && compass([[0, 0], size.dir]);
    const [far, beside] = [long ? tenth(Math.max(long, 1)) : size ? tenth(2 * size.half[0]) : null, size ? tenth(2 * size.half[1]) : null];
    items.push({
      osm, item, e: cm(at[0]), n: cm(at[1]),
      direction: (item === 'slide' && line ? along : undefined) ?? compassOf(t.direction) ?? (along === undefined ? null : tenth((along + (across ? 90 : 0)) % 180)),
      length: across ? beside : far,
      width: across ? far : beside,
      seats: item === 'swing' ? seats : null,
    });
  }
  return { parks, paths: paths.sort((a, b) => byId(a, b) || a.line[0]![0] - b.line[0]![0] || a.line[0]![1] - b.line[0]![1]), beds: beds.sort(byId), playgrounds: playgrounds.sort(byId), items: items.sort(byId), closed: shut, other };
}

/** The items this near to a playground that is mapped as a point are its own, m. */
const AROUND_POINT = 25;
/** A playground that is mapped as a point this near to another one is the same, m. */
const SAME_PLAYGROUND = 10;

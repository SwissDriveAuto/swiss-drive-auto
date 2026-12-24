/**
 * The car parks on the ground, off the streets: `amenity=parking` of OpenStreetMap with its single places
 * (`amenity=parking_space`) and the ways that cars drive on in it, and the car parks of swissTLM3D where OpenStreetMap has
 * none. Not here: what is under the ground, on a roof, on several floors or in a building, and small private ones, which
 * can belong to a home. See tools/map/README.md, "Car parks". Parking beside the streets is in areas.ts.
 */
import { pointInPolygon } from '../house/geometry.ts';
import { boundingRect, pad, rectsOverlap, signedArea, type Polygon, type Rect } from '../lib/geometry.ts';
import type { P } from '../lib/polyline.ts';
import { featuresInRect, parseGpkg } from '../map/geopackage.ts';
import type { LocalMap } from '../osm-import/features.ts';
import type { Tags } from '../osm-import/pbf.ts';
import { GRAVEL, isInside } from './areas.ts';
import { ADDITIONS_MARGIN } from './format.ts';
import { forCars, type OsmRoad } from './match.ts';

/** The table of swissTLM3D with the car parks, and its names for them. */
export const TLM_AREAS = 'tlm_areale_verkehrsareal';
const TLM_PUBLIC = 'Oeffentliches Parkplatzareal';
const TLM_PRIVATE = 'Privates Parkplatzareal';

/** The smallest that are taken, m²: open to the public, without a word on it, and private. A smaller one also with that many places. */
const LEAST = { open: 40, unknown: 200, private: 500 } as const;
const LEAST_PLACES = { open: 2, unknown: 8, private: 20 } as const;
const OPEN = new Set(['yes', 'public', 'permissive', 'customers', 'destination', 'visitors']);
/** One with this share of its ground in a parking of OpenStreetMap, of whatever kind, is that one. */
const SAME = 0.1;
/** The places in it by which that is found, m apart. */
const SAMPLE = 3;
/** So many service ways one after the other lead from a street to a car park at most. */
const LEADS = 3;
/** The squares that a car park is looked up by, m. */
const CELL = 100;

/** The columns of the table `car_park`, besides `id` and `geom` (a multipolygon). */
export const CAR_PARK_COLUMNS = ['kind TEXT NOT NULL', 'osm TEXT', 'unpaved INTEGER NOT NULL', 'capacity INTEGER'] as const;
/** The columns of the table `car_park_lane`, besides `id` and `geom` (a line). */
export const CAR_PARK_LANE_COLUMNS = ['osm TEXT NOT NULL'] as const;

export interface MappedCarPark {
  /** `park`: a whole car park. `space`: the place of one car in it, or of a row of cars. */
  kind: 'park' | 'space';
  /** Null for a car park of swissTLM3D. */
  osm: string | null;
  polygons: Polygon[];
  /** Mapped as gravel, grass or the like: nobody paints lines there. */
  unpaved: boolean;
  capacity: number | null;
}

/** A way that cars drive on in a car park, or into it. */
export interface MappedLane {
  osm: string;
  line: P[];
}

export interface CarParks {
  parks: MappedCarPark[];
  lanes: MappedLane[];
}

const capacityOf = (t: Tags): number | null => (/^[1-9]\d{0,3}$/.test(t.capacity ?? '') ? Number(t.capacity) : null);
const sizeOf = (polygons: readonly Polygon[]): number => polygons.reduce((s, p) => s + p.reduce((a, r, i) => a + (i ? -1 : 1) * Math.abs(signedArea(r)), 0), 0);
const isIn = (p: P, polygons: readonly Polygon[]): boolean => polygons.some(([outer, ...holes]) => pointInPolygon([...p], outer!) && !holes.some((h) => pointInPolygon([...p], h)));

/** Whether a parking is a car park on the ground, large enough not to belong to a home. */
export function isCarPark(t: Tags, size: number): boolean {
  if (t.amenity !== 'parking' || (t.parking && t.parking !== 'surface') || t.access === 'no' || t.motorcar === 'no') return false;
  if (isInside(t) || Number(t.layer) > 0 || Number(t.level) > 0 || (t.building && t.building !== 'no') || t.covered === 'yes' || t.tunnel === 'yes' || t.bridge === 'yes') return false;
  const access = !t.access || t.access === 'unknown' ? 'unknown' : OPEN.has(t.access) ? 'open' : 'private';
  return size >= LEAST[access] || (capacityOf(t) ?? 0) >= LEAST_PLACES[access];
}

/** Whether most of a car park of swissTLM3D is one that OpenStreetMap has, or one that it says is none for us. */
function isKnown(own: Polygon, others: readonly Polygon[]): boolean {
  const r = boundingRect([own]);
  const near = others.filter((p) => rectsOverlap(boundingRect([p]), r));
  if (!near.length) return false;
  let [all, known] = [0, 0];
  for (let e = r.minE + SAMPLE / 2; e < r.maxE; e += SAMPLE)
    for (let n = r.minN + SAMPLE / 2; n < r.maxN; n += SAMPLE) {
      if (!isIn([e, n], [own])) continue;
      all++;
      if (isIn([e, n], near)) known++;
    }
  return known > SAME * all;
}

/** The car parks that reach into `rect` or its margin, in a fixed order. `tlm`: the rows of `TLM_AREAS` there. */
export function carParksOf(map: LocalMap, roads: readonly OsmRoad[], tlm: readonly { objektart: unknown; polygons: Polygon[] }[], rect: Rect): CarParks {
  const wide = pad(rect, ADDITIONS_MARGIN);
  const touches = (polygons: readonly Polygon[], r: Rect): boolean => polygons.length > 0 && rectsOverlap(boundingRect([...polygons]), r);
  // (all of them, also those that are left out and those farther out: they say that swissTLM3D has no other one there)
  const all = [...map.areas((t) => t.amenity === 'parking')].filter((a) => a.polygons.length);
  const parks: MappedCarPark[] = all
    .filter((a) => touches(a.polygons, wide) && isCarPark(a.tags, sizeOf(a.polygons)))
    .map(({ id, tags, polygons }) => ({ kind: 'park', osm: id, polygons, unpaved: GRAVEL.has(tags.surface ?? '') || tags.surface === 'grass', capacity: capacityOf(tags) }));
  const known = all.flatMap((a) => a.polygons);
  for (const { objektart, polygons } of tlm) {
    const least = objektart === TLM_PUBLIC ? LEAST.unknown : objektart === TLM_PRIVATE ? LEAST.private : Infinity;
    for (const p of polygons) if (sizeOf([p]) >= least && touches([p], wide) && !isKnown(p, known)) parks.push({ kind: 'park', osm: null, polygons: [p], unpaved: false, capacity: null });
  }
  const cells = new Map<string, Polygon[]>();
  for (const { polygons } of parks)
    for (const p of polygons) {
      const b = boundingRect([p]);
      for (let x = Math.floor(b.minE / CELL); x <= Math.floor(b.maxE / CELL); x++)
        for (let y = Math.floor(b.minN / CELL); y <= Math.floor(b.maxN / CELL); y++) cells.set(`${x},${y}`, [...(cells.get(`${x},${y}`) ?? []), p]);
    }
  const inPark = (p: P): boolean => isIn(p, cells.get(`${Math.floor(p[0] / CELL)},${Math.floor(p[1] / CELL)}`) ?? []);
  for (const { id, tags: t, polygons } of map.areas((x) => x.amenity === 'parking_space' && !isInside(x) && !(Number(x.level) > 0) && x.access !== 'no' && x.parking_space !== 'motorcycle')) {
    const ring = polygons[0]?.[0]?.slice(0, -1);
    if (!ring || !touches(polygons, wide)) continue;
    const middle: P = [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length];
    if (inPark(middle)) parks.push({ kind: 'space', osm: id, polygons: [polygons[0]!], unpaved: false, capacity: capacityOf(t) });
  }
  const lanes = lanesOf(roads, inPark).map((r): MappedLane => ({ osm: `w${r.way}`, line: r.pts }));
  const number = (id: string): number => Number(id.slice(1));
  const first = (p: MappedCarPark): P => p.polygons[0]![0]![0]!;
  parks.sort((a, b) =>
    a.kind !== b.kind ? (a.kind < b.kind ? -1 : 1)
    : a.osm && b.osm ? (a.osm[0] !== b.osm[0] ? (a.osm[0]! > b.osm[0]! ? -1 : 1) : number(a.osm) - number(b.osm))
    : a.osm ? -1 : b.osm ? 1 : first(a)[0] - first(b)[0] || first(a)[1] - first(b)[1]);
  return { parks, lanes };
}

/** The ways in the car parks, and the service ways that lead from there to a street, in the order of the roads. */
function lanesOf(roads: readonly OsmRoad[], inPark: (p: P) => boolean): OsmRoad[] {
  const open = roads.filter((r) => forCars(r) && r.level === 'open');
  const joined = new Map<number, OsmRoad[]>();
  for (const r of open) if (r.tags.highway === 'service') for (const id of r.refs) joined.set(id, [...(joined.get(id) ?? []), r]);
  const found = new Set(open.filter((r) => stations(r.pts).some(inPark)));
  let last = [...found];
  for (let step = 0; step < LEADS && last.length; step++) {
    last = [...new Set(last.flatMap((r) => (r.tags.highway === 'service' ? r.refs.flatMap((id) => joined.get(id) ?? []) : [])))].filter((r) => !found.has(r));
    for (const r of last) found.add(r);
  }
  return open.filter((r) => found.has(r));
}

/** Points along a line, close enough to find a car park that it crosses. */
function stations(pts: readonly P[]): P[] {
  return pts.flatMap((b, i): P[] => {
    if (!i) return [b];
    const a = pts[i - 1]!;
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 4));
    return Array.from({ length: n }, (_, k): P => [a[0] + ((b[0] - a[0]) * (k + 1)) / n, a[1] + ((b[1] - a[1]) * (k + 1)) / n]);
  });
}

/** The car parks and their single places of an additions file whose box meets a rectangle. */
export function readCarParks(file: string, rect: Rect): MappedCarPark[] {
  return (featuresInRect(file, 'car_park', ['kind', 'osm', 'unpaved', 'capacity'], rect) as { kind: MappedCarPark['kind']; osm: string | null; unpaved: number; capacity: number | null; geom: Uint8Array }[]).map(({ geom, unpaved, ...r }) => ({ ...r, unpaved: unpaved === 1, polygons: parseGpkg(geom).polygons }));
}

/** The ways in the car parks of an additions file whose box meets a rectangle. */
export function readCarParkLanes(file: string, rect: Rect): MappedLane[] {
  return (featuresInRect(file, 'car_park_lane', ['osm'], rect) as { osm: string; geom: Uint8Array }[]).flatMap(({ osm, geom }) => parseGpkg(geom).lines.map((l) => ({ osm, line: Array.from({ length: l.length / 3 }, (_, i): P => [l[i * 3]!, l[i * 3 + 1]!]) })));
}

/** The counts of a cut in words, for the log. */
export const carParksSummary = ({ parks, lanes }: CarParks): string => {
  const own = parks.filter((p) => p.kind === 'park');
  return `${own.length} car parks (${own.filter((p) => !p.osm).length} only in swissTLM3D) with ${parks.length - own.length} single places and ${lanes.length} ways, `;
};

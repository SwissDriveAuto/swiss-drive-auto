/**
 * The areas of an extract that the map takes: parking beside the streets, and
 * squares and pedestrian areas (tools/map/README.md, "OpenStreetMap
 * additions"). Car parks off the street are not among them: swissTLM3D has
 * those.
 */
import { boundingRect, rectsOverlap, type Polygon, type Rect } from '../lib/geometry.ts';
import { distance, type P } from '../lib/polyline.ts';
import type { AreaFeature, LocalMap } from '../osm-import/features.ts';
import type { Tags } from '../osm-import/pbf.ts';
import type { AreaKind, MappedArea, MappedStreet, Orientation } from './format.ts';
import { forCars, SegmentIndex, type OsmRoad } from './match.ts';

/** Not on the ground outside: in a building, under the ground or on another floor. */
export const isInside = (t: Tags): boolean => Number(t.layer) < 0 || Number(t.level) < 0 || t.indoor === 'yes' || t.location === 'underground' || t.location === 'indoor';

const BESIDE_STREET = new Set(['street_side', 'lane', 'on_kerb', 'half_on_kerb']);
const ORIENTATIONS: ReadonlySet<string> = new Set<Orientation>(['parallel', 'diagonal', 'perpendicular']);
const GRAVEL = new Set(['gravel', 'fine_gravel', 'compacted', 'pebblestone', 'unpaved', 'ground', 'dirt', 'earth', 'sand', 'grass_paver', 'woodchips']);
const GREEN = (t: Tags): boolean => ['grass', 'flowerbed', 'meadow', 'village_green', 'recreation_ground'].includes(t.landuse ?? '') || ['park', 'garden', 'playground'].includes(t.leisure ?? '') || t.natural === 'water' || t.natural === 'shrubbery';

/** The street of a parking area is this near to it, m. */
const STREET_REACH = 12;
/** A street takes a parking area from a driveway or a service road that is nearer by less than this, m. */
const STREET_FIRST = 3;

/** What an area is for the map, or undefined. */
export function areaKind(t: Tags): AreaKind | undefined {
  if (isInside(t) || Number(t.layer) > 0 || Number(t.level) > 0 || t.building || t.tunnel === 'yes' || t.bridge === 'yes') return undefined;
  if (t.amenity === 'parking') return BESIDE_STREET.has(t.parking ?? '') && t.access !== 'no' ? 'parking' : undefined;
  if (GREEN(t) || t.surface === 'grass') return undefined;
  if (t.place === 'square') return 'square';
  // (a relation is an area without the tag)
  return t.highway === 'pedestrian' && (t.area === 'yes' || t.type === 'multipolygon') ? 'pedestrian' : undefined;
}

/** The streets of the parking areas: every road of the same name that joins the one beside an area, as who maps the parking of a street maps all of it. */
export function streetsOf(parking: readonly AreaFeature[], roads: readonly OsmRoad[]): OsmRoad[] {
  const index = new SegmentIndex(roads.filter((r) => forCars(r) && r.level !== 'tunnel'));
  const isLane = (r: OsmRoad): boolean => r.tags.highway === 'service' || r.group === 'track';
  const found = new Set<OsmRoad>();
  for (const { polygons } of parking) {
    // the road that is nearest to most of its corners
    const votes = new Map<OsmRoad, number>();
    for (const p of polygons.flatMap((q) => q[0]!)) {
      let best: { road: OsmRoad; d: number } | undefined;
      for (const { item: road, d: gap } of index.near(p, STREET_REACH)) {
        const d = gap + (isLane(road) ? STREET_FIRST : 0);
        if (!best || d < best.d || (d === best.d && road.way < best.road.way)) best = { road, d };
      }
      if (best) votes.set(best.road, (votes.get(best.road) ?? 0) + 1);
    }
    const [road] = [...votes].sort(([a, n], [b, m]) => m - n || a.way - b.way)[0] ?? [];
    if (road) found.add(road);
  }
  // on along the roads of that name
  const at = new Map<number, OsmRoad[]>();
  for (const r of roads) if (forCars(r) && r.tags.name) for (const id of r.refs) at.set(id, [...(at.get(id) ?? []), r]);
  for (const r of found) if (r.tags.name) for (const id of r.refs) for (const next of at.get(id) ?? []) if (next.tags.name === r.tags.name) found.add(next);
  return [...found].sort((a, b) => a.way - b.way);
}

/** The areas that reach into `wide`, and the streets there whose parking is mapped, in a fixed order. */
export function areasOf(map: LocalMap, roads: readonly OsmRoad[], wide: Rect): { areas: MappedArea[]; streets: MappedStreet[] } {
  const touches = (polygons: readonly Polygon[]): boolean => polygons.length > 0 && rectsOverlap(boundingRect([...polygons]), wide);
  const found = [...map.areas((t) => !!areaKind(t))];
  const plain = found.filter((a) => touches(a.polygons)).map(({ id, tags: t, polygons }): MappedArea => {
    const kind = areaKind(t)!;
    const capacity = /^\d+$/.test(t.capacity ?? '') ? Number(t.capacity) : 0;
    return { kind, osm: id, polygons, gravel: GRAVEL.has(t.surface ?? ''), orientation: kind === 'parking' && ORIENTATIONS.has(t.orientation ?? '') ? (t.orientation as Orientation) : null, capacity: kind === 'parking' && capacity > 0 ? capacity : null };
  });
  // the lawns and beds in a square stay as they are
  const squares = plain.filter((a) => a.kind !== 'parking').map((a) => boundingRect(a.polygons));
  const greens = squares.length ? [...map.areas(GREEN)].filter((g) => touches(g.polygons) && squares.some((s) => rectsOverlap(boundingRect(g.polygons), s))) : [];
  const areas = [...plain, ...greens.map((g): MappedArea => ({ kind: 'green', osm: g.id, polygons: g.polygons, gravel: false, orientation: null, capacity: null }))];
  const number = (id: string): number => Number(id.slice(1));
  areas.sort((a, b) => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0) || (a.osm[0]! > b.osm[0]! ? -1 : a.osm[0]! < b.osm[0]! ? 1 : number(a.osm) - number(b.osm)));
  const streets = streetsOf(found.filter((a) => areaKind(a.tags) === 'parking'), roads)
    .filter((r) => r.pts.length > 1 && r.pts.some((p, i) => i > 0 && meets(r.pts[i - 1]!, p, wide)))
    .map((r) => ({ osm: `w${r.way}`, pts: r.pts.filter((p, i) => !i || distance(p, r.pts[i - 1]!) > 0) }));
  return { areas, streets };
}

/** Whether the box of a segment meets a rectangle. */
const meets = (a: P, b: P, r: Rect): boolean => Math.min(a[0], b[0]) <= r.maxE && Math.max(a[0], b[0]) >= r.minE && Math.min(a[1], b[1]) <= r.maxN && Math.max(a[1], b[1]) >= r.minN;

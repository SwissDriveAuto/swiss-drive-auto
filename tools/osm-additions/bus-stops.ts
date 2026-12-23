/**
 * The bus stops of an extract, one per side of the road. The one source is
 * `highway=bus_stop`. More than half of these nodes lie on the road, where the
 * bus stops: there the platforms beside them say on which side people wait.
 */
import { distance, footOf, type P } from '../lib/polyline.ts';
import type { LocalMap } from '../osm-import/features.ts';
import type { Tags } from '../osm-import/pbf.ts';
import { forCars, type OsmRoad } from './match.ts';

/** A platform belongs to the nearest stop on the road within this distance, m. */
const PLATFORM_REACH = 12;

export interface BusStop {
  node: number;
  tags: Tags;
  /** Where people wait, as mapped: the stop, or the nearest place of its platform. */
  at: P;
  shelter: boolean;
  bench: boolean;
}

export const isBusStop = (t: Tags): boolean => t.highway === 'bus_stop';

/** The stops, and those on the road that are mapped beside it too. */
export function busStops(map: LocalMap, roads: readonly OsmRoad[]): { stops: BusStop[]; merged: number[] } {
  const nodes = map.osm.nodes.filter((x) => isBusStop(x.tags)).flatMap((x) => (map.at(x.id) ? [{ id: x.id, tags: x.tags, at: map.at(x.id) as P }] : []));
  const ids = new Set(nodes.map((x) => x.id));
  const roadsAt = new Map<number, OsmRoad>();
  for (const r of roads) if (forCars(r)) for (const id of r.refs) if (ids.has(id) && !roadsAt.has(id)) roadsAt.set(id, r);
  const onRoad = nodes.filter((x) => roadsAt.has(x.id));
  const isPlatform = (t: Tags): boolean => (t.public_transport === 'platform' || t.highway === 'platform') && t.railway !== 'platform';
  const platforms = [
    ...map.osm.nodes.filter((x) => (isPlatform(x.tags) || isBusStop(x.tags)) && !roadsAt.has(x.id)).map((x) => ({ tags: x.tags, pts: map.points([x.id]) as P[] })),
    ...[...map.osm.ways.values()].filter((w) => isPlatform(w.tags)).sort((a, b) => a.id - b.id).map((w) => ({ tags: w.tags, pts: map.points(w.refs) as P[] })),
  ];
  const near = (pts: P[], p: P): P => (pts.length > 1 ? footOf(pts, p).at : pts[0]!);
  // each platform goes to one stop: a stop per direction has its own
  const own = new Map<number, { tags: Tags; at: P }[]>();
  for (const { tags, pts } of platforms) {
    if (!pts.length) continue;
    let best: { id: number; at: P; d: number } | undefined;
    for (const x of onRoad) {
      if (tags.name && x.tags.name && tags.name !== x.tags.name) continue;
      const at = near(pts, x.at);
      const d = distance(at, x.at);
      if (d <= PLATFORM_REACH && (!best || d < best.d)) best = { id: x.id, at, d };
    }
    if (best) own.set(best.id, [...(own.get(best.id) ?? []), { tags, at: best.at }]);
  }
  const stops: BusStop[] = [];
  const merged: number[] = [];
  const yes = (k: 'shelter' | 'bench', ...tags: Tags[]): boolean => tags.some((t) => t[k] === 'yes');
  for (const { id, tags, at } of nodes) {
    const add = (place: P, ...more: Tags[]): void => void stops.push({ node: id, tags, at: place, shelter: yes('shelter', tags, ...more), bench: yes('bench', tags, ...more) });
    const road = roadsAt.get(id);
    const sides: { side: number; list: { tags: Tags; at: P }[] }[] = [];
    for (const p of road ? (own.get(id) ?? []) : []) {
      const i = Math.max(1, road!.refs.indexOf(id));
      const [a, b] = [map.at(road!.refs[i - 1]!) ?? at, map.at(road!.refs[i]!) ?? at];
      const side = Math.sign((b[0] - a[0]) * (p.at[1] - at[1]) - (b[1] - a[1]) * (p.at[0] - at[0]));
      const same = sides.find((s) => s.side === side);
      if (same) same.list.push(p);
      else sides.push({ side, list: [p] });
    }
    if (!sides.length) add(at);
    let some = !sides.length;
    for (const { list } of sides) {
      // a platform that is a stop of its own is there already
      if (list.some((p) => isBusStop(p.tags))) continue;
      const first = list.reduce((x, y) => (distance(y.at, at) < distance(x.at, at) ? y : x));
      add(first.at, ...list.map((p) => p.tags));
      some = true;
    }
    if (!some) merged.push(id);
  }
  return { stops, merged };
}

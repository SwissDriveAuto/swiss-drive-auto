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
/** One-way streets where buses drive both ways. */
const BOTH_WAYS = ['oneway:bus', 'oneway:psv'];

export interface BusStop {
  node: number;
  tags: Tags;
  /** Where people wait, as mapped: the stop, or the nearest place of its platform. */
  at: P;
  /** On a one-way road without a platform: the way the traffic drives, degrees clockwise from north. The stop is on its right. */
  direction?: number;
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
  /** Per stop, those that got a platform within its reach. */
  const takers = new Map<number, Set<number>>();
  for (const { tags, pts } of platforms) {
    if (!pts.length) continue;
    let best: { id: number; at: P; d: number } | undefined;
    const reached: number[] = [];
    for (const x of onRoad) {
      if (tags.name && x.tags.name && tags.name !== x.tags.name) continue;
      const at = near(pts, x.at);
      const d = distance(at, x.at);
      if (d <= PLATFORM_REACH) reached.push(x.id);
      if (d <= PLATFORM_REACH && (!best || d < best.d)) best = { id: x.id, at, d };
    }
    for (const id of reached) if (best && id !== best.id) takers.set(id, (takers.get(id) ?? new Set()).add(best.id));
    if (best) own.set(best.id, [...(own.get(best.id) ?? []), { tags, at: best.at }]);
  }
  const stops: BusStop[] = [];
  const merged: number[] = [];
  const yes = (k: 'shelter' | 'bench', ...tags: Tags[]): boolean => tags.some((t) => t[k] === 'yes');
  /** The platforms of a stop on the road by the side they are on. */
  const sidesOf = (id: number, at: P): { side: number; list: { tags: Tags; at: P }[] }[] => {
    const sides: { side: number; list: { tags: Tags; at: P }[] }[] = [];
    for (const p of own.get(id) ?? []) {
      const [a, b] = stretch(id, at);
      const side = Math.sign((b[0] - a[0]) * (p.at[1] - at[1]) - (b[1] - a[1]) * (p.at[0] - at[0]));
      const same = sides.find((s) => s.side === side);
      if (same) same.list.push(p);
      else sides.push({ side, list: [p] });
    }
    return sides;
  };
  /** The piece of the road at a stop, as it is drawn. */
  const stretch = (id: number, at: P): [P, P] => {
    const { refs } = roadsAt.get(id)!;
    const i = Math.max(1, refs.indexOf(id));
    return [map.at(refs[i - 1]!) ?? at, map.at(refs[i]!) ?? at];
  };
  const placeOf = new Map(onRoad.map((x) => [x.id, x.at]));
  for (const { id, tags, at } of nodes) {
    const add = (place: P, more: readonly Tags[] = [], direction?: number): void =>
      void stops.push({ node: id, tags, at: place, ...(direction === undefined ? {} : { direction }), shelter: yes('shelter', tags, ...more), bench: yes('bench', tags, ...more) });
    const road = roadsAt.get(id);
    const sides = road ? sidesOf(id, at) : [];
    if (!sides.length) {
      // the stop beside it has the platforms of both sides
      if ([...(takers.get(id) ?? [])].some((other) => sidesOf(other, placeOf.get(other)!).length > 1)) merged.push(id);
      else if (road?.oneWay && !BOTH_WAYS.some((k) => road.tags[k] === 'no')) {
        const [a, b] = stretch(id, at);
        add(at, [], ((Math.atan2((b[0] - a[0]) * road.oneWay, (b[1] - a[1]) * road.oneWay) * 180) / Math.PI + 360) % 360);
      } else add(at);
      continue;
    }
    // (a platform that is a stop of its own is there already)
    const free = sides.filter(({ list }) => !list.some((p) => isBusStop(p.tags)));
    if (!free.length) merged.push(id);
    for (const { list } of free) {
      const first = list.reduce((x, y) => (distance(y.at, at) < distance(x.at, at) ? y : x));
      add(first.at, list.map((p) => p.tags));
    }
  }
  return { stops, merged };
}

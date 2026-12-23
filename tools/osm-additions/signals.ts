/**
 * The traffic lights of an extract, one per approach: the arm of a junction,
 * or the direction of a road, whose traffic stops there. OpenStreetMap has a
 * node per signal, on the road: before the junction, on each lane that has a
 * way of its own, or one for the whole junction in its middle.
 */
import { distance, type P } from '../lib/polyline.ts';
import type { LocalMap } from '../osm-import/features.ts';
import type { Tags } from '../osm-import/pbf.ts';
import { forCars, type OsmRoad } from './match.ts';

/** A junction that a light without a direction is for lies this near, m. */
const JUNCTION_REACH = 60;
/** The lights of an arm stand this near the middle of its junction, m; so does another node of a large junction. */
const ARM_REACH = 40;
/** Lights for the same direction are one approach within this distance along the road and across it (its lanes), m, and this angle, degrees. */
const ONE_APPROACH = { along: 20, across: 12, angle: 30 };
/** The road of an arm is looked for this far out of the junction, m: in its middle all roads are near. */
const ARM_STEP = 8;

export interface Approach {
  /** The node of the light. */
  node: number;
  at: P;
  /** The way its traffic drives, degrees clockwise from north. */
  direction: number;
  /** The road, and a place on it to find its line of swissTLM3D by. */
  road: OsmRoad;
  on: P;
}

export interface TrafficLights {
  approaches: Approach[];
  /** Mapped lights that give none: on no street for cars, or in a tunnel. */
  dropped: { node: number; why: 'no-road' | 'tunnel' }[];
  /** Mapped lights whose approach another light has. */
  merged: number[];
}

/** One way out of a node along a road: the next point is `refs[i + step]`. */
interface Arm {
  road: OsmRoad;
  i: number;
  step: 1 | -1;
}

/** Which way a light on a road is for, in the direction its way is drawn. A crossing with lights has it only when the tag of the direction says that cars have one there. */
const directionTag = (t: Tags): string | undefined => t['traffic_signals:direction'] ?? (t.highway === 'traffic_signals' ? t.direction : undefined);
export const isTrafficLight = (t: Tags): boolean => t.highway === 'traffic_signals' || (t.highway === 'crossing' && !!t['traffic_signals:direction']);

/** The value of the tag, when it is one of its three. */
const wayOf = (t: Tags): 'forward' | 'backward' | 'both' | undefined => {
  const v = directionTag(t);
  return v === 'forward' || v === 'backward' || v === 'both' ? v : undefined;
};

const RANKS = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street'];
const rank = (r: OsmRoad): number => {
  const i = RANKS.indexOf((r.tags.highway ?? '').replace('_link', ''));
  return i < 0 ? RANKS.length : i;
};
/**
 * The road that a light on several is meant for: one that goes through, then a one-way street (its light needs no
 * tag), then the higher class. The bearing decides the rest, not the number of a way, which says nothing.
 */
function mainRoad(own: readonly Arm[], bearingOf: (a: Arm) => number): OsmRoad {
  const passes = (a: Arm): number => Number(own.some((b) => b.road === a.road && b.i === a.i && b.step !== a.step));
  return [...own].sort((a, b) => passes(b) - passes(a) || Math.abs(b.road.oneWay) - Math.abs(a.road.oneWay) || rank(a.road) - rank(b.road) || bearingOf(a) - bearingOf(b))[0]!.road;
}

const bearing = (a: P, b: P): number => ((Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI + 360) % 360;
const turned = (a: number, b: number): number => Math.abs(((a - b + 540) % 360) - 180);

export function trafficLights(map: LocalMap, roads: readonly OsmRoad[]): TrafficLights {
  const lights = new Map(map.osm.nodes.filter((x) => isTrafficLight(x.tags)).map((x) => [x.id, x.tags]));
  if (!lights.size) return { approaches: [], dropped: [], merged: [] };
  const arms = new Map<number, Arm[]>();
  for (const road of roads)
    if (forCars(road))
      road.refs.forEach((id, i) => {
        const list = arms.get(id) ?? [];
        arms.set(id, list);
        if (i > 0) list.push({ road, i, step: -1 });
        if (i + 1 < road.refs.length) list.push({ road, i, step: 1 });
      });
  // (a driveway or a field track makes no junction)
  const streets = (id: number): Arm[] => (arms.get(id) ?? []).filter((a) => a.road.tags.highway !== 'service' && a.road.group !== 'track');
  /** Whether traffic runs along an arm: out of the node, or into it. */
  const runs = ({ road, step }: Arm, out: boolean): boolean => !road.oneWay || (road.oneWay === step) === out;
  const pointOf = ({ road, i, step }: Arm): P | undefined => map.at(road.refs[i + step]!);
  /** Where a two-way street splits into its two directions, round an island or as a divided road: they leave it side by side, and no other road is there. */
  const isSplit = (id: number, list: readonly Arm[]): boolean => {
    const [one, ...rest] = [...list].sort((a, b) => Math.abs(a.road.oneWay) - Math.abs(b.road.oneWay));
    const at = map.at(id);
    if (list.length !== 3 || !at || one!.road.oneWay || rest.some((a) => !a.road.oneWay) || runs(rest[0]!, true) === runs(rest[1]!, true)) return false;
    const [p, q, r] = [one!, ...rest].map(pointOf);
    return !!p && !!q && !!r && turned(bearing(at, q), bearing(at, r)) <= 60 && [q, r].every((x) => turned(bearing(at, p), bearing(at, x)) >= 120);
  };
  const isJunction = (id: number): boolean => {
    const list = streets(id);
    return list.length > 2 && !isSplit(id, list);
  };

  /**
   * The nodes along an arm with their distance, over the ends of ways, up to a junction (the last one). `against`: the
   * traffic comes towards us, which counts where the directions of a street split.
   */
  function* walk(from: Arm, against: boolean): Generator<{ id: number; d: number; at: P; before: P; road: OsmRoad }> {
    let arm = from;
    let before = map.at(arm.road.refs[arm.i]!);
    for (let d = 0; before; ) {
      const id = arm.road.refs[arm.i + arm.step]!;
      const at = map.at(id);
      if (!at) return;
      d += distance(before, at);
      yield { id, d, at, before, road: arm.road };
      if (isJunction(id)) return;
      const i = arm.i + arm.step;
      if (arm.road.refs[i + arm.step] !== undefined) arm = { ...arm, i };
      else {
        const { road } = arm;
        const came = bearing(before, at);
        let on = streets(id).filter((a) => a.road !== road);
        if (on.length > 1) on = on.filter((a) => runs(a, !against) && pointOf(a) && turned(came, bearing(at, pointOf(a)!)) < 90);
        if (on.length !== 1) return;
        arm = on[0]!;
      }
      before = at;
    }
  }

  /** The arms that a light can be for: of the streets, and of driveways and tracks only where there is no street. */
  const armsOf = (node: number): Arm[] => {
    const own = (arms.get(node) ?? []).filter((a) => a.road.level !== 'tunnel');
    const main = own.filter((a) => streets(node).includes(a));
    return main.length ? main : own;
  };
  /** A light in the middle of a junction, or where a street splits: for every arm that leads there. */
  const isMiddle = (node: number, tags: Tags): boolean => streets(node).length > 2 && !wayOf(tags);

  /** The directions of the traffic that a light on a road is for. */
  const through = (node: number, tags: Tags): { road: OsmRoad; direction: number }[] => {
    const own = armsOf(node);
    if (!own.length) return [];
    const road = mainRoad(own, (a) => bearing(map.at(node)!, pointOf(a) ?? map.at(node)!));
    const i = road.refs.indexOf(node);
    const pass = (step: 1 | -1): { road: OsmRoad; direction: number }[] => {
      const [a, b] = [map.at(road.refs[i - step] ?? node), map.at(road.refs[i + step] ?? node)];
      return a && b && distance(a, b) > 0 ? [{ road, direction: bearing(a, b) }] : [];
    };
    const junction = (step: 1 | -1): number => {
      const others = own.filter((a) => a.road !== road);
      const arm = own.find((a) => a.road === road && a.i === i && a.step === step) ?? (others.length === 1 ? others[0] : undefined);
      if (arm)
        for (const x of walk(arm, false)) {
          if (x.d > JUNCTION_REACH) break;
          if (isJunction(x.id)) return x.d;
        }
      return Infinity;
    };
    const tag = wayOf(tags);
    if (road.oneWay) return pass(road.oneWay);
    if (tag) return tag === 'both' ? [...pass(1), ...pass(-1)] : pass(tag === 'forward' ? 1 : -1);
    const [ahead, back] = [junction(1), junction(-1)];
    // no junction near: lights for people who cross, which stop both directions
    return ahead === back ? [...pass(1), ...pass(-1)] : pass(ahead < back ? 1 : -1);
  };


  const found: Approach[] = [];
  const dropped: TrafficLights['dropped'] = [];
  const merged: number[] = [];
  for (const [node, tags] of [...lights].sort(([a], [b]) => a - b)) {
    const at = map.at(node);
    if (!at) continue;
    if (!armsOf(node).length) {
      dropped.push({ node, why: arms.has(node) ? 'tunnel' : 'no-road' });
      continue;
    }
    if (!isMiddle(node, tags)) {
      for (const x of through(node, tags)) found.push({ node, at, ...x, on: at });
      continue;
    }
    let some = false;
    for (const arm of armsOf(node)) {
      if (!runs(arm, false)) continue;
      let on: { p: P; road: OsmRoad } | undefined;
      let has = false;
      for (const x of walk(arm, true)) {
        if (!on && x.d >= ARM_STEP) {
          const back = (x.d - ARM_STEP) / distance(x.before, x.at);
          on = { p: [x.at[0] + (x.before[0] - x.at[0]) * back, x.at[1] + (x.before[1] - x.at[1]) * back], road: x.road };
        }
        if (x.d > ARM_REACH) break;
        // the arm has a light of its own for the traffic to here, or leads to another node of the same junction
        const light = lights.get(x.id);
        has ||= !!light && (isMiddle(x.id, light) || through(x.id, light).some((t) => turned(t.direction, bearing(x.at, x.before)) < 90));
      }
      const next = pointOf(arm);
      if (has || !next) continue;
      some = true;
      on ??= { p: next, road: arm.road };
      found.push({ node, at, direction: bearing(on.p, at), road: on.road, on: on.p });
    }
    if (!some) merged.push(node);
  }

  // ---- one light per approach
  const approaches: Approach[] = [];
  const left = new Set(found);
  const together = (a: Approach, b: Approach): boolean => {
    if (turned(a.direction, b.direction) > ONE_APPROACH.angle) return false;
    const { along, right } = offset(a, b);
    return Math.abs(along) <= ONE_APPROACH.along && Math.abs(right) <= ONE_APPROACH.across;
  };
  for (const first of found) {
    if (!left.delete(first)) continue;
    const group = [first];
    for (const a of group) for (const b of left) if (together(a, b)) left.delete(b), group.push(b);
    // at the right edge of the outermost lane, and there where the traffic stops first
    const places = group.map((a) => ({ a, ...offset(first, a) }));
    const edge = Math.max(...places.map((p) => p.right)) - 2;
    approaches.push(places.filter((p) => p.right >= edge).reduce((x, y) => (y.along < x.along ? y : x)).a);
  }
  const kept = new Set(approaches.map((a) => a.node));
  for (const node of new Set(found.map((a) => a.node))) if (!kept.has(node)) merged.push(node);
  return { approaches, dropped, merged };
}

/** How far b lies ahead of a and to its right, seen in the direction a's traffic drives, m. */
function offset(a: Approach, b: Approach): { along: number; right: number } {
  const t = (a.direction * Math.PI) / 180;
  const [x, y] = [b.at[0] - a.at[0], b.at[1] - a.at[1]];
  return { along: x * Math.sin(t) + y * Math.cos(t), right: x * Math.cos(t) - y * Math.sin(t) };
}

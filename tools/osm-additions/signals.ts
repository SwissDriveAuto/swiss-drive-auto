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
  const isJunction = (id: number): boolean => streets(id).length > 2;

  /** The nodes along an arm with their distance, over the ends of ways, up to a junction (the last one) or `reach`. */
  function* walk(from: Arm, reach: number): Generator<{ id: number; d: number; at: P; before: P; road: OsmRoad }> {
    let arm = from;
    let before = map.at(arm.road.refs[arm.i]!);
    for (let d = 0; before; ) {
      const id = arm.road.refs[arm.i + arm.step]!;
      const at = map.at(id);
      if (!at || (d += distance(before, at)) > reach) return;
      yield { id, d, at, before, road: arm.road };
      if (isJunction(id)) return;
      const i = arm.i + arm.step;
      if (arm.road.refs[i + arm.step] !== undefined) arm = { ...arm, i };
      else {
        const { road } = arm;
        const on = streets(id).filter((a) => a.road !== road);
        if (on.length !== 1) return;
        arm = on[0]!;
      }
      before = at;
    }
  }
  /** Whether traffic runs along an arm: out of the node, or into it. */
  const runs = ({ road, step }: Arm, out: boolean): boolean => !road.oneWay || (road.oneWay === step) === out;

  const found: Approach[] = [];
  const dropped: TrafficLights['dropped'] = [];
  const merged: number[] = [];
  for (const [node, tags] of [...lights].sort(([a], [b]) => a - b)) {
    const at = map.at(node);
    if (!at) continue;
    const all = arms.get(node) ?? [];
    const own = all.filter((a) => a.road.level !== 'tunnel');
    if (!own.length) {
      dropped.push({ node, why: all.length ? 'tunnel' : 'no-road' });
      continue;
    }
    const tag = directionTag(tags);
    const tagged = tag === 'forward' || tag === 'backward' || tag === 'both' ? tag : undefined;
    if (isJunction(node) && !tagged) {
      let some = false;
      for (const arm of streets(node)) {
        if (!runs(arm, false)) continue;
        let on: { p: P; road: OsmRoad } | undefined;
        let has = false;
        for (const x of walk(arm, ARM_REACH)) {
          if (!on && x.d >= ARM_STEP) {
            const back = (x.d - ARM_STEP) / distance(x.before, x.at);
            on = { p: [x.at[0] + (x.before[0] - x.at[0]) * back, x.at[1] + (x.before[1] - x.at[1]) * back], road: x.road };
          }
          // the arm has its own light, or leads to another node of the same junction
          has ||= lights.has(x.id);
        }
        if (has) continue;
        const next = map.at(arm.road.refs[arm.i + arm.step]!);
        if (!next) continue;
        some = true;
        on ??= { p: next, road: arm.road };
        found.push({ node, at, direction: bearing(on.p, at), road: on.road, on: on.p });
      }
      if (!some) merged.push(node);
      continue;
    }
    // on a road: the way it is drawn in; where two ways meet, that of the first
    const road = (own.find((a) => a.road.oneWay) ?? own[0]!).road;
    const i = road.refs.indexOf(node);
    const pass = (step: 1 | -1): number | undefined => {
      const [a, b] = [map.at(road.refs[i - step] ?? node), map.at(road.refs[i + step] ?? node)];
      return a && b && distance(a, b) > 0 ? bearing(a, b) : undefined;
    };
    const junction = (step: 1 | -1): number => {
      const arm = own.find((a) => a.road === road && a.i === i && a.step === step) ?? own.find((a) => a.road !== road);
      if (arm) for (const x of walk(arm, JUNCTION_REACH)) if (isJunction(x.id)) return x.d;
      return Infinity;
    };
    let steps: (1 | -1)[];
    if (road.oneWay) steps = [road.oneWay];
    else if (tagged) steps = tagged === 'both' ? [1, -1] : [tagged === 'forward' ? 1 : -1];
    else {
      const [ahead, back] = [junction(1), junction(-1)];
      // no junction near: lights for people who cross, which stop both directions
      steps = ahead === back ? [1, -1] : [ahead < back ? 1 : -1];
    }
    for (const step of steps) {
      const direction = pass(step);
      if (direction !== undefined) found.push({ node, at, direction, road, on: at });
    }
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

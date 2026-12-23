/**
 * The player's zebra crossings and the places where the player hid one (pure, no DOM): from a place on the road graph
 * to the saved change (road-changes.ts, kinds `crossing` and `no-crossing`) and back to the graph of today. How they are
 * painted on the drawn road, and what they replace, is in street-life.ts.
 */
import { NAV_FLAG } from '../../tools/map/world/nav-format.ts';
import { isCrossingChange, newChangeId, type CrossingChange, type RoadChange } from './road-changes.ts';
import { placeOf } from './road-design.ts';
import { stretchLength, stretchOf, type Origin } from './road-place.ts';
import type { NavGraph, Snap } from './route.ts';

/** No crossing is painted on a road narrower than this, m. */
export const CROSSING_MIN_WIDTH = 2.5;
/** The saved stretch around the middle of a crossing, m: longer than `SIDE_TOLERANCE` of road-place.ts, so that it is found also where a newer build draws the road beside it. */
const STRETCH = 4;

/** A place on the road graph of today. */
export interface PlacedCrossing {
  /** The id of the change. */
  id: string;
  /** No crossing of the game is painted here; else this is one of the player. */
  hidden: boolean;
  /** The middle, on the line of the graph, m. */
  x: number;
  y: number;
  z: number;
  /** The unit vector along the road; on a one-way road with the traffic. */
  dx: number;
  dz: number;
  oneway: boolean;
}

/** Whether a crossing can lie on this edge of the graph: a road for cars, not in a tunnel. */
export const takesCrossing = (g: NavGraph, edge: number): boolean => (g.flags[edge]! & (NAV_FLAG.car | NAV_FLAG.tunnel)) === NAV_FLAG.car;

/** The unit vector along an edge at a distance along it. */
function along(g: NavGraph, edge: number, d: number): [number, number] {
  const [a, b] = [g.pointAt(edge, Math.max(0, d - 1)), g.pointAt(edge, Math.min(g.planLength[edge]!, d + 1))];
  const run = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return [(b[0] - a[0]) / run, (b[1] - a[1]) / run];
}

/** The place on an edge for the middle of a crossing, a little inside its ends. */
const inside = (g: NavGraph, edge: number, d: number): number => {
  const length = g.planLength[edge]!;
  const half = Math.min(STRETCH, length) / 2;
  return Math.max(half, Math.min(length - half, d));
};

const placeAt = (g: NavGraph, edge: number, d: number, id: string, hidden: boolean): PlacedCrossing => {
  const [x, z, y] = g.pointAt(edge, d);
  const [dx, dz] = along(g, edge, d);
  return { id, hidden, x, y, z, dx, dz, oneway: !!(g.flags[edge]! & NAV_FLAG.oneway) };
};

/** A new change at a place of the graph, or with `id` the moved one. */
export function crossingChange(g: NavGraph, o: Origin, at: Pick<Snap, 'edge' | 'along'>, kind: CrossingChange['kind'], id = newChangeId()): CrossingChange {
  const d = inside(g, at.edge, at.along);
  const half = Math.min(STRETCH, g.planLength[at.edge]!) / 2;
  return { id, kind, at: stretchOf(g, o, at.edge, d - half, d + half, true) };
}

/** Where a crossing would go on the graph, before it is saved. */
export const crossingAt = (g: NavGraph, at: Pick<Snap, 'edge' | 'along'>, id: string): PlacedCrossing => placeAt(g, at.edge, inside(g, at.edge, at.along), id, false);

/** The crossings on the graph of today; those whose road is not there are left out. */
export function layCrossings(g: NavGraph, o: Origin, changes: readonly RoadChange[]): PlacedCrossing[] {
  return changes.filter(isCrossingChange).flatMap((c) => {
    const middle = stretchLength(c.at) / 2;
    // cut by a new junction: the piece with the middle, or the nearest to it
    const off = (f: { from: number; to: number }): number => Math.max(f.from - middle, middle - f.to, 0);
    const [f] = [...placeOf(g, o, c.at)].sort((a, b) => off(a) - off(b));
    if (!f) return [];
    const part = f.to > f.from ? Math.max(0, Math.min(1, (middle - f.from) / (f.to - f.from))) : 0;
    return [placeAt(g, f.edge, f.lo + (f.forward ? part : 1 - part) * (f.hi - f.lo), c.id, c.kind === 'no-crossing')];
  });
}

/** The place on the graph under a crossing of the drawn road: that road's own line, which can lie at its edge. */
export function graphPlace(g: NavGraph, c: { x: number; z: number; ux: number; uz: number; half: number }): Snap | undefined {
  return g.projections(c.x, c.z, c.half + 1.5).find((p) => {
    if (!takesCrossing(g, p.edge)) return false;
    const [dx, dz] = along(g, p.edge, p.along);
    return Math.abs(dx * c.ux + dz * c.uz) > 0.8;
  });
}

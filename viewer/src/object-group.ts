/**
 * Several placed objects as one thing (pure; object-doc.ts `ObjectGroup`, `SavedGroup`): their middle, how they move and
 * turn together, and copies of them. In the map's coordinates: east and north, headings in degrees clockwise.
 */
import { newId } from './map-doc.ts';
import type { ObjectGroup, SavedGroup, Thing } from './object-doc.ts';
import { cleanHeading, cornersOf, plotOf, tidy } from './object-plot.ts';

type Place = readonly [east: number, north: number];

/** How a group moves: turned around `about`, then moved. */
export interface Motion {
  about: Place;
  /** Degrees clockwise. */
  turn: number;
  by: Place;
}

const ID = { object: 'o', line: 'l', area: 'a' } as const;

const placesOf = (thing: Thing): readonly Place[] =>
  // (a plot with the origin 0, 0 has z = -north)
  thing.kind === 'object' ? cornersOf(plotOf(thing, { e0: 0, n0: 0 })).map(([x, z]) => [x, -z] as const) : thing.points;

/** What the things cover together. */
export function boxOf(things: readonly Thing[]): { min: Place; max: Place; middle: Place } {
  const places = things.flatMap(placesOf);
  const side = (pick: (...v: number[]) => number, k: 0 | 1): number => places.reduce((v, p) => pick(v, p[k]), places[0]![k]);
  const [min, max]: [Place, Place] = [[side(Math.min, 0), side(Math.min, 1)], [side(Math.max, 0), side(Math.max, 1)]];
  return { min, max, middle: [tidy((min[0] + max[0]) / 2, 2), tidy((min[1] + max[1]) / 2, 2)] };
}

/** The thing after the motion. */
export function moved<T extends Thing>(thing: T, { about, turn, by }: Motion): T {
  const [sin, cos] = [Math.sin((turn * Math.PI) / 180), Math.cos((turn * Math.PI) / 180)];
  const place = ([e, n]: Place): Place => {
    const [x, y] = [e - about[0], n - about[1]];
    return [tidy(about[0] + by[0] + x * cos + y * sin, 2), tidy(about[1] + by[1] - x * sin + y * cos, 2)];
  };
  if (thing.kind === 'object') return { ...thing, at: place(thing.at), heading: cleanHeading(thing.heading + turn) };
  const points = thing.points.map(place);
  // (a row that turns with its line, or has no direction of its own, needs no other one)
  if (thing.heading === undefined || (thing.kind === 'line' && thing.along)) return { ...thing, points };
  return { ...thing, points, heading: cleanHeading(thing.heading + turn) };
}

/** Copies with ids of their own, in `group` or in none. */
export const copiesOf = (things: readonly Thing[], motion: Motion, group?: string): Thing[] =>
  things.map((thing) => {
    const { group: _, ...copy } = moved(thing, motion);
    return { ...copy, id: newId(ID[thing.kind]), ...(group ? { group } : {}) } as Thing;
  });

/** The things for reuse, with their places counted from their middle. */
export function savedGroup(things: readonly Thing[], name: string): SavedGroup {
  const [e, n] = boxOf(things).middle;
  return { id: newId('s'), kind: 'saved-group', name, of: copiesOf(things, { about: [e, n], turn: 0, by: [-e, -n] }) };
}

/** A saved group on the map with its middle at `at`: the group and its things. */
export function placedGroup({ of, name }: SavedGroup, at: Place): [ObjectGroup, ...Thing[]] {
  const group: ObjectGroup = { id: newId('g'), kind: 'group', name };
  return [group, ...copiesOf(of, { about: [0, 0], turn: 0, by: at }, group.id)];
}

/** Where the things of each unit (one thing, or those of a group) are along the straight line between the two units farthest apart, and beside it. */
function alongLine(units: readonly (readonly Thing[])[]): { along: number[]; beside: number[]; ux: number; uy: number } {
  const at = units.map((u) => boxOf(u).middle);
  /** The place farthest from `p`. */
  const farthest = (p: Place): Place => at.reduce((a, b) => (Math.hypot(b[0] - p[0], b[1] - p[1]) > Math.hypot(a[0] - p[0], a[1] - p[1]) ? b : a));
  // (the ends of the longest way, or of one nearly as long: enough for a direction, also with thousands of things)
  const from = farthest(at[0]!);
  const to = farthest(from);
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
  const [ux, uy] = [(to[0] - from[0]) / length, (to[1] - from[1]) / length];
  return { along: at.map(([e, n]) => (e - from[0]) * ux + (n - from[1]) * uy), beside: at.map(([e, n]) => (n - from[1]) * ux - (e - from[0]) * uy), ux, uy };
}

const shifted = (unit: readonly Thing[], by: Place): Thing[] => unit.map((thing) => moved(thing, { about: [0, 0], turn: 0, by }));

/** The things with the middles of all units on one straight line; the two at its ends stay, and nothing turns. */
export function inLine(units: readonly (readonly Thing[])[]): Thing[] {
  const { beside, ux, uy } = alongLine(units);
  return units.flatMap((unit, i) => shifted(unit, [uy * beside[i]!, -ux * beside[i]!]));
}

/** The things with the same distance from the middle of one unit to the next, in their order along the line; the two at the ends stay. */
export function evenly(units: readonly (readonly Thing[])[]): Thing[] {
  const { along, ux, uy } = alongLine(units);
  const order = along.map((_, i) => i).sort((a, b) => along[a]! - along[b]!);
  const [first, last] = [along[order[0]!]!, along[order.at(-1)!]!];
  return order.flatMap((unit, k) => {
    const by = first + ((last - first) * k) / (order.length - 1) - along[unit]!;
    return shifted(units[unit]!, [ux * by, uy * by]);
  });
}

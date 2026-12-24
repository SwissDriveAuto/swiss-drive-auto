/**
 * Lanes: how wide a road with a lane count from OpenStreetMap is drawn, and
 * how its lanes are painted (tools/map/README.md, "Lanes"). The order of the
 * sources of a width: measured in the cadastral survey, then the `width` of
 * OpenStreetMap, then its lanes, then the class of swissTLM3D.
 */
import type { RoadAttributes as OsmAttributes } from '../osm-additions/format.ts';
import type { MarkingStyle } from './roads.ts';
import { MOTORWAY_PAINT, type Slip } from './slip-lanes.ts';

/** Lanes painted: in the direction of the line, and against it. */
export type Lanes = readonly [forward: number, backward: number];

/** Raise it when the rules here, in lane-tapers.ts or in slip-lanes.ts change: only the packages built with `--osm` are then built again. */
export const LANES_VERSION = 3;

/** Width of a lane, m. */
export const LANE_WIDTH = 3.5;
/** No narrower lane is painted, m. */
export const NARROWEST_LANE = 2.5;
/** No more lanes are painted: the style code has three bits for each direction. */
const MOST_LANES = 7;
/** The lanes that the width of a class is made for; what is left of it are its shoulders. Streets have none. */
const CLASS_LANES: Readonly<Record<string, number>> = { Autobahn: 2, Autostrasse: 2, Ausfahrt: 1, Einfahrt: 1, Raststaette: 1, Zufahrt: 2 };
/** The classes of swissTLM3D that are ranges of the real width end here, m: lanes do not make a road wider than it was measured to be. */
const CLASS_END: Readonly<Record<string, number>> = { '3m Strasse': 4.2, '4m Strasse': 6.2, '6m Strasse': 8.2, '8m Strasse': 10.2 };
/** A tagged width is taken when it is no less than this share of the class width, and no more than so many metres above the widest that the class or the lanes give. */
const TAGGED = { least: 0.8, more: 3 } as const;

export type LaneWidthSource = 'tagged' | 'lanes';

/** The width that OpenStreetMap gives a road, or undefined where the class decides. `carriageway`: one of a motorway or an expressway. */
export function laneWidth(kind: string, classWidth: number, a: OsmAttributes, carriageway: boolean): { width: number; source: LaneWidthSource } | undefined {
  // (a motorway has its lanes everywhere: slip-lanes.ts looks for the places without room for its shoulder)
  const room = carriageway && kind === 'Autobahn' ? Infinity : Math.max(classWidth, a.room ?? Infinity);
  const shoulders = kind in CLASS_LANES ? Math.max(0, classWidth - CLASS_LANES[kind]! * LANE_WIDTH) : 0;
  const byLanes = a.lanes ? a.lanes * LANE_WIDTH + shoulders : classWidth;
  if (a.width && a.width >= TAGGED.least * classWidth && a.width <= Math.min(Math.max(classWidth, byLanes), CLASS_END[kind] ?? Infinity) + TAGGED.more) return { width: Math.min(a.width, room), source: 'tagged' };
  // only a carriageway of a motorway gets narrower than its class: that is made for two lanes, and one keeps the shoulders
  const width = carriageway && kind === 'Autobahn' ? byLanes : Math.max(classWidth, Math.min(byLanes, CLASS_END[kind] ?? Infinity));
  const fits = Math.round(Math.min(width, room) * 10) / 10;
  return Math.abs(fits - classWidth) < 0.05 ? undefined : { width: fits, source: 'lanes' };
}

/** The lanes that fit into a width, or undefined where their number or their directions are not known (an odd lane of a two-way road is left out). `usual`: the markings of its class. */
export function lanesThatFit(a: OsmAttributes, width: number, usual?: MarkingStyle): Lanes | undefined {
  if (!a.lanes) return undefined;
  const room = Math.max(1, Math.min(MOST_LANES, Math.floor((usual === 'motorway' ? (width - MOTORWAY_PAINT.edge) / MOTORWAY_PAINT.lane : width / NARROWEST_LANE) + 1e-6)));
  if (a.oneWay) {
    const n = Math.min(a.lanes, room);
    return a.oneWay > 0 ? [n, 0] : [0, n];
  }
  if (a.lanes === 1 || room === 1) return [1, 0];
  let [f, b] = a.forward ? [a.forward, a.lanes - a.forward] : [Math.floor(a.lanes / 2), Math.floor(a.lanes / 2)];
  while (f + b > room) {
    if (f > b) f--;
    else b--;
  }
  return [f, Math.max(1, b)];
}

/** From this width on a road has edge lines, and from this one a centre line, m. */
const EDGES = 7;
const CENTRE = 5;

/** The markings of a paved road with these lanes. `usual`: those of its class. */
export function laneMarkings(usual: MarkingStyle, a: OsmAttributes, lanes: Lanes | undefined, width: number): MarkingStyle {
  const edges = width >= EDGES || usual === 'edges' ? 'edges' : 'none';
  if (usual === 'motorway') return usual;
  if (!a.painted) return edges;
  if (!lanes) return a.oneWay && usual.startsWith('centre') ? edges : usual;
  const [f, b] = lanes;
  if (f + b === 1) return edges;
  if (!f || !b) return 'lanes-edges';
  if (f + b > 2) return 'centre-solid-edges';
  if (usual === 'centre-solid-edges') return usual;
  return width >= EDGES ? 'centre-dashed-edges' : width >= CENTRE ? 'centre-dashed' : 'none';
}

/**
 * The lanes as a number for the style code of the road mesh (ROAD_LANES_CODE,
 * types.ts): forward plus 8 times backward; 0 where the markings say it all.
 * A carriageway of a motorway has no lanes backward, so there the two numbers
 * say which are slip lanes: those of an exit are the second one, those of an
 * entry the first (with as many of both it is an exit). A viewer that does not
 * know this paints the sum of the two, as before.
 */
export function lanesCode(markings: MarkingStyle, lanes: Lanes | undefined, slip?: Slip): number {
  if (lanes && slip && markings === 'motorway') {
    const through = lanes[0] + lanes[1] - slip.lanes;
    return slip.at === 'exit' ? through + 8 * slip.lanes : slip.lanes + 8 * through;
  }
  if (!lanes || markings === 'none' || markings === 'edges') return 0;
  const [f, b] = lanes;
  const usual = markings === 'motorway' || markings === 'lanes-edges' ? f + b === 2 && (!f || !b) : f === 1 && b === 1;
  return usual ? 0 : f + 8 * b;
}

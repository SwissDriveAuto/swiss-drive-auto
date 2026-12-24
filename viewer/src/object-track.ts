/**
 * The running tracks of the map and of the object designer (pure): the red ground with its lanes. It lies under all other
 * places (`under`), so the pitch inside keeps its own ground. Frame: z along the straights, +x to the right.
 * The sizes and their sources are in tools/map/world/running-track.ts.
 */
import { ShapeUtils, Vector2 } from 'three';
import { pointInPolygon } from '../../tools/house/geometry.ts';
import type { PitchSurface } from '../../tools/map/world/objects-format.ts';
import { LANE, ovalRing } from '../../tools/map/world/running-track.ts';
import type { GroundArea, ObjectParts } from './object-catalog.ts';
import type { Size } from './object-doc.ts';
import { PAINT, sportsGround } from './object-sports.ts';

/** The lines are 5 cm wide; a little more, so they do not break up. */
const LINE = 0.07;
type Ring = readonly (readonly [number, number])[];

/** A track: `size` to its outer edge. */
export interface Track {
  size: Size;
  lanes: number;
  /** Two straights with two half circles, or one straight. */
  round: boolean;
  /** Its ground, when it is mapped: the outline and the holes, not closed. Else it is as wide as its lanes. */
  ground?: readonly Ring[] | undefined;
}

/** The strip between two closed rings with the same number of points. */
const between = (a: Ring, b: Ring, area: Omit<GroundArea, 'ring'>): GroundArea[] => a.slice(1).map((p, i) => ({ ...area, ring: [a[i]!, p, b[i + 1]!, b[i]!] }));

/** The pieces of each half circle. */
const PIECES = 24;
/** The closed ring `inside` m from the outer edge of a round track. */
const ringAt = ([w, l]: Size, inside: number): Ring => ovalRing(Math.max(0, l - w), Math.min(w, l) / 2 - inside, PIECES);
/** How wide a lane is: narrower where so many have no room. */
const laneOf = ({ size: [w], lanes, round }: Track): number => (round ? Math.min(LANE, (w / 2 - 1) / Math.max(1, lanes)) : Math.min(LANE, (w - LINE) / Math.max(1, lanes)));

export function trackParts(track: Track, surface: PitchSurface): ObjectParts {
  const { size, lanes, round, ground } = track;
  const [w, l] = size;
  const { colour } = sportsGround([], surface);
  const floor = { colour, under: true as const };
  const paint = { colour: PAINT, line: true as const, under: true as const };
  const lane = laneOf(track);
  const out: GroundArea[] = [];
  if (ground) {
    const [outer, ...holes] = ground.map((r) => r.map(([x, z]) => new Vector2(x, z)));
    const points = ground.flat();
    out.push(...ShapeUtils.triangulateShape(outer!, holes).map((t) => ({ ...floor, ring: t.map((i) => points[i]!) })));
  } else if (round) {
    const whole = lanes * lane;
    out.push(...between(ringAt(size, 0), ringAt(size, whole), floor));
  } else out.push({ ...floor, ring: [[-w / 2, -l / 2], [w / 2, -l / 2], [w / 2, l / 2], [-w / 2, l / 2]] });
  for (let k = 0; lanes && k <= lanes; k++) {
    if (round) {
      const at = Math.max(0, k * lane - LINE / 2);
      out.push(...between(ringAt(size, at), ringAt(size, at + LINE), paint));
      continue;
    }
    const x = (k - lanes / 2) * lane;
    out.push({ ...paint, ring: [[x - LINE / 2, -l / 2], [x + LINE / 2, -l / 2], [x + LINE / 2, l / 2], [x - LINE / 2, l / 2]] });
  }
  return { ground: out };
}

/** Whether a point of its frame is on the ground of a track. */
export function onTrack(track: Track, x: number, z: number): boolean {
  if (track.ground) {
    const [outer, ...holes] = track.ground;
    const inside = (r: Ring): boolean => pointInPolygon([x, z], r.map(([a, b]): [number, number] => [a, b]));
    return inside(outer!) && !holes.some(inside);
  }
  if (!track.round) return true;
  const [w, l] = track.size;
  const d = w / 2 - Math.hypot(x, Math.max(0, Math.abs(z) - (l - w) / 2));
  return d >= 0 && d <= track.lanes * laneOf(track);
}

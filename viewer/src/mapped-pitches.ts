/**
 * What is drawn of the sports pitches that the map has (the kind `pitch` of the layer `objects`, tools/map/README.md
 * "Sports pitches"): a football pitch is the one of the object designer (object-sports.ts) in the size, the direction
 * and the surface of the data. A place without a sport, or without room for lines, is only its surface. Other sports are
 * not drawn yet.
 */
import { ShapeUtils, Vector2 } from 'three';
import { FOOTBALL, FOOTBALL_FIELD, PITCH_SURFACES, type MapObject, type PitchSurface } from '../../tools/map/world/objects-format.ts';
import type { GroundArea, ObjectParts } from './object-catalog.ts';
import type { Plot } from './object-plot.ts';
import { footballPitch, sportsGround } from './object-sports.ts';

/** Something of the map to draw like a placed object. */
export interface MappedPlace {
  name: string;
  plot: Plot;
  /** No grass grows on it, nor this far beside it, m; undefined: the grass stays. */
  bare?: number;
  parts(): ObjectParts;
}

/** An outline in triangles. */
function areaOf(outline: readonly (readonly [number, number])[], surface: PitchSurface): GroundArea[] {
  return ShapeUtils.triangulateShape(outline.map(([x, z]) => new Vector2(x, z)), []).map((t) => sportsGround(t.map((i) => outline[i]!), surface));
}

/** What to draw of a mapped pitch; undefined for nothing. */
export function placeOfPitch(o: MapObject): MappedPlace | undefined {
  const football = !!o.sports?.includes(FOOTBALL);
  if (o.sports?.length && !football) return undefined;
  // (a surface that a later build has is one that nobody knows here)
  const surface = PITCH_SURFACES.find((s) => s === o.surface);
  if (o.outline) {
    const outline = o.outline;
    if (!surface || outline.length < 3) return undefined;
    const reach = (i: 0 | 1): number => 2 * Math.max(...outline.map((p) => Math.abs(p[i])));
    // (its rectangle is larger than it is: on grass the blades around it stay)
    return { name: 'pitch-area', plot: { x: o.x, z: o.z, heading: 0, size: [reach(0), reach(1)] }, ...(surface === 'grass' ? {} : { bare: 0 }), parts: () => ({ ground: areaOf(outline, surface) }) };
  }
  if (!o.width || !o.length) return undefined;
  const [w, l] = [o.width, o.length];
  const plot: Plot = { x: o.x, z: o.z, heading: ((o.heading ?? 0) * 180) / Math.PI, size: [w, l] };
  if (football) return { name: 'pitch', plot, ...(surface ? { bare: FOOTBALL_FIELD.border } : {}), parts: () => footballPitch([w, l], true, surface) };
  if (!surface) return undefined;
  return { name: 'pitch-area', plot, bare: 0, parts: () => ({ ground: [sportsGround([[-w / 2, -l / 2], [w / 2, -l / 2], [w / 2, l / 2], [-w / 2, l / 2]], surface)] }) };
}

/**
 * What is drawn of the sports pitches that the map has (the kinds `pitch` and `pitch-fence` of the layer `objects`,
 * tools/map/README.md "Sports pitches"): a football pitch is the one of the object designer (object-sports.ts) in the
 * size, the direction and the surface of the data, and courts have the lines and the equipment of all their sports
 * (object-courts.ts). A place without a sport or with one that nobody draws, or without room for lines, is only its surface.
 */
import { ShapeUtils, Vector2, type Material, type Vector3 } from 'three';
import { groundOf } from '../../tools/map/world/courts.ts';
import { FOOTBALL_FIELD, PITCH_FENCE_KIND, PITCH_KIND, PITCH_SURFACES, type MapObject, type PitchSurface } from '../../tools/map/world/objects-format.ts';
import { fenceParts } from './fence-panels.ts';
import type { GroundArea } from './object-catalog.ts';
import { courtParts } from './object-courts.ts';
import type { Plot } from './object-plot.ts';
import { ObjectScene, type ObjectGround, type Place } from './object-scene.ts';
import { footballPitch, sportsGround } from './object-sports.ts';

/** The size of a plot with the points `[x, z, x, z, …]` around its middle. */
const reachOf = (points: readonly number[]): [number, number] => {
  const reach = (i: 0 | 1): number => 2 * points.reduce((most, v, k) => (k % 2 === i ? Math.max(most, Math.abs(v)) : most), 0.5);
  return [reach(0), reach(1)];
};

/** An outline in triangles. */
function areaOf(outline: readonly (readonly [number, number])[], surface: PitchSurface): GroundArea[] {
  return ShapeUtils.triangulateShape(outline.map(([x, z]) => new Vector2(x, z)), []).map((t) => sportsGround(t.map((i) => outline[i]!), surface));
}

/** How far away the fence of a court is drawn, m. */
const FENCE_REACH = 250;
/** What is larger and for another sport is a piece of land (a shooting range), not a floor, m. */
const LARGEST = FOOTBALL_FIELD.length[1];

export const isPitch = ({ kind }: MapObject): boolean => kind === PITCH_KIND || kind === PITCH_FENCE_KIND;

/** What to draw of a mapped pitch or the fence of one; undefined for nothing. */
export function placeOfPitch(o: MapObject): Place | undefined {
  if (o.kind === PITCH_FENCE_KIND) {
    const { height, paths } = o;
    return height && paths?.length ? { name: 'pitch-fence', plot: { x: o.x, z: o.z, heading: 0, size: reachOf(paths.flat()) }, reach: { standing: FENCE_REACH }, parts: () => ({ standing: fenceParts(height, paths) }) } : undefined;
  }
  // (a surface that a later build has is one that nobody knows here)
  const surface = PITCH_SURFACES.find((s) => s === o.surface);
  if (o.outline) {
    const outline = o.outline;
    if (!surface || outline.length < 3) return undefined;
    const size = reachOf(outline.flat());
    if (o.sports && Math.max(...size) > LARGEST) return undefined;
    // (its rectangle is larger than it is: on grass the blades around it stay)
    return { name: 'pitch-area', plot: { x: o.x, z: o.z, heading: 0, size }, ...(surface === 'grass' ? {} : { bare: 0 }), parts: () => ({ ground: areaOf(outline, surface) }) };
  }
  if (!o.width || !o.length) return undefined;
  const [w, l] = [o.width, o.length];
  const plot: Plot = { x: o.x, z: o.z, heading: ((o.heading ?? 0) * 180) / Math.PI, size: [w, l] };
  const ground = groundOf(o.sports ?? [], surface, w);
  if (ground.sort === 'pitch') return { name: 'pitch', plot, ...(surface ? { bare: FOOTBALL_FIELD.border } : {}), parts: () => footballPitch([w, l], true, surface) };
  const { border = 0, hoops } = o;
  if (ground.sort === 'court') return { name: 'court', plot, ...(surface ? { bare: border } : {}), parts: () => courtParts([w, l], ground.courts, { surface, border, hoops }) };
  if (!surface || (o.sports && l > LARGEST)) return undefined;
  return { name: 'pitch-area', plot, bare: 0, parts: () => ({ ground: [sportsGround([[-w / 2, -l / 2], [w / 2, -l / 2], [w / 2, l / 2], [-w / 2, l / 2]], surface)] }) };
}

/** The world, with the pitches of the tiles that are loaded and the count of their changes. */
export interface PitchWorld extends ObjectGround {
  readonly pitches: readonly MapObject[];
  readonly pitchesVersion: number;
}

/**
 * Draws the pitches of the map in a scene of their own, so they stay when a race hides the placed objects: they are the
 * same for everybody. One is not drawn where a placed object lies on it.
 */
export class MappedPitches {
  readonly scene: ObjectScene;
  /** What each one is drawn as: the same place keeps its meshes. */
  private readonly places = new WeakMap<MapObject, Place | null>();
  private drawn = '';

  constructor(fade: (m: Material) => void) {
    this.scene = new ObjectScene(fade);
    this.scene.root.name = 'mapped-pitches';
  }

  update(eye: Vector3, world: PitchWorld, placed?: ObjectScene): void {
    const now = `${world.pitchesVersion} ${placed?.version}`;
    if (now !== this.drawn) {
      this.drawn = now;
      const places = world.pitches.flatMap((o) => {
        let place = this.places.get(o);
        if (place === undefined) this.places.set(o, (place = placeOfPitch(o) ?? null));
        return place && !placed?.covers(place.plot) ? [place] : [];
      });
      if (places.length || this.scene.count.objects) this.scene.setPlaces(places);
    }
    this.scene.update(eye, world);
  }
}

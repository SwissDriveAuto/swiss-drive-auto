/**
 * What is drawn of the sports places that the map has (the kinds `pitch`, `pitch-fence` and `running-track` of the layer `objects`,
 * tools/map/README.md "Sports pitches"): a football pitch is the one of the object designer (object-sports.ts) in the
 * size, the direction and the surface of the data, and courts have the lines and the equipment of all their sports
 * (object-courts.ts). A place without a sport or with one that nobody draws, or without room for lines, is only its
 * surface, and a skatepark has a few ramps on it (object-skatepark.ts). A running track (object-track.ts) lies under the others.
 * The parks and playgrounds (mapped-parks.ts) are in the same scene.
 */
import { ShapeUtils, Vector2, type Material } from 'three';
import { groundOf, isSkatepark } from '../../tools/map/world/courts.ts';
import { FOOTBALL_FIELD, isPark, PITCH_FENCE_KIND, PITCH_KIND, PITCH_SURFACES, TRACK_KIND, type MapObject, type PitchSurface } from '../../tools/map/world/objects-format.ts';
import type { Eye } from './eyes.ts';
import { fenceParts } from './fence-panels.ts';
import type { Quality } from './graphics.ts';
import { PARK_DETAIL, placeOfPark } from './mapped-parks.ts';
import type { GroundArea, ObjectParts } from './object-catalog.ts';
import { courtParts } from './object-courts.ts';
import type { Plot } from './object-plot.ts';
import { ObjectScene, type ObjectGround, type Place } from './object-scene.ts';
import { skateRamps } from './object-skatepark.ts';
import { footballPitch, sportsGround } from './object-sports.ts';
import { onTrack, trackParts, type Track } from './object-track.ts';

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

/** What this scene draws: the sports places, the parks and the playgrounds. */
export const isPitch = ({ kind }: MapObject): boolean => kind === PITCH_KIND || kind === PITCH_FENCE_KIND || kind === TRACK_KIND || isPark(kind);

/** The floors for skateboards that have ramps on them. */
const PAVED: ReadonlySet<PitchSurface> = new Set(['asphalt', 'concrete', 'tartan'] as const);
const rampsOn = ({ osm = '', sports = [] }: MapObject, surface: PitchSurface, outline: readonly (readonly [number, number])[]): Pick<ObjectParts, 'standing'> => (isSkatepark(sports) && PAVED.has(surface) ? { standing: skateRamps(outline, Number(osm.slice(1))) } : {});

/** A mapped running track. */
function placeOfTrack(o: MapObject, surface: PitchSurface): Place | undefined {
  const ground = o.paths?.map((p) => Array.from({ length: p.length / 2 }, (_, i) => [p[2 * i]!, p[2 * i + 1]!] as const)).filter((r) => r.length > 2);
  const size = o.width && o.length ? ([o.width, o.length] as const) : ([0, 0] as const);
  const around = ground?.length ? reachOf(ground[0]!.flat()) : size;
  if (!around[0]) return undefined;
  const track: Track = { size, lanes: o.lanes ?? 0, round: !!o.round, ground: ground?.length ? ground : undefined };
  return { name: 'running-track', plot: { x: o.x, z: o.z, heading: ((o.heading ?? 0) * 180) / Math.PI, size: around }, bare: 0, on: (x, z) => onTrack(track, x, z), parts: () => trackParts(track, surface) };
}

/** What to draw of a mapped pitch, the fence of one, or a running track; undefined for nothing. */
export function placeOfPitch(o: MapObject): Place | undefined {
  if (o.kind === PITCH_FENCE_KIND) {
    const { height, paths } = o;
    return height && paths?.length ? { name: 'pitch-fence', plot: { x: o.x, z: o.z, heading: 0, size: reachOf(paths.flat()) }, reach: { standing: FENCE_REACH }, parts: () => ({ standing: fenceParts(height, paths) }) } : undefined;
  }
  // (a surface that a later build has is one that nobody knows here)
  const surface = PITCH_SURFACES.find((s) => s === o.surface);
  if (o.kind === TRACK_KIND) return surface && placeOfTrack(o, surface);
  if (o.outline) {
    const outline = o.outline;
    if (!surface || outline.length < 3) return undefined;
    const size = reachOf(outline.flat());
    if (o.sports && Math.max(...size) > LARGEST) return undefined;
    // (its rectangle is larger than it is: on grass the blades around it stay)
    return { name: 'pitch-area', plot: { x: o.x, z: o.z, heading: 0, size }, ...(surface === 'grass' ? {} : { bare: 0 }), parts: () => ({ ground: areaOf(outline, surface), ...rampsOn(o, surface, outline) }) };
  }
  if (!o.width || !o.length) return undefined;
  const [w, l] = [o.width, o.length];
  const plot: Plot = { x: o.x, z: o.z, heading: ((o.heading ?? 0) * 180) / Math.PI, size: [w, l] };
  const ground = groundOf(o.sports ?? [], surface, w);
  if (ground.sort === 'pitch') return { name: 'pitch', plot, ...(surface ? { bare: FOOTBALL_FIELD.border } : {}), parts: () => footballPitch([w, l], true, surface) };
  const { border = 0, hoops } = o;
  if (ground.sort === 'court') return { name: 'court', plot, ...(surface ? { bare: border } : {}), parts: () => courtParts([w, l], ground.courts, { surface, border, hoops }) };
  if (!surface || (o.sports && l > LARGEST)) return undefined;
  const ring = [[-w / 2, -l / 2], [w / 2, -l / 2], [w / 2, l / 2], [-w / 2, l / 2]] as const;
  return { name: 'pitch-area', plot, bare: 0, parts: () => ({ ground: [sportsGround(ring, surface)], ...rampsOn(o, surface, ring) }) };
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

  /** `quality`: how far the small things of the parks are drawn. */
  update(eyes: readonly Eye[], world: PitchWorld, placed?: ObjectScene, quality: Quality = 'medium'): void {
    this.scene.detail = PARK_DETAIL[quality];
    const now = `${world.pitchesVersion} ${placed?.version}`;
    if (now !== this.drawn) {
      this.drawn = now;
      const places = world.pitches.flatMap((o) => {
        let place = this.places.get(o);
        if (place === undefined) this.places.set(o, (place = (isPark(o.kind) ? placeOfPark(o) : placeOfPitch(o)) ?? null));
        return place && !placed?.covers(place) ? [place] : [];
      });
      if (places.length || this.scene.count.objects) this.scene.setPlaces(places);
    }
    this.scene.update(eyes, world);
  }
}

/**
 * What is drawn of the airports of the map (airport-ground.ts, tools/map/README.md "Airports"): the paint of the runways
 * and taxiways (airport-markings.ts), the mown ground of a grass runway, and the parked aircraft. Only a picture: nothing
 * here collides. The asphalt itself is the ground look of the map.
 */
import { type BufferGeometry, type Material, type Mesh, type MeshStandardMaterial, type Vector3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { AIRCRAFT, type AircraftSize, type MapObject } from '../../tools/map/world/objects-format.ts';
import type { AirportGround } from './airport-ground.ts';
import { holdingLines, runwayMarks, taxiLines } from './airport-markings.ts';
import type { GroundArea, Rgb } from './object-catalog.ts';
import { toWorld } from './object-plot.ts';
import { ObjectScene, type ObjectGround, type Place } from './object-scene.ts';
import { coloured } from './street-furniture.ts';

/** The marks of a runway are laid in pieces of about this length, m: only those near the camera are made. */
const PIECE = 250;
/** How far away they are drawn, m: they are wide, and a runway without them is not one. */
const RUNWAY_REACH = 1400;
/** The same for the aircraft, by size. */
const AIRCRAFT_REACH: Readonly<Record<AircraftSize, number>> = { small: 600, medium: 1400, large: 1400 };
const MOWN: Rgb = [0.115, 0.17, 0.045];
const AIRCRAFT_FILE = './models/aircraft.glb';

export type AircraftModels = Partial<Record<AircraftSize, BufferGeometry>>;

const degrees = (rad = 0): number => (rad * 180) / Math.PI;

/** A runway in pieces along its length, each with the marks whose middle is on it. */
export function runwayPlaces(o: MapObject): Place[] {
  const [length, width] = [o.length ?? 0, o.width ?? 0];
  if (!length || !width) return [];
  const heading = degrees(o.heading);
  const n = Math.max(1, Math.round(length / PIECE));
  const areas = Array.from({ length: n }, (): GroundArea[] => []);
  if (o.surface === 'grass')
    for (let i = 0; i < n; i++) {
      const [a, b] = [(i * length) / n - length / 2, ((i + 1) * length) / n - length / 2];
      areas[i]!.push({ ring: [[-width / 2, a], [width / 2, a], [width / 2, b], [-width / 2, b]], colour: MOWN });
    }
  for (const { shape, colour } of runwayMarks(o)) {
    const z = shape.reduce((s, p) => s + p[1], 0) / shape.length;
    // (the marks of a stopway are beyond the ends)
    areas[Math.min(n - 1, Math.max(0, Math.floor(((z + length / 2) / length) * n)))]!.push({ ring: shape, colour, line: true });
  }
  return areas.flatMap((ground): Place[] => {
    if (!ground.length) return [];
    const zs = ground.flatMap((a) => a.ring.map((p) => p[1]));
    const [from, to] = [Math.min(...zs), Math.max(...zs)];
    const middle = (from + to) / 2;
    const [x, z] = toWorld({ x: o.x, z: o.z, heading }, 0, middle);
    const own = ground.map((a): GroundArea => ({ ...a, ring: a.ring.map(([px, pz]) => [px, pz - middle] as const) }));
    return [{ name: 'runway', plot: { x, z, heading, size: [width, to - from] }, ...(o.surface === 'grass' ? { bare: 0 } : {}), reach: { lines: RUNWAY_REACH }, parts: () => ({ ground: own }) }];
  });
}

/** What to draw of anything else that an airport has. */
export function placeOfAirport(o: MapObject, models: AircraftModels = {}): Place | undefined {
  const at = { x: o.x, z: o.z };
  if (o.kind === 'taxi-lines' && o.paths?.length) {
    const paths = o.paths;
    const reach = (i: 0 | 1): number => 2 * paths.reduce((m, p) => p.reduce((k, v, j) => (j % 2 === i ? Math.max(k, Math.abs(v)) : k), m), 0) + 1;
    return { name: 'taxi-lines', plot: { ...at, heading: 0, size: [reach(0), reach(1)] }, parts: () => ({ ground: taxiLines(paths) }) };
  }
  if (o.kind === 'holding-line' && o.width) {
    const width = o.width;
    return { name: 'holding-line', plot: { ...at, heading: degrees(o.heading), size: [width, 3] }, parts: () => ({ ground: holdingLines(width, o.holding) }) };
  }
  const geometry = o.kind === 'aircraft' && o.size ? models[o.size] : undefined;
  if (!geometry) return undefined;
  const { span, length } = AIRCRAFT[o.size!];
  return { name: 'aircraft', plot: { ...at, heading: degrees(o.heading), size: [span, length] }, reach: { standing: AIRCRAFT_REACH[o.size!] }, parts: () => ({ standing: [{ geometry, material: 'solid', feet: [{ x: 0, z: 0, turn: 0 }] }] }) };
}

/** The models of the file (tools/object/aircraft/), each as one shape with the colours in its corners. */
export async function loadAircraft(url = AIRCRAFT_FILE): Promise<AircraftModels> {
  const { scene } = await new GLTFLoader().loadAsync(url);
  const out: AircraftModels = {};
  for (const size of Object.keys(AIRCRAFT) as AircraftSize[]) {
    const parts: BufferGeometry[] = [];
    scene.getObjectByName(size)?.traverse((child) => {
      const mesh = child as Mesh<BufferGeometry, MeshStandardMaterial>;
      if (mesh.isMesh) parts.push(coloured(mesh.geometry, mesh.material.color.toArray() as [number, number, number]));
    });
    if (parts.length) out[size] = mergeGeometries(parts)!;
  }
  return out;
}

export interface AirportWorld extends ObjectGround {
  readonly airports: AirportGround;
}

/** Draws the airports in a scene of their own, like the sports pitches: also in a race, the same for everybody. */
export class MappedAirports {
  readonly scene: ObjectScene;
  /** The same thing keeps its places, and so its meshes. */
  private readonly places = new WeakMap<MapObject, readonly Place[]>();
  /** A runway is in the file of each tile that it reaches into: here once, by its id. */
  private readonly runways = new Map<string, { x: number; z: number; places: readonly Place[] }>();
  private readonly load: () => Promise<AircraftModels>;
  private models: AircraftModels | undefined;
  private asked = false;
  private drawn = '';

  constructor(fade: (m: Material) => void, load: () => Promise<AircraftModels> = loadAircraft) {
    this.load = load;
    this.scene = new ObjectScene(fade);
    this.scene.root.name = 'mapped-airports';
  }

  update(eye: Vector3, world: AirportWorld): void {
    const { objects, version } = world.airports;
    const now = `${version} ${!!this.models}`;
    if (now !== this.drawn) {
      this.drawn = now;
      if (!this.asked && objects.some((o) => o.kind === 'aircraft')) this.fetch();
      const places = this.placesOf(objects);
      if (places.length || this.scene.count.objects) this.scene.setPlaces(places);
    }
    this.scene.update(eye, world);
  }

  private fetch(): void {
    this.asked = true;
    // (without the file the stands are empty: a host need not have it)
    this.load().then((models) => (this.models = models), (e: unknown) => console.info(`[airports] no parked aircraft: ${e instanceof Error ? e.message : String(e)}`));
  }

  private placesOf(objects: readonly MapObject[]): Place[] {
    const seen = new Set<string>();
    const out = objects.flatMap((o): readonly Place[] => {
      if (o.kind === 'runway') {
        const id = o.osm ?? `${o.x} ${o.z}`;
        if (seen.has(id)) return [];
        seen.add(id);
        const had = this.runways.get(id);
        if (had && Math.hypot(had.x - o.x, had.z - o.z) < 0.5) return had.places;
        const places = runwayPlaces(o);
        this.runways.set(id, { x: o.x, z: o.z, places });
        return places;
      }
      if (o.kind === 'aircraft' && !this.models) return [];
      let places = this.places.get(o);
      if (!places) {
        const place = placeOfAirport(o, this.models);
        this.places.set(o, (places = place ? [place] : []));
      }
      return places;
    });
    for (const id of this.runways.keys()) if (!seen.has(id)) this.runways.delete(id);
    return out;
  }

  dispose(): void {
    this.scene.dispose();
    for (const g of Object.values(this.models ?? {})) g.dispose();
  }
}

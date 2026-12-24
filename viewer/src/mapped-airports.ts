/**
 * What is drawn of the airports of the map (airport-ground.ts, tools/map/README.md "Airports"): the paint of the runways
 * and taxiways (airport-markings.ts), the mown ground of a grass runway, the parked aircraft with their boarding bridges, the lamps and by night their
 * lights (airport-lights.ts), the windsocks and the fence. Only a picture: nothing here collides (the fence does in
 * airport-fences.ts). The asphalt itself is the ground look of the map.
 */
import { BoxGeometry, CylinderGeometry, type BufferGeometry, type Material, type Mesh, type MeshStandardMaterial, type Vector3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { AIRCRAFT, DOOR, type AircraftSize, type LightColour, type MapObject } from '../../tools/map/world/objects-format.ts';
import type { AirportGround } from './airport-ground.ts';
import { AirportLights } from './airport-lights.ts';
import { holdingLines, runwayMarks, taxiLines } from './airport-markings.ts';
import type { Quality } from './graphics.ts';
import type { Foot, GroundArea, Rgb } from './object-catalog.ts';
import { toWorld } from './object-plot.ts';
import { ObjectScene, type ObjectGround, type Place } from './object-scene.ts';
import { netPiece } from './object-sports.ts';
import { coloured } from './street-furniture.ts';

/** The marks of a runway are laid in pieces of about this length, m: only those near the camera are made. */
const PIECE = 250;
/** How far away they are drawn, m: they are wide, and a runway without them is not one. */
const RUNWAY_REACH = 1400;
/** The same for the aircraft, by size. */
const AIRCRAFT_REACH: Readonly<Record<AircraftSize, number>> = { small: 600, medium: 1400, large: 1400 };
/** The same for the boarding bridges. */
const BRIDGE_REACH = 900;
/** The same for the lamps, which are 40 cm high, and the fence. */
const LAMP_REACH = 80;
const FENCE_REACH = 250;
/** The fence stands in panels of this length, m; it starts anew where it turns by more than this, degrees. */
const PANEL = 3;
const CORNER = 15;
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

const STEEL: Rgb = [0.2, 0.21, 0.21];
const LAMP_GLASS: Readonly<Record<LightColour, Rgb>> = { white: [0.75, 0.75, 0.7], green: [0.02, 0.3, 0.1], red: [0.45, 0.02, 0.02], blue: [0.02, 0.06, 0.5], yellow: [0.6, 0.35, 0.02] };

/** Each shape is made once. */
const shapes = new Map<string, BufferGeometry>();
function shape(key: string, make: () => BufferGeometry[]): BufferGeometry {
  let g = shapes.get(key);
  if (!g) shapes.set(key, (g = mergeGeometries(make())!));
  return g;
}
const tube = (top: number, foot: number, height: number, from: number, sides: number, rgb: Rgb): BufferGeometry => coloured(new CylinderGeometry(top, foot, height, sides).translate(0, from + height / 2, 0), rgb);

/** A lamp beside a runway: a yellow foot with its glass on it. */
const lamp = (colour: LightColour): BufferGeometry => shape(`lamp ${colour}`, () => [tube(0.05, 0.07, 0.45, -0.15, 5, [0.5, 0.3, 0.02]), tube(0.05, 0.08, 0.13, 0.3, 6, LAMP_GLASS[colour])]);

/** A windsock on its mast: red and white, 3.6 m long, in a light wind. */
const windsock = (): BufferGeometry =>
  shape('windsock', () => {
    const [long, wide, narrow, high] = [3.6, 0.45, 0.2, 6];
    const at = (t: number): number => wide + (narrow - wide) * t;
    // (it hangs a little; its open end is dark)
    const sock = Array.from({ length: 5 }, (_, i) => coloured(new CylinderGeometry(at((i + 1) / 5), at(i / 5), long / 5, 10).translate(0, ((i + 0.5) * long) / 5, 0), i % 2 ? [0.8, 0.8, 0.78] : [0.75, 0.1, 0.02]));
    sock.push(coloured(new CylinderGeometry(wide * 0.92, wide * 0.92, 0.02, 10).translate(0, -0.005, 0), [0.03, 0.01, 0.01]));
    return [tube(0.05, 0.08, high + 0.8, -0.5, 8, [0.7, 0.7, 0.7]), ...sock.map((g) => g.rotateZ(-(Math.PI / 2 + 0.25)).translate(0.12, high, 0))];
  });

/** A panel of the fence along x: a post in its middle, two wires on top and the mesh. */
const panel = (height: number): { posts: BufferGeometry; net: BufferGeometry } => ({
  posts: shape(`posts ${height}`, () => [
    tube(0.035, 0.035, height + 0.5, -0.5, 5, STEEL),
    ...[height - 0.02, height - 0.3].map((y) => coloured(new CylinderGeometry(0.012, 0.012, PANEL, 3).rotateZ(Math.PI / 2).translate(0, y, 0), STEEL)),
  ]),
  net: shape(`net ${height}`, () => [netPiece([[-PANEL / 2, height - 0.3, 0], [-PANEL / 2, -0.3, 0], [PANEL / 2, -0.3, 0], [PANEL / 2, height - 0.3, 0]], [[0, height], [0, 0], [PANEL, 0], [PANEL, height]])]),
});

/** The floor of a boarding bridge at the terminal, m above the ground. */
const GATE_FLOOR = 4.2;
const [CLADDING, FRAME, PANES, RUBBER]: [Rgb, Rgb, Rgb, Rgb] = [[0.52, 0.53, 0.53], [0.16, 0.17, 0.18], [0.03, 0.045, 0.05], [0.02, 0.02, 0.02]];

/**
 * A boarding bridge along −z with its middle at 0: the cab at the door (+z), two tunnels, of which the one of the
 * aircraft slides into the wider one, the round room at the terminal on its column, and the legs with wheels.
 */
const boardingBridge = (length: number, sill: number): BufferGeometry =>
  shape(`bridge ${length} ${sill}`, () => {
    const floor = (z: number): number => GATE_FLOOR + (sill - GATE_FLOOR) * (z / length + 0.5);
    /** A box from `a` to `b` along z, whose foot is `up` m above the floor. */
    const run = (wide: number, high: number, a: number, b: number, up: number, rgb: Rgb): BufferGeometry => {
      const g = new BoxGeometry(wide, high, b - a).translate(0, high / 2 + up, (a + b) / 2);
      const p = g.getAttribute('position');
      for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) + floor(p.getZ(i)));
      return coloured(g, rgb);
    };
    const [from, to] = [-length / 2, length / 2];
    const joint = from + length * 0.52;
    const legs = from + length * 0.68;
    const under = floor(legs) - 0.25;
    return [
      run(3, 2.9, from + 1, joint, -0.15, CLADDING),
      run(3.06, 0.8, from + 2.2, joint - 0.8, 1.05, PANES),
      run(3.1, 0.18, from + 1, joint, -0.25, FRAME),
      run(2.6, 2.55, joint, to - 2.4, 0, CLADDING),
      run(2.66, 0.8, joint + 0.6, to - 3, 1.05, PANES),
      run(3.5, 2.95, to - 2.8, to - 0.35, -0.1, CLADDING),
      run(3.56, 0.9, to - 2.3, to - 1, 1, PANES),
      run(3.1, 2.7, to - 0.35, to + 0.25, 0, RUBBER),
      tube(1.95, 1.95, 3.2, floor(from) - 0.25, 14, CLADDING).translate(0, 0, from),
      tube(0.45, 0.5, floor(from) + 0.3, -0.5, 10, FRAME).translate(0, 0, from),
      ...[-1.15, 1.15].map((x) => coloured(new BoxGeometry(0.28, under - 0.5, 0.35).translate(x, 0.5 + (under - 0.5) / 2, legs), FRAME)),
      coloured(new BoxGeometry(2.9, 0.35, 0.5).translate(0, 0.65, legs), FRAME),
      ...[-0.9, 0.9].map((x) => coloured(new CylinderGeometry(0.5, 0.5, 0.35, 12).rotateZ(Math.PI / 2).translate(x, 0.5, legs), RUBBER)),
    ];
  });

/** Where the panels of a fence stand, relative to its place: along `[x, z, x, z, …]`. */
export function panelsOf(path: readonly number[]): Foot[] {
  const points = Array.from({ length: path.length / 2 }, (_, i) => [path[2 * i]!, path[2 * i + 1]!] as const);
  const legs = points.slice(1).flatMap((b, i) => {
    const a = points[i]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return length > 0.01 ? [{ a, b, length }] : [];
  });
  const runs: (typeof legs)[] = [];
  for (const leg of legs) {
    const last = runs.at(-1)?.at(-1);
    const straight = last && ((leg.b[0] - leg.a[0]) * (last.b[0] - last.a[0]) + (leg.b[1] - leg.a[1]) * (last.b[1] - last.a[1])) / (leg.length * last.length) > Math.cos((CORNER * Math.PI) / 180);
    if (straight) runs.at(-1)!.push(leg);
    else runs.push([leg]);
  }
  return runs.flatMap((run) => {
    const length = run.reduce((s, l) => s + l.length, 0);
    const at = (s: number): readonly [number, number] => {
      let i = 0;
      for (; i + 1 < run.length && s > run[i]!.length; i++) s -= run[i]!.length;
      const { a, b, length: long } = run[i]!;
      const t = Math.min(1, s / long);
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    };
    // (they overlap a little, so that no gap is left)
    const n = Math.ceil(length / PANEL - 0.05);
    return Array.from({ length: Math.max(1, n) }, (_, k): Foot => {
      const [p, q] = [at((k * length) / Math.max(1, n)), at(((k + 1) * length) / Math.max(1, n))];
      return { x: (p[0] + q[0]) / 2, z: (p[1] + q[1]) / 2, turn: (Math.atan2(q[1] - p[1], q[0] - p[0]) * 180) / Math.PI };
    });
  });
}

/** What to draw of anything else that an airport has. */
export function placeOfAirport(o: MapObject, models: AircraftModels = {}): Place | undefined {
  const at = { x: o.x, z: o.z };
  const paths = o.paths ?? [];
  if (paths.length) {
    const reach = (i: 0 | 1): number => 2 * paths.reduce((m, p) => p.reduce((k, v, j) => (j % 2 === i ? Math.max(k, Math.abs(v)) : k), m), 0) + 1;
    const plot = { ...at, heading: 0, size: [reach(0), reach(1)] as const };
    if (o.kind === 'taxi-lines') return { name: 'taxi-lines', plot, parts: () => ({ ground: taxiLines(paths) }) };
    if (o.kind === 'airport-lights') {
      const { colour, raised } = o;
      if (!raised || !colour || !(colour in LAMP_GLASS)) return undefined;
      return { name: 'airport-lamp', plot, reach: { standing: LAMP_REACH }, parts: () => ({ standing: [{ geometry: lamp(colour), material: 'solid', feet: paths.flatMap((p) => p.flatMap((x, i): Foot[] => (i % 2 ? [] : [{ x, z: p[i + 1]!, turn: 0 }]))) }] }) };
    }
    if (o.kind === 'airport-fence' && o.height) {
      const { height } = o;
      return {
        name: 'airport-fence', plot, reach: { standing: FENCE_REACH },
        parts: () => {
          const [{ posts, net }, feet] = [panel(height), paths.flatMap(panelsOf)];
          return { standing: [{ geometry: posts, material: 'solid', feet }, { geometry: net, material: 'net', feet }] };
        },
      };
    }
  }
  // (the same wind everywhere)
  if (o.kind === 'windsock') return { name: 'windsock', plot: { ...at, heading: 0, size: [8, 8] }, parts: () => ({ standing: [{ geometry: windsock(), material: 'solid', feet: [{ x: 0, z: 0, turn: 0 }] }] }) };
  if (o.kind === 'holding-line' && o.width) {
    const width = o.width;
    return { name: 'holding-line', plot: { ...at, heading: degrees(o.heading), size: [width, 3] }, parts: () => ({ ground: holdingLines(width, o.holding) }) };
  }
  if (o.kind === 'boarding-bridge' && o.length && (o.size === 'medium' || o.size === 'large')) {
    const { length, size } = o;
    const [x, z] = toWorld({ ...at, heading: degrees(o.heading) }, 0, -length / 2);
    // (whole metres: bridges of one length are one shape)
    return { name: 'boarding-bridge', plot: { x, z, heading: degrees(o.heading), size: [4, length] }, reach: { standing: BRIDGE_REACH }, parts: () => ({ standing: [{ geometry: boardingBridge(Math.round(length), DOOR[size].sill), material: 'solid', feet: [{ x: 0, z: 0, turn: 0 }] }] }) };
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
  readonly lights = new AirportLights();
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
    this.scene.root.add(this.lights.mesh);
  }

  /** `night`: the lights shine, as far as the graphics allow. */
  update(eye: Vector3, world: AirportWorld, night?: Quality): void {
    const { objects, version } = world.airports;
    const now = `${version} ${!!this.models}`;
    if (now !== this.drawn) {
      this.drawn = now;
      if (!this.asked && objects.some((o) => o.kind === 'aircraft')) this.fetch();
      this.lights.setObjects(objects);
      const places = this.placesOf(objects);
      if (places.length || this.scene.count.objects) this.scene.setPlaces(places);
    }
    this.scene.update(eye, world);
    if (night && this.scene.shown) this.lights.update(eye, night, world);
    else this.lights.off();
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
    this.lights.dispose();
    this.scene.dispose();
    for (const g of Object.values(this.models ?? {})) g.dispose();
  }
}

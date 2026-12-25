/**
 * The mapped traffic lights, benches, fountains and bus stops (street-objects.ts):
 * where they stand (`furnitureNear`, pure), what of them stops a vehicle
 * (`postsOf`) and their shapes. street-life.ts draws them with the lamps and
 * the parked cars, by the same rules. None of these kinds is ever guessed.
 *
 * - **Place:** where it is mapped, on the ground; a traffic light or a bus stop
 *   beside a bridge's deck on its edge. Nothing stands on a junction, or where
 *   nothing may (the house, a tunnel mouth).
 * - **Traffic lights** change slowly, all by one clock. No vehicle has to obey
 *   them. The lights of a junction (those linked by steps of `JUNCTION` m) agree:
 *   opposite arms show the same, the crossing road red meanwhile.
 * - **Bus stops:** a post with a sign, and where the map says so a shelter and a
 *   bench beside it, where there is room between road and wall. A bench mapped
 *   in the shelter is the shelter's; one mapped near the stop is the stop's.
 * - What collides depends only on the map, never on the graphics quality or on
 *   the clock. So where a thing stands and whether it does comes from the mapped
 *   objects, the roads and the land cover of the finest tiles, which are the same
 *   for all; the terrain is loaded at different levels, and only says how high.
 */
import { BoxGeometry, BufferAttribute, CircleGeometry, CylinderGeometry, type BufferGeometry, type Material, type Vector3 } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { MapObject } from '../../tools/map/world/objects-format.ts';
import { hash } from './procedural.ts';
import { RoadNetwork } from './roadnet.ts';
import { facing, type StreetObjects } from './street-objects.ts';

/** A thing that stands beside the street: the foot of it, and the unit vector in plan that it looks along. */
export interface Standing {
  x: number;
  y: number;
  z: number;
  dx: number;
  dz: number;
}

/** A traffic light. */
export interface Signal extends Standing {
  /** How far it is ahead in the cycle, 0 … 1. */
  phase: number;
}

export interface StreetFurniture {
  signals: Signal[];
  benches: Standing[];
  fountains: Standing[];
  /** The posts of the bus stops. */
  stops: Standing[];
  shelters: Standing[];
}

export const noFurniture = (): StreetFurniture => ({ signals: [], benches: [], fountains: [], stops: [], shelters: [] });

/** What the places are worked out from. */
export interface FurnitureSource {
  roads: Pick<RoadNetwork, 'forEachNear' | 'junctionAt' | 'heightOn' | 'drawnHalf'>;
  /** The distance to the nearest building or road, m; undefined where nothing may stand or nothing is loaded. */
  ground: (x: number, z: number) => { clear: number } | undefined;
  terrain: (x: number, z: number) => number | undefined;
  mapped?: StreetObjects | undefined;
}

/** A thing whose place is no more than this beside a bridge's deck, m, stands on the bridge's edge, if the deck is this much higher than the ground, m. */
const BY_DECK = { beside: 1.2, over: 1 } as const;

/** The street that gives a place its height is at most this far away, m. */
const STREET_BESIDE = 20;

/** The height of the ground; while the terrain there is not loaded, of the nearest street on the ground, so what stops a vehicle stands as soon as its road is there. */
export function groundHeight(src: { roads: Pick<RoadNetwork, 'forEachNear' | 'heightOn'>; terrain: (x: number, z: number) => number | undefined }, x: number, z: number): number | undefined {
  const y = src.terrain(x, z);
  if (y !== undefined) return y;
  let best: { distance: number; y: number } | undefined;
  src.roads.forEachNear(x, z, STREET_BESIDE, (s) => {
    if (s.carried || s.tunnel || s.surface !== 'paved') return;
    const { t, distance } = RoadNetwork.project(s, x, z);
    if (distance <= STREET_BESIDE && (!best || distance < best.distance)) best = { distance, y: src.roads.heightOn(s, t) };
  });
  return best?.y;
}

/**
 * Where a mapped object stands: where it is mapped, on the ground; when it is of
 * a road (`road`: it looks `to` that road or `along` it), on the edge of the
 * bridge that carries it. Undefined where nothing can stand, or while the map
 * there is not loaded. `other`: what one without a direction looks along.
 * `bridge`: it is beside the deck of one, whether that is over the ground there
 * or level with it.
 */
export function standing(src: FurnitureSource, o: MapObject, other: readonly [number, number], road?: 'to' | 'along'): (Standing & { bridge?: true }) | undefined {
  const [dx, dz] = o.heading === undefined ? other : facing(o.heading);
  const y = groundHeight(src, o.x, o.z);
  // no ground: not loaded, or a place kept clear; a junction is wider than the roads that meet in it
  if (y === undefined || !src.ground(o.x, o.z) || src.roads.junctionAt(o.x, o.z) !== undefined) return undefined;
  let on: (Standing & { bridge: true }) | undefined;
  if (road)
    src.roads.forEachNear(o.x, o.z, BY_DECK.beside, (s) => {
      if (on || !s.carried || s.tunnel) return;
      const hit = RoadNetwork.project(s, o.x, o.z);
      const ext = src.roads.drawnHalf(s, hit.t);
      const deck = src.roads.heightOn(s, hit.t);
      const [ox, oz] = [(o.x - hit.x) / hit.distance, (o.z - hit.z) / hit.distance];
      if (hit.distance < ext || hit.distance > ext + BY_DECK.beside) return;
      const out = ox * dx + oz * dz;
      if (road === 'to' ? out > -0.7 : Math.abs(out) > 0.7) return;
      on = { x: hit.x + ox * (ext + 0.1), y: deck < y + BY_DECK.over ? y : deck, z: hit.z + oz * (ext + 0.1), dx, dz, bridge: true };
    });
  return on ?? { x: o.x, y, z: o.z, dx, dz };
}

/** The point `along` m to the right of a thing (as one who looks out of it sees it) and `back` m behind it. */
const from = (s: Standing, along: number, back: number): [number, number] => [s.x - s.dz * along - s.dx * back, s.z + s.dx * along - s.dz * back];

// ------------------------------------------------------------------ traffic lights

/** Traffic lights this near each other are of one junction, m. */
export const JUNCTION = 30;
/** The time from one green to the next, s, and the parts of it: green up to `green`, amber up to `amber`, then red, with amber again from `ready`. A light half a cycle ahead is red while this one is green or amber. */
export const CYCLE = { seconds: 40, green: 0.375, amber: 0.45, ready: 0.95 } as const;

/** The lights that are lit at a moment of a light's cycle, 0 … 1. */
export const litAt = (t: number): { red: boolean; amber: boolean; green: boolean } => ({ red: t >= CYCLE.amber, amber: (t >= CYCLE.green && t < CYCLE.amber) || t >= CYCLE.ready, green: t < CYCLE.green });

/** How far each light of the junction of `o` is ahead in the cycle: one of two values half a cycle apart, by its road. */
function phasesOf(mapped: StreetObjects, o: MapObject): Map<MapObject, number> {
  const all = new Set([o]);
  for (const a of all) for (const b of mapped.near('traffic-light', a.x, a.z, JUNCTION)) if (Math.hypot(a.x - b.x, a.z - b.z) < JUNCTION) all.add(b);
  // one order, whichever light was asked for
  const lights = [...all].sort((a, b) => a.x - b.x || a.z - b.z || (a.heading ?? 0) - (b.heading ?? 0));
  // the cross that fits the arms best: directions a quarter turn apart count as the same
  let [c, s] = [0, 0];
  for (const { heading = 0 } of lights) {
    c += Math.cos(4 * heading);
    s += Math.sin(4 * heading);
  }
  const cross = Math.atan2(s, c) / 4;
  const start = hash(Math.round(lights[0]!.x) & 0xffff, Math.round(lights[0]!.z) & 0xffff, 991);
  return new Map(lights.map((l) => [l, (start + (Math.cos(2 * ((l.heading ?? 0) - cross)) >= 0 ? 0 : 0.5)) % 1]));
}

// ------------------------------------------------------------------ bus stops

/** A shelter: its width along the street and its depth, m. */
export const SHELTER = { width: 3, depth: 1.4 } as const;
/** Where a shelter's middle can be, from the post: m to the right and behind; the first with room. */
const SHELTER_AT = [[0, 1.05], [2, 0.6], [-2, 0.6]] as const;
/** The same for the bench of a stop without a shelter. */
const BENCH_AT = [[1.6, 0.4], [-1.6, 0.4], [0, 0.9]] as const;
/** A bench: its length and depth, m. */
const BENCH = { length: 1.8, depth: 0.6 } as const;
/** A bench mapped this near a stop is the stop's, m. */
const OWN_BENCH = 6;
/** Stops nearer than this on the same side of the street share a shelter, m. */
const OWN_SHELTER = 4;

/** Whether (x, z) is in the rectangle of `width` × `depth` m around a thing, or no more than `more` m beside it. */
const covers = (s: Standing, width: number, depth: number, more: number, x: number, z: number): boolean => Math.abs((z - s.z) * s.dx - (x - s.x) * s.dz) <= width / 2 + more && Math.abs((x - s.x) * s.dx + (z - s.z) * s.dz) <= depth / 2 + more;

/** A rectangle of `width` × `depth` m around a thing. */
interface Plot {
  at: Standing;
  width: number;
  depth: number;
}

/** Whether two plots overlap: not when one of their four sides has all of the other plot beyond it. */
function overlap(a: Plot, b: Plot): boolean {
  const [dx, dz] = [b.at.x - a.at.x, b.at.z - a.at.z];
  const half = (p: Plot, ux: number, uz: number): number => (Math.abs(p.at.dx * ux + p.at.dz * uz) * p.depth + Math.abs(p.at.dx * uz - p.at.dz * ux) * p.width) / 2;
  return [a, b].every(({ at: { dx: ux, dz: uz } }) => Math.abs(dx * ux + dz * uz) < half(a, ux, uz) + half(b, ux, uz) && Math.abs(dx * uz - dz * ux) < half(a, uz, -ux) + half(b, uz, -ux));
}

/** The first of the places beside a stop's post where a thing of this size has room: clear of roads, walls, what else is mapped and the plots `taken`. Its height is no part of the choice: the terrain is not the same for all. */
function roomBeside(src: FurnitureSource, mapped: StreetObjects, o: MapObject, post: Standing, places: readonly (readonly [number, number])[], width: number, depth: number, taken: readonly Plot[]): Plot | undefined {
  for (const [along, back] of places) {
    const [x, z] = from(post, along, back);
    const at: Standing = { x, y: src.terrain(x, z) ?? post.y, z, dx: post.dx, dz: post.dz };
    const plot = { at, width, depth };
    const free = [-0.5, 0, 0.5].every((a) =>
      [-0.5, 0, 0.5].every((b) => {
        const [px, pz] = from(at, a * width, b * depth);
        const g = src.ground(px, pz);
        return g !== undefined && g.clear >= 0.2 && src.roads.junctionAt(px, pz) === undefined;
      }),
    );
    const others = (['street-lamp', 'traffic-light', 'fountain', 'bus-stop'] as const).some((kind) => mapped.near(kind, x, z, width).some((q) => q !== o && covers(at, width, depth, kind === 'fountain' ? FOUNTAIN_RADIUS : 0.2, q.x, q.z)));
    if (free && !others && !taken.some((t) => overlap(t, { at, width: width + 0.3, depth: depth + 0.3 }))) return plot;
  }
  return undefined;
}

/** Stops farther apart than this have nothing to do with each other: neither their shelters nor their benches can meet, m. */
const NEXT_STOP = 8;

/**
 * The posts, shelters and benches of the bus stops. The stops choose in one
 * order, by their place, so the result does not depend on which are asked for
 * or were loaded first; each asks only the stops near it that come before it.
 */
class BusStops {
  private readonly posts = new Map<MapObject, ReturnType<typeof standing>>();
  private readonly shelters = new Map<MapObject, Plot | undefined>();
  private readonly benches = new Map<MapObject, Plot | undefined>();
  private readonly src: FurnitureSource;
  private readonly mapped: StreetObjects;

  constructor(src: FurnitureSource, mapped: StreetObjects) {
    this.src = src;
    this.mapped = mapped;
  }

  post(o: MapObject): ReturnType<typeof standing> {
    if (!this.posts.has(o)) this.posts.set(o, standing(this.src, o, SOUTH, 'to'));
    return this.posts.get(o);
  }

  private near(o: MapObject, r: number): MapObject[] {
    return this.mapped.near('bus-stop', o.x, o.z, r).filter((q) => q !== o && Math.hypot(q.x - o.x, q.z - o.z) < r);
  }

  private before(o: MapObject): MapObject[] {
    return this.near(o, NEXT_STOP).filter((q) => (q.x - o.x || q.z - o.z || (q.heading ?? 0) - (o.heading ?? 0)) < 0);
  }

  /** The stops whose shelter would do for `o` too: beside it, on its side of the street. */
  private partners(o: MapObject): MapObject[] {
    const post = this.post(o);
    return this.near(o, OWN_SHELTER).filter((q) => {
      const p = this.post(q);
      return post && p && p.dx * post.dx + p.dz * post.dz > 0.7;
    });
  }

  /** The shelter that stands at this stop itself. */
  shelter(o: MapObject): Plot | undefined {
    if (this.shelters.has(o)) return this.shelters.get(o);
    const post = this.post(o);
    let shelter: Plot | undefined;
    // (none on a bridge: the ground beside its deck is not there)
    if (o.shelter && post && !post.bridge) {
      const before = this.before(o);
      const partners = this.partners(o);
      if (!before.some((q) => partners.includes(q) && this.shelter(q))) shelter = roomBeside(this.src, this.mapped, o, post, SHELTER_AT, SHELTER.width, SHELTER.depth, before.flatMap((q) => this.shelter(q) ?? []));
    }
    this.shelters.set(o, shelter);
    return shelter;
  }

  /** The stop whose shelter this one uses, its own or that of a partner. */
  private host(o: MapObject): MapObject | undefined {
    if (!o.shelter || this.shelter(o)) return o.shelter ? o : undefined;
    return this.partners(o)
      .filter((q) => this.shelter(q))
      .sort((a, b) => Math.hypot(a.x - o.x, a.z - o.z) - Math.hypot(b.x - o.x, b.z - o.z) || a.x - b.x || a.z - b.z)[0];
  }

  /** Whether a mapped bench is in the shelter that stands at a stop. */
  private holds(o: MapObject, bench: MapObject): boolean {
    const s = this.shelter(o);
    return !!s && covers(s.at, s.width, s.depth, BENCH.depth / 2, bench.x, bench.z);
  }

  sheltered(bench: MapObject): boolean {
    return this.mapped.near('bus-stop', bench.x, bench.z, OWN_BENCH).some((o) => this.holds(o, bench));
  }

  /** The bench that stands at this stop and is not mapped as one: at the back wall of its shelter, for all that use it, or beside its post. */
  bench(o: MapObject): Plot | undefined {
    if (this.benches.has(o)) return this.benches.get(o);
    const own = (q: MapObject): MapObject[] => this.mapped.near('bench', q.x, q.z, OWN_BENCH).filter((b) => Math.hypot(b.x - q.x, b.z - q.z) < OWN_BENCH);
    const wants = (q: MapObject): boolean => !!q.bench && !own(q).length;
    const [post, shelter] = [this.post(o), this.shelter(o)];
    let bench: Plot | undefined;
    if (shelter) {
      const [x, z] = from(shelter.at, 0, SHELTER.depth / 2 - BENCH.depth / 2 - 0.1);
      if (own(o).some((b) => this.holds(o, b)) || wants(o) || this.partners(o).some((q) => wants(q) && this.host(q) === o)) bench = { at: { ...shelter.at, x, z }, width: BENCH.length, depth: BENCH.depth };
    } else if (post && !post.bridge && wants(o) && !this.host(o)) {
      const taken = [...this.near(o, NEXT_STOP).flatMap((q) => this.shelter(q) ?? []), ...this.before(o).flatMap((q) => this.bench(q) ?? [])];
      bench = roomBeside(this.src, this.mapped, o, post, BENCH_AT, BENCH.length, BENCH.depth, taken);
    }
    this.benches.set(o, bench);
    return bench;
  }
}

// ------------------------------------------------------------------ all of them

/** The mapped traffic lights, benches, fountains and bus stops that are `within` a part of the square of half side `reach` around (x, z). */
export function furnitureNear(src: FurnitureSource, x: number, z: number, reach: number, within: (x: number, z: number) => boolean): StreetFurniture {
  const out = noFurniture();
  const { mapped } = src;
  if (!mapped) return out;
  const near = (kind: Parameters<StreetObjects['near']>[0]): MapObject[] => mapped.near(kind, x, z, reach).filter((o) => within(o.x, o.z));

  let phases = new Map<MapObject, number>();
  for (const o of near('traffic-light')) {
    const s = o.heading === undefined ? undefined : standing(src, o, SOUTH, 'along');
    if (!s) continue;
    if (!phases.has(o)) phases = new Map([...phases, ...phasesOf(mapped, o)]);
    out.signals.push({ ...s, phase: phases.get(o)! });
  }

  const stops = new BusStops(src, mapped);
  for (const o of near('bus-stop')) {
    const post = stops.post(o);
    if (!post) continue;
    out.stops.push(post);
    const [shelter, bench] = [stops.shelter(o), stops.bench(o)];
    if (shelter) out.shelters.push(shelter.at);
    if (bench) out.benches.push(bench.at);
  }
  for (const o of near('bench')) {
    const s = stops.sheltered(o) ? undefined : standing(src, o, SOUTH);
    if (s) out.benches.push(s);
  }
  for (const o of near('fountain')) {
    const s = standing(src, o, SOUTH);
    if (s) out.fountains.push(s);
  }
  return out;
}

/** What a thing without a direction and without a road near it looks at: the sun. */
const SOUTH = [0, 1] as const;

// ------------------------------------------------------------------ what stops a vehicle

/** Upright cylinders: m to the right, m behind, radius, height. */
type Post = readonly [number, number, number, number];
export const FOUNTAIN_RADIUS = 0.9;
const WALL = 0.12;
/** How far the walls of a shelter go down below its middle, m: it can stand on a slope. */
const FOOT = 1.5;
const [W, D] = [SHELTER.width / 2 - WALL, SHELTER.depth / 2 - WALL];
const POSTS: Readonly<Record<keyof StreetFurniture, readonly Post[]>> = {
  signals: [[0, 0, 0.12, 3.4]],
  benches: [-0.6, 0, 0.6].map((a): Post => [a, 0, 0.3, 0.85]),
  fountains: [[0, 0, FOUNTAIN_RADIUS, 0.65], [0, 0, 0.2, 1.6]],
  stops: [[0, 0, 0.08, 2.7]],
  // the walls: open to the street
  shelters: [...Array.from({ length: 7 }, (_, i): Post => [((i - 3) / 3) * W, D, WALL, 2.4]), ...[-W, W].flatMap((a) => [0, -D + 0.2].map((b): Post => [a, b, WALL, 2.4]))],
};

/** The upright cylinders of all things near (x, z), as `TrunkSource.trunksNear`. */
export function postsOf(all: StreetFurniture, x: number, z: number, reach: number, visit: (x: number, z: number, y0: number, y1: number, r: number) => void): void {
  for (const kind of Object.keys(POSTS) as (keyof StreetFurniture)[])
    for (const s of all[kind]) {
      if (Math.abs(s.x - x) > reach + 2.5 || Math.abs(s.z - z) > reach + 2.5) continue;
      for (const [along, back, r, height] of POSTS[kind]) visit(...from(s, along, back), kind === 'shelters' ? s.y - FOOT : s.y, s.y + height, r);
    }
}

// ------------------------------------------------------------------ shapes

type Rgb = readonly [number, number, number];

/** A shape in one colour, ready to be merged with others: its corners have a place, a normal and a colour. */
export const coloured = (g: BufferGeometry, rgb: Rgb): BufferGeometry => {
  const out = g.index ? g.toNonIndexed() : g;
  for (const name of Object.keys(out.attributes)) if (name !== 'position' && name !== 'normal') out.deleteAttribute(name);
  const n = out.getAttribute('position').count;
  out.setAttribute('color', new BufferAttribute(Float32Array.from({ length: n * 3 }, (_, i) => rgb[i % 3]!), 3));
  return out;
};

/** A box of this size with its middle at (x, y, z). All shapes look towards −z; their right (seen from inside) is +x. */
const box = (size: Rgb, at: Rgb, rgb: Rgb): BufferGeometry => coloured(new BoxGeometry(...size).translate(...at), rgb);

export const STEEL: Rgb = [0.2, 0.205, 0.21];
const BLACK: Rgb = [0.02, 0.021, 0.023];
export const BENCH_WOOD: Rgb = [0.21, 0.13, 0.07];
const STONE: Rgb = [0.4, 0.385, 0.35];

/** The middle of the amber light above the ground, m, and from one light to the next. */
const LENS = { up: 2.85, pitch: 0.29, radius: 0.11 } as const;
/** Which light a corner belongs to: 1 red, 2 amber, 3 green, 0 none. */
const LAMP = 'vtSignalLamp';
/** Per light: how far it is ahead in the cycle. */
export const PHASE = 'vtSignalPhase';

/** A post with a head of three lights, 3.4 m high. */
export function signalGeometry(): BufferGeometry {
  const part = (g: BufferGeometry, lamp: number): BufferGeometry => g.setAttribute(LAMP, new BufferAttribute(new Float32Array(g.getAttribute('position').count).fill(lamp), 1));
  const parts = [
    part(coloured(new CylinderGeometry(0.055, 0.065, 3.4, 6, 1, true).translate(0, 1.7, 0), STEEL), 0),
    part(box([0.3, 0.94, 0.2], [0, LENS.up, -0.16], BLACK), 0),
    // the dark board round the head
    part(box([0.52, 1.14, 0.02], [0, LENS.up, -0.1], BLACK), 0),
  ];
  const glass: readonly Rgb[] = [[0.06, 0.008, 0.007], [0.055, 0.03, 0.006], [0.006, 0.04, 0.022]];
  glass.forEach((rgb, i) => {
    const y = LENS.up + (1 - i) * LENS.pitch;
    parts.push(part(coloured(new CircleGeometry(LENS.radius, 10).rotateY(Math.PI).translate(0, y, -0.265), rgb), i + 1));
    // the hood over it
    parts.push(part(box([0.25, 0.015, 0.16], [0, y + LENS.radius + 0.015, -0.33], BLACK), 0));
  });
  return mergeGeometries(parts)!;
}

/** Lights the lamps of the traffic lights: `cycle` is the time as a part of the cycle, 0 … 1. By day and by night the same light; it falls on nothing. */
export function lightSignals(m: Material, cycle: { value: number }): void {
  m.onBeforeCompile = (shader) => {
    shader.uniforms.vtSignalCycle = cycle;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute float ${LAMP};\nattribute float ${PHASE};\nuniform float vtSignalCycle;\nvarying vec3 vtSignalLit;`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
  {
    float t = fract(vtSignalCycle + ${PHASE});
    vtSignalLit = vec3(0.0);
    if (${LAMP} > 2.5) vtSignalLit = vec3(0.02, 1.0, 0.42) * (1.0 - step(${CYCLE.green}, t));
    else if (${LAMP} > 1.5) vtSignalLit = vec3(1.0, 0.42, 0.02) * (step(${CYCLE.green}, t) - step(${CYCLE.amber}, t) + step(${CYCLE.ready}, t));
    else if (${LAMP} > 0.5) vtSignalLit = vec3(1.0, 0.03, 0.02) * step(${CYCLE.amber}, t);
  }`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vtSignalLit;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance += 1.6 * vtSignalLit;');
  };
  m.customProgramCacheKey = () => 'vt-signals';
}

/** A wooden bench on two steel legs, its back to +z. `wood`: the colour of its boards; `foot`: how far the legs go below the ground, m. */
export function benchGeometry(wood = BENCH_WOOD, foot = 0.2): BufferGeometry {
  const l = BENCH.length;
  return mergeGeometries([
    ...[-0.2, -0.04, 0.12].map((z) => box([l, 0.04, 0.13], [0, 0.45, z], wood)),
    ...[0.64, 0.8].map((y) => box([l, 0.12, 0.035], [0, y, 0.2 + (y - 0.45) * 0.2], wood)),
    ...[-0.65, 0.65].flatMap((x) => [box([0.06, 0.43 + foot, 0.4], [x, (0.43 - foot) / 2, -0.04], STEEL), box([0.05, 0.48, 0.04], [x, 0.63, 0.23], STEEL)]),
  ])!;
}

/** A stone fountain: a basin of eight sides with water, and a pillar with two spouts. `foot`: how far it goes on below the ground, m. */
export function fountainGeometry(foot = 0.2): BufferGeometry {
  const r = FOUNTAIN_RADIUS;
  const ring = (radius: number, height: number, y: number, open: boolean): BufferGeometry => new CylinderGeometry(radius, radius, height, 8, 1, open).translate(0, y, 0);
  const water = coloured(new CircleGeometry(r - 0.1, 8).rotateX(-Math.PI / 2).rotateY(Math.PI / 8).translate(0, 0.5, 0), [0.03, 0.06, 0.07]);
  // the rim, flat
  const rim: BufferGeometry[] = [];
  for (let i = 0; i < 8; i++) {
    const side = 2 * r * Math.sin(Math.PI / 8);
    rim.push(coloured(new BoxGeometry(side, 0.1, 0.12).translate(0, 0.59, r * Math.cos(Math.PI / 8) - 0.05).rotateY(((i + 0.5) * Math.PI) / 4), STONE));
  }
  return mergeGeometries([
    coloured(ring(r - 0.03, 0.6 + foot, (0.6 - foot) / 2, true), STONE),
    ...rim,
    water,
    box([0.28, 1.4, 0.28], [0, 0.7, 0], STONE),
    box([0.38, 0.12, 0.38], [0, 1.44, 0], STONE),
    box([0.75, 0.04, 0.04], [0, 1.05, 0], STEEL),
  ])!;
}

const BLUE: Rgb = [0.02, 0.09, 0.32];
const PAPER: Rgb = [0.72, 0.72, 0.68];

/** The post of a bus stop: a blue sign with a white bus, which those see who come along the street, and a timetable. */
export function stopGeometry(): BufferGeometry {
  const sign: BufferGeometry[] = [box([0.5, 0.5, 0.03], [0, 2.4, 0], BLUE)];
  // the bus on both sides of the sign: its body, the windows and two wheels
  for (const z of [-0.02, 0.02]) {
    sign.push(box([0.36, 0.2, 0.012], [0, 2.42, z], PAPER), box([0.3, 0.07, 0.02], [0, 2.46, z], BLUE));
    for (const x of [-0.1, 0.1]) sign.push(box([0.07, 0.07, 0.012], [x, 2.3, z], PAPER));
  }
  // (its edge to the street)
  const head = sign.map((g) => g.rotateY(Math.PI / 2));
  return mergeGeometries([coloured(new CylinderGeometry(0.035, 0.035, 2.95, 6, 1, true).translate(0, 1.2, 0), STEEL), ...head, box([0.34, 0.48, 0.04], [0, 1.35, -0.05], STEEL), box([0.29, 0.42, 0.01], [0, 1.35, -0.076], PAPER)])!;
}

/** A shelter open to the street, with a flat roof: a frame of steel with panes. Its walls go on below the ground, for the lower side of a slope. */
export function shelterGeometry(): BufferGeometry {
  const { width, depth } = SHELTER;
  const [w, d] = [width / 2 - 0.05, depth / 2 - 0.05];
  const pane: Rgb = [0.24, 0.31, 0.33];
  /** A post or pane from the foot up to `top`. */
  const wall = (wide: number, deep: number, top: number, x: number, z: number, rgb: Rgb): BufferGeometry => box([wide, top + FOOT, deep], [x, (top - FOOT) / 2, z], rgb);
  const parts = [box([width + 0.2, 0.09, depth + 0.3], [0, 2.42, -0.05], STEEL), wall(width - 0.1, 0.02, 2.12, 0, d, pane), wall(0.06, 0.06, 2.4, 0, d, STEEL)];
  for (const x of [-w, w]) {
    parts.push(wall(0.02, depth - 0.45, 2.12, x, 0.15, pane));
    for (const z of [-d + 0.35, d]) parts.push(wall(0.07, 0.07, 2.4, x, z, STEEL));
  }
  return mergeGeometries(parts)!;
}

/** Where the head of a street lamp is, m from the foot of its post: out over the street and up. */
export const LAMP_HEAD = { out: 2.15, up: 7.55 } as const;
/** The glass of a lamp, the one bright part of it: no other colour of a lamp has so much red (`shineAtNight`). */
export const LAMP_GLASS: Rgb = [0.8, 0.8, 0.74];

/** Lets the glass of lamps shine at night, in this light. */
export function shineAtNight(m: Material, light: { value: Vector3 }): void {
  m.onBeforeCompile = (shader) => {
    shader.uniforms.vtLens = light;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 vtLens;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance += vtLens * (1.6 * step(0.5, vColor.r));');
  };
  m.customProgramCacheKey = () => 'vt-lamps';
}

/** A street lamp 7.5 m high at the origin, its arm towards +x. `foot`: how far it goes on below the ground, m. */
export function lampGeometry(steel: Rgb = STEEL, foot = 0): BufferGeometry {
  const arm = new CylinderGeometry(0.035, 0.05, 2, 5, 1, true).rotateZ(-Math.PI / 2 + 0.12).translate(0.98, 7.5, 0);
  return mergeGeometries([
    coloured(new CylinderGeometry(0.055, 0.1, 7.4, 6, 1, true).translate(0, 3.7, 0), steel),
    coloured(new CylinderGeometry(0.13, 0.14, 0.9 + foot, 6).translate(0, (0.9 - foot) / 2, 0), steel),
    coloured(arm, steel),
    coloured(new BoxGeometry(0.75, 0.1, 0.24).translate(LAMP_HEAD.out, LAMP_HEAD.up + 0.08, 0), [0.12, 0.125, 0.13]),
    coloured(new BoxGeometry(0.6, 0.03, 0.18).translate(LAMP_HEAD.out, LAMP_HEAD.up + 0.02, 0), LAMP_GLASS),
  ])!;
}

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
 *   the clock.
 */
import { BoxGeometry, BufferAttribute, CircleGeometry, CylinderGeometry, type BufferGeometry, type Material } from 'three';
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

/**
 * Where a mapped object stands: where it is mapped, on the ground; when it is of
 * a road (`road`: it looks `to` that road or `along` it), on the edge of the
 * bridge that carries it. Undefined where nothing can stand, or while the map
 * there is not loaded. `other`: what one without a direction looks along.
 */
export function standing(src: FurnitureSource, o: MapObject, other: readonly [number, number], road?: 'to' | 'along'): (Standing & { deck?: true }) | undefined {
  const [dx, dz] = o.heading === undefined ? other : facing(o.heading);
  const y = src.terrain(o.x, o.z);
  // no ground: not loaded, or a place kept clear; a junction is wider than the roads that meet in it
  if (y === undefined || !src.ground(o.x, o.z) || src.roads.junctionAt(o.x, o.z) !== undefined) return undefined;
  let on: (Standing & { deck: true }) | undefined;
  if (road)
    src.roads.forEachNear(o.x, o.z, BY_DECK.beside, (s) => {
      if (on || !s.carried || s.tunnel) return;
      const hit = RoadNetwork.project(s, o.x, o.z);
      const ext = src.roads.drawnHalf(s);
      const deck = src.roads.heightOn(s, hit.t);
      const [ox, oz] = [(o.x - hit.x) / hit.distance, (o.z - hit.z) / hit.distance];
      if (hit.distance < ext || hit.distance > ext + BY_DECK.beside || deck < y + BY_DECK.over) return;
      const out = ox * dx + oz * dz;
      if (road === 'to' ? out > -0.7 : Math.abs(out) > 0.7) return;
      on = { x: hit.x + ox * (ext + 0.1), y: deck, z: hit.z + oz * (ext + 0.1), dx, dz, deck: true };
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
/** Two stops with a shelter nearer than this share one, m. */
const OWN_SHELTER = 4;

/** Whether (x, z) is in the rectangle of `width` × `depth` m around a thing, or no more than `more` m beside it. */
const covers = (s: Standing, width: number, depth: number, more: number, x: number, z: number): boolean => Math.abs((z - s.z) * s.dx - (x - s.x) * s.dz) <= width / 2 + more && Math.abs((x - s.x) * s.dx + (z - s.z) * s.dz) <= depth / 2 + more;

/** The first of the places beside a stop's post where a thing of this size has room: on level ground, clear of roads, walls and what else is mapped. */
function roomBeside(src: FurnitureSource, mapped: StreetObjects, o: MapObject, post: Standing, places: readonly (readonly [number, number])[], width: number, depth: number): Standing | undefined {
  for (const [along, back] of places) {
    const [x, z] = from(post, along, back);
    const y = src.terrain(x, z);
    if (y === undefined || Math.abs(y - post.y) > 1) continue;
    const at: Standing = { x, y, z, dx: post.dx, dz: post.dz };
    const free = [-0.5, 0, 0.5].every((a) =>
      [-0.5, 0, 0.5].every((b) => {
        const [px, pz] = from(at, a * width, b * depth);
        const g = src.ground(px, pz);
        const h = src.terrain(px, pz);
        return g !== undefined && g.clear >= 0.2 && h !== undefined && Math.abs(h - y) < 0.4 && src.roads.junctionAt(px, pz) === undefined;
      }),
    );
    const others = (['street-lamp', 'traffic-light', 'fountain', 'bus-stop'] as const).some((kind) => mapped.near(kind, x, z, width).some((q) => q !== o && covers(at, width, depth, kind === 'fountain' ? FOUNTAIN_RADIUS : 0.2, q.x, q.z)));
    if (free && !others) return at;
  }
  return undefined;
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

  /** A bus stop's post and shelter; worked out once. */
  const stops = new Map<MapObject, { post: ReturnType<typeof standing>; shelter: Standing | undefined }>();
  const stopOf = (o: MapObject) => {
    let stop = stops.get(o);
    if (!stop) {
      const post = standing(src, o, SOUTH, 'to');
      const shared = mapped.near('bus-stop', o.x, o.z, OWN_SHELTER).some((q) => q !== o && q.shelter && Math.hypot(q.x - o.x, q.z - o.z) < OWN_SHELTER && (q.x - o.x || q.z - o.z) < 0);
      // (no shelter on a bridge: the ground beside its deck is not there)
      stop = { post, shelter: post && !post.deck && o.shelter && !shared ? roomBeside(src, mapped, o, post, SHELTER_AT, SHELTER.width, SHELTER.depth) : undefined };
      stops.set(o, stop);
    }
    return stop;
  };
  const inShelter = (bench: MapObject, stop: MapObject): boolean => {
    const { shelter } = stopOf(stop);
    return !!shelter && covers(shelter, SHELTER.width, SHELTER.depth, BENCH.depth / 2, bench.x, bench.z);
  };
  for (const o of near('bus-stop')) {
    const { post, shelter } = stopOf(o);
    if (!post) continue;
    out.stops.push(post);
    const benches = mapped.near('bench', o.x, o.z, OWN_BENCH).filter((b) => Math.hypot(b.x - o.x, b.z - o.z) < OWN_BENCH);
    const inside = benches.some((b) => inShelter(b, o));
    let bench: Standing | undefined;
    if (shelter) {
      out.shelters.push(shelter);
      const [bx, bz] = from(shelter, 0, SHELTER.depth / 2 - BENCH.depth / 2 - 0.1);
      if (inside || (o.bench && !benches.length)) bench = { ...shelter, x: bx, z: bz };
    } else if (o.bench && !benches.length && !post.deck) bench = roomBeside(src, mapped, o, post, BENCH_AT, BENCH.length, BENCH.depth);
    if (bench) out.benches.push(bench);
  }
  for (const o of near('bench')) {
    if (mapped.near('bus-stop', o.x, o.z, OWN_BENCH).some((stop) => inShelter(o, stop))) continue;
    const s = standing(src, o, SOUTH);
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
const FOUNTAIN_RADIUS = 0.9;
const WALL = 0.12;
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
      for (const [along, back, r, height] of POSTS[kind]) visit(...from(s, along, back), s.y, s.y + height, r);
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

const STEEL: Rgb = [0.2, 0.205, 0.21];
const BLACK: Rgb = [0.02, 0.021, 0.023];
const WOOD: Rgb = [0.21, 0.13, 0.07];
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

/** A wooden bench on two steel legs, its back to +z. */
export function benchGeometry(): BufferGeometry {
  const l = BENCH.length;
  return mergeGeometries([
    ...[-0.2, -0.04, 0.12].map((z) => box([l, 0.04, 0.13], [0, 0.45, z], WOOD)),
    ...[0.64, 0.8].map((y) => box([l, 0.12, 0.035], [0, y, 0.2 + (y - 0.45) * 0.2], WOOD)),
    ...[-0.65, 0.65].flatMap((x) => [box([0.06, 0.63, 0.4], [x, 0.115, -0.04], STEEL), box([0.05, 0.48, 0.04], [x, 0.63, 0.23], STEEL)]),
  ])!;
}

/** A stone fountain: a basin of eight sides with water, and a pillar with two spouts. */
export function fountainGeometry(): BufferGeometry {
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
    coloured(ring(r - 0.03, 0.8, 0.2, true), STONE),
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

/** A shelter open to the street, with a flat roof: a frame of steel with panes. */
export function shelterGeometry(): BufferGeometry {
  const { width, depth } = SHELTER;
  const [w, d] = [width / 2 - 0.05, depth / 2 - 0.05];
  const pane: Rgb = [0.24, 0.31, 0.33];
  const parts = [box([width + 0.2, 0.09, depth + 0.3], [0, 2.42, -0.05], STEEL), box([width - 0.1, 1.75, 0.02], [0, 1.25, d], pane)];
  for (const x of [-w, w]) {
    parts.push(box([0.02, 1.75, depth - 0.45], [x, 1.25, 0.15], pane));
    for (const z of [-d + 0.35, d]) parts.push(box([0.07, 2.8, 0.07], [x, 1, z], STEEL));
  }
  parts.push(box([0.06, 2.8, 0.06], [0, 1, d], STEEL));
  return mergeGeometries(parts)!;
}

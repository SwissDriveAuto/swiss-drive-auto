/**
 * The underground garages of a map (garage.ts), while the game runs: the map itself is not changed.
 *
 * - **The hole:** the terrain's materials discard what lies in the openings of the garage nearest to the camera (a free
 *   outline, tested as edges). Each camera has its own, so two people on a split screen each see their hole (`aim`).
 *   The terrain does not collide there either, for all garages.
 * - **The rooms:** one mesh for each garage near a camera, built from the ground as it is there now, and again when finer
 *   terrain has come. Its floors carry and its walls stop people and vehicles.
 * - **Which ground:** a garage lies under the terrain, so a place has several floors. The highest one that the wheels or the
 *   feet can reach from where they are counts.
 *
 * A map without garages has none of this: no patch of a material, no collision part, no test per wheel.
 */
import { DoubleSide, Group, Ray, Vector3, Vector4, type Material, type MeshBasicMaterial, type Mesh } from 'three';
import type { OpeningBox } from '../../tools/map/tunnels.ts';
import type { Vec2 } from '../../tools/house/types.ts';
import { Collider, type CollisionWorld } from './collider.ts';
import { nearestEye, type Eye } from './eyes.ts';
import { frameOf, insideRings, openingsOf, ringOf, type Garage } from './garage.ts';
import { garageGeometry, garageMaterial, garageMesh, type GarageGeometry } from './garage-mesh.ts';
import { goneWalls, type GoneWalls } from './gone-walls.ts';
import type { NightUniforms } from './headlights.ts';
import type { WorldPart } from './world.ts';
import { still } from './still.ts';

/** Edges of openings that the terrain's shader tests, for one garage. */
export const MAX_EDGES = 96;
/** The ground is open and the rooms are drawn this near to a camera, m. */
export const GARAGE_RADIUS = 700;
/** The ground around the openings is looked at again after so many updates; a change of more than this builds the garage again, m. */
const LOOK_AGAIN = 60;
const MOVED = 0.015;
/** Wheels climb onto what is at most this much higher, m. */
const REACH = 1;
/** The middle of a vehicle's body over its wheels, m: it meets the low walls, and passes under what a car passes under. */
const BODY = 1.2;
/** Something this far under the ground is below it, m. */
const BELOW = 1.2;
/** In an opening, something is in the garage from this depth, m. */
const IN_HOLE = 0.3;
/** Nothing grows this near to an opening, m. */
const ROOTS = 1.5;

interface Built {
  geometry: GarageGeometry;
  mesh: Mesh;
  floors: Collider;
  walls: Collider;
  /** The ground at the corners of the openings when it was built. */
  ground: number[];
}

interface Slot {
  garage: Garage;
  /** Its middle and how far it reaches, world x/z. */
  x: number;
  z: number;
  box: { minX: number; maxX: number; minZ: number; maxZ: number; minY: number };
  /** The openings in world x/z, and the box around them. */
  openings: Vec2[][];
  hole: { minX: number; maxX: number; minZ: number; maxZ: number };
  material: MeshBasicMaterial;
  built?: Built;
  age: number;
}

/** What a vehicle and its camera need to know of what is below the ground. */
export interface Underground {
  /** The ground for wheels near height `y`, where `top` is the ground without garages. */
  groundAt(x: number, z: number, y: number, top: number | undefined): number | undefined;
  /** The ceiling over something at height y in a garage. */
  ceilingAt(x: number, z: number, y: number): number | undefined;
  /** Whether something at height y is in a garage, below the ground. */
  holds(x: number, y: number, z: number): boolean;
  /** The push out of a wall for a body circle with its wheels at height `y`. */
  push(x: number, y: number, z: number, radius: number): { x: number; z: number } | undefined;
  /** Moves a point in a garage along the ground until it is this far from the walls; false when there is no room. */
  keepOff(p: Vector3, distance: number): boolean;
  /** How far one sees from a point in a garage towards another, 0 … 1. */
  sight(from: Vector3, to: Vector3): number;
}

const boundsOf = (points: readonly Vec2[]) => ({
  minX: Math.min(...points.map((p) => p[0])), maxX: Math.max(...points.map((p) => p[0])), minZ: Math.min(...points.map((p) => p[1])), maxZ: Math.max(...points.map((p) => p[1])),
});
const within = (b: { minX: number; maxX: number; minZ: number; maxZ: number }, x: number, z: number, by = 0): boolean => x >= b.minX - by && x <= b.maxX + by && z >= b.minZ - by && z <= b.maxZ + by;

export class Garages implements Underground {
  readonly root = new Group();
  private readonly slots: Slot[];
  private readonly origin: { e0: number; n0: number };
  private readonly terrainAt: (x: number, z: number) => number | undefined;
  private open: (Slot | undefined)[] = [];
  readonly uniforms = { vtHole: { value: Array.from({ length: MAX_EDGES }, () => new Vector4()) }, vtHoleN: { value: 0 }, vtHoleBox: { value: new Vector4(1, 1, -1, -1) }, vtHoleRoom: { value: new Vector4(0, 0, 1, 0) }, vtHoleSize: { value: new Vector4(-1, -1, 0, 0) } };
  private readonly ray = new Ray();
  private readonly low = new Vector3();
  private readonly high = new Vector3();

  constructor(garages: readonly Garage[], origin: { e0: number; n0: number }, terrainAt: (x: number, z: number) => number | undefined, night?: NightUniforms) {
    this.origin = origin;
    this.terrainAt = terrainAt;
    this.root.name = 'garages';
    still(this.root);
    this.slots = garages.map((garage): Slot => {
      const { toWorld } = frameOf(garage, origin);
      const world = (ring: readonly Vec2[]) => ring.map(([x, y]) => toWorld(x, y));
      const openings = openingsOf(garage).map(world);
      const edges = openings.flat().length;
      if (edges > MAX_EDGES) throw new Error(`garage ${garage.id}: its openings have ${edges} edges, at most ${MAX_EDGES} are possible`);
      const box = boundsOf([...openings.flat(), ...garage.floors.flatMap((f) => world(ringOf(f.outline)))]);
      const lamps = garage.floors.flatMap((f) => (f.lamps ?? []).map((y) => [y, garage.height - f.depth + f.clear] as const));
      return {
        garage, openings, material: garageMaterial(lamps, night), age: 0, hole: boundsOf(openings.flat()),
        x: (box.minX + box.maxX) / 2, z: (box.minZ + box.maxZ) / 2,
        box: { ...box, minY: garage.height - Math.max(...garage.floors.map((f) => f.depth)) - 1 },
      };
    });
  }

  // ---------------------------------------------------------------- building

  /** The rooms, as soon as the ground around the openings is known. */
  private built(s: Slot): Built | undefined {
    if (s.built) return s.built;
    const ground = this.groundOf(s);
    return ground && this.build(s, ground);
  }

  private groundOf(s: Slot): number[] | undefined {
    const out: number[] = [];
    for (const [x, z] of s.openings.flat()) {
      const h = this.terrainAt(x, z);
      if (h === undefined) return undefined;
      out.push(h);
    }
    return out;
  }

  private build(s: Slot, ground: number[]): Built {
    this.drop(s);
    const geometry = garageGeometry(s.garage, this.origin, this.terrainAt);
    const mesh = garageMesh(geometry.drawn, s.material, `garage/${s.garage.id}`);
    this.root.add(mesh);
    return (s.built = { geometry, mesh, ground, floors: new Collider([geometry.floors]), walls: new Collider([geometry.walls]) });
  }

  private drop(s: Slot): void {
    s.built?.mesh.removeFromParent();
    s.built?.geometry.drawn.dispose();
    delete s.built;
  }

  /** Per frame: builds what is near a camera, and chooses the hole of each. */
  update(eyes: readonly Eye[]): void {
    for (const s of this.slots) {
      const near = nearestEye(eyes, s.x, s.z) < GARAGE_RADIUS;
      if (s.built) s.built.mesh.visible = near;
      if (!near || s.age-- > 0) continue;
      s.age = LOOK_AGAIN;
      const ground = this.groundOf(s);
      if (ground && (!s.built || ground.some((h, i) => Math.abs(h - s.built!.ground[i]!) > MOVED))) this.build(s, ground);
    }
    this.open = eyes.map(({ x, z }) => {
      let best: { s: Slot; d: number } | undefined;
      for (const s of this.slots) {
        const d = Math.hypot(s.x - x, s.z - z);
        if (s.built && d < GARAGE_RADIUS && (!best || d < best.d)) best = { s, d };
      }
      return best?.s;
    });
  }

  /** The view of the camera at this place in the list of the last `update` is drawn next. */
  aim(view: number): void {
    const s = this.open[view];
    const u = this.uniforms;
    let n = 0;
    for (const ring of s?.openings ?? []) ring.forEach(([x, z], i) => {
      const [bx, bz] = ring[(i + 1) % ring.length]!;
      u.vtHole.value[n++]!.set(x, z, bx, bz);
    });
    u.vtHoleN.value = n;
    if (s) u.vtHoleBox.value.set(s.hole.minX, s.hole.minZ, s.hole.maxX, s.hole.maxZ);
    else u.vtHoleBox.value.set(1, 1, -1, -1);
    // the sides of the terrain's tiles hang down deep: not in the rooms
    const room = s && this.roomOf(s);
    if (!room) return void u.vtHoleSize.value.set(-1, -1, 0, 0);
    u.vtHoleRoom.value.set(room[0], room[1], room[2], room[3]);
    u.vtHoleSize.value.set(room[4], room[5], room[6] + room[9] + 0.2, 0);
  }

  // ---------------------------------------------------------------- the ground of the map

  /** Makes a material of the ground discard what lies in the openings. */
  patch(material: Material): void {
    const previous = material.onBeforeCompile;
    const previousKey = material.customProgramCacheKey;
    material.onBeforeCompile = (shader, renderer) => {
      previous.call(material, shader, renderer);
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vtHoleP;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvtHoleP = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\n${HOLE_GLSL}`).replace('void main() {', 'void main() {\n  if (vtInHole(vtHoleP)) discard;');
    };
    material.customProgramCacheKey = () => `${previousKey.call(material)}|vt-garage-hole`;
    material.needsUpdate = true;
  }

  /** Makes a material of the world (lighting.ts `fadeAtEdge` comes first: it knows the place) discard what reaches into the rooms. */
  keepOut(material: Material): void {
    const previous = material.onBeforeCompile;
    const previousKey = material.customProgramCacheKey;
    material.onBeforeCompile = (shader, renderer) => {
      previous.call(material, shader, renderer);
      Object.assign(shader.uniforms, this.uniforms);
      shader.fragmentShader = shader.fragmentShader.replace('void main() {', `${ROOM_GLSL}\nvoid main() {\n  if (vtInRoom(vtWorldPos)) discard;`);
    };
    material.customProgramCacheKey = () => `${previousKey.call(material)}|vt-garage-room`;
    material.needsUpdate = true;
  }

  /** Whether the terrain is open at (x, z): it is not drawn and does not carry there. */
  hidesTerrain(x: number, z: number): boolean {
    for (const s of this.slots) if (within(s.hole, x, z) && insideRings(s.openings, x, z) && this.built(s)) return true;
    return false;
  }

  /** Whether nothing may grow or stand at (x, z): in an opening or close to it. */
  blocked(x: number, z: number): boolean {
    for (const s of this.slots) {
      if (!within(s.hole, x, z, ROOTS)) continue;
      for (const [dx, dz] of [[0, 0], [ROOTS, 0], [-ROOTS, 0], [0, ROOTS], [0, -ROOTS]] as const) if (insideRings(s.openings, x + dx, z + dz)) return true;
    }
    return false;
  }

  // ---------------------------------------------------------------- people and vehicles

  /** The collision parts, one for each garage. */
  parts(): WorldPart[] {
    return this.slots.map((s) => ({
      name: 'garages',
      box: { min: { x: s.box.minX - 1, y: s.box.minY, z: s.box.minZ - 1 }, max: { x: s.box.maxX + 1, y: s.garage.height + 5, z: s.box.maxZ + 1 } },
      make: (): CollisionWorld => ({
        groundAt: (x, z, fromY, depth) => this.built(s)?.floors.groundAt(x, z, fromY, depth),
        pushOut: (bottom, top, radius, includeVertical) => {
          const b = this.built(s);
          const push = b?.walls.pushOut(bottom, top, radius);
          // a head that comes up to a ceiling
          return push ?? (includeVertical && b?.floors.pushOut(bottom, top, radius, true) ? { x: 0, z: 0 } : undefined);
        },
      }),
    }));
  }

  /** Where the walls of the map are gone: over the openings, and where a garage says so. */
  goneWalls(): GoneWalls[] {
    return this.slots.flatMap(({ garage, openings }) => {
      const { toWorld } = frameOf(garage, this.origin);
      return [...openings, ...(garage.noWalls ?? []).map((ring) => ring.map(([x, y]) => toWorld(x, y)))].map(goneWalls);
    });
  }

  private at(x: number, z: number): Slot | undefined {
    for (const s of this.slots) if (within(s.box, x, z, 1) && this.built(s)) return s;
    return undefined;
  }

  groundAt(x: number, z: number, y: number, top: number | undefined): number | undefined {
    const s = this.at(x, z);
    if (!s) return top;
    // (a bridge over the opening stays)
    const open = within(s.hole, x, z) && insideRings(s.openings, x, z) && (top === undefined || top < (this.terrainAt(x, z) ?? top) + 1);
    const surface = open ? undefined : top;
    const floor = s.built!.floors.groundAt(x, z, y + REACH, y + REACH - s.box.minY + 1);
    if (surface !== undefined && surface <= y + REACH) return floor === undefined ? surface : Math.max(surface, floor);
    // (a wheel behind a wall, in the rock: as high as the others)
    return floor ?? (surface !== undefined && y < surface - BELOW ? y : top);
  }

  ceilingAt(x: number, z: number, y: number): number | undefined {
    const s = this.at(x, z);
    if (!s || y > s.garage.height) return undefined;
    this.ray.origin.set(x, y, z);
    this.ray.direction.set(0, 1, 0);
    return s.built!.floors.bvh.raycastFirst(this.ray, DoubleSide)?.point.y;
  }

  holds(x: number, y: number, z: number): boolean {
    const s = this.at(x, z);
    if (!s || y < s.box.minY) return false;
    // (the ground of the map sinks into a ramp that is really there)
    const top = within(s.hole, x, z) && insideRings(s.openings, x, z) ? s.garage.height - IN_HOLE : (this.terrainAt(x, z) ?? -Infinity) - BELOW;
    return y < top && s.built!.floors.groundAt(x, z, y + REACH, REACH + 4) !== undefined;
  }

  push(x: number, y: number, z: number, radius: number): { x: number; z: number } | undefined {
    const s = this.at(x, z);
    if (!s || y > s.garage.height + 5) return undefined;
    this.high.set(x, y + BODY, z);
    this.low.set(x, y + BODY - 0.01, z);
    return s.built!.walls.pushOut(this.low, this.high, radius);
  }

  keepOff(p: Vector3, distance: number): boolean {
    // (in a corner there are two walls)
    for (let i = 0; i < 4; i++) {
      const s = this.at(p.x, p.z);
      const away = s?.built!.walls.pushOut(this.low.copy(p), this.high.copy(p), distance);
      if (!away || Math.hypot(away.x, away.z) < 0.01) return true;
      p.x += away.x;
      p.z += away.z;
    }
    return false;
  }

  sight(from: Vector3, to: Vector3): number {
    const s = this.at(from.x, from.z);
    const length = from.distanceTo(to);
    if (!s || length < 1e-6) return 1;
    this.ray.origin.copy(from);
    this.ray.direction.subVectors(to, from).divideScalar(length);
    let first = length;
    for (const c of [s.built!.walls, s.built!.floors]) first = Math.min(first, c.bvh.raycastFirst(this.ray, DoubleSide, 0, first)?.distance ?? first);
    return first / length;
  }

  /** The rooms within r of (x, z) as boxes: no snow falls there. */
  insides(x: number, z: number, r: number): OpeningBox[] {
    return this.slots.filter((s) => s.built && within(s.box, x, z, r)).map((s) => this.roomOf(s));
  }

  /** One box around all floors, up to the highest ceiling. */
  private roomOf({ garage: g }: Slot): OpeningBox {
      const { toWorld } = frameOf(g, this.origin);
      const [first, last] = [g.floors[0]!, g.floors.at(-1)!];
      const b = boundsOf(g.floors.flatMap((f) => ringOf(f.outline)));
      const [cx, cz] = toWorld((b.minX + b.maxX) / 2, (b.minZ + b.maxZ) / 2);
      const [ux, uz] = toWorld((b.minX + b.maxX) / 2 + 1, (b.minZ + b.maxZ) / 2);
      return [cx, cz, ux - cx, uz - cz, (b.maxX - b.minX) / 2, (b.maxZ - b.minZ) / 2, g.height - last.depth, 0, 0.5, last.depth - first.depth + first.clear];
  }

  dispose(): void {
    for (const s of this.slots) {
      this.drop(s);
      s.material.dispose();
    }
    this.root.removeFromParent();
  }
}

/** `vtInRoom(p)`: whether a world point lies in the box around the rooms. */
const ROOM_GLSL = /* glsl */ `
uniform vec4 vtHoleRoom;
uniform vec4 vtHoleSize;
bool vtInRoom(vec3 at) {
  if (at.y > vtHoleSize.z) return false;
  vec2 q = at.xz - vtHoleRoom.xy;
  return abs(dot(q, vtHoleRoom.zw)) < vtHoleSize.x && abs(q.y * vtHoleRoom.z - q.x * vtHoleRoom.w) < vtHoleSize.y;
}`;

const HOLE_GLSL = /* glsl */ `
${ROOM_GLSL}
varying vec3 vtHoleP;
uniform vec4 vtHole[${MAX_EDGES}];
uniform int vtHoleN;
uniform vec4 vtHoleBox;
bool vtInHole(vec3 at) {
  vec2 p = at.xz;
  if (vtInRoom(at)) return true;
  if (p.x < vtHoleBox.x || p.y < vtHoleBox.y || p.x > vtHoleBox.z || p.y > vtHoleBox.w) return false;
  bool inside = false;
  for (int i = 0; i < ${MAX_EDGES}; i++) {
    if (i >= vtHoleN) break;
    vec4 e = vtHole[i];
    if ((e.y > p.y) != (e.w > p.y) && p.x < (e.z - e.x) * (p.y - e.y) / (e.w - e.y) + e.x) inside = !inside;
  }
  return inside;
}`;

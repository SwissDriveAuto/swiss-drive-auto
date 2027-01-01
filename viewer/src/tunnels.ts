/**
 * The road tunnels of a world package in the viewer:
 *
 * - **Portals:** the package's `yourmap-tunnels` files (manifest key
 *   `tunnels`), loaded once at start. Near the camera each open portal gets
 *   its collar and head wall (tunnel-mesh.ts), built per 1 km cell.
 * - **Tubes:** built from the tunnel lines of each road centreline tile as it
 *   is loaded (they stream with the road network around the player).
 * - **Terrain opening:** the terrain is a height field, so the hill covers
 *   every mouth. The terrain materials discard what lies in the opening boxes
 *   of the portals near the camera (the nearest MAX_BOXES, within
 *   OPEN_RADIUS, and only where the tube is loaded, so a hole never shows the
 *   sky), and the tubes behind a node where such an opening ends: one set of
 *   shared uniforms, updated each frame. With several cameras (two people at
 *   one screen) each has its own boxes, and `aim` sets those of the view that
 *   is drawn. The terrain's collision ignores the boxes of all of them, and no trees grow in them or in front
 *   of a head wall.
 * - **Collision** (a part named `tunnels`): the deck in the tubes and the
 *   collars is the ground; the walls, the arch and the head walls stop the
 *   walker, the car and the chase camera. Tubes that meet are one space
 *   (tunnel-joints.ts), for the picture and for the collision.
 */
import { Group, Vector4, type Material, type Mesh, type MeshBasicMaterial, type Vector3 } from 'three';
import { collarDeck, collarOf, collarSlab, insideOpening, MAX_OPEN, mergeMouths, OPENING_BELOW, portalLocal, portalPush, portalSection, TUNNELS_FORMAT, wingOf, type OpeningBox, type TunnelPortal, type TunnelsFile } from '../../tools/map/tunnels.ts';
import type { RoadLinesFile } from '../../tools/map/types.ts';
import type { CollisionWorld } from './collider.ts';
import { nearestEye, type Eye } from './eyes.ts';
import type { Extent, Level, RoadNetwork, Segment } from './roadnet.ts';
import type { NightUniforms } from './headlights.ts';
import { collarCover, goesOn, inCover, joinTubes, meet, openEnd, openingsAlong, pointAt, spacePush, type Cover, type Tube } from './tunnel-joints.ts';
import { portalSteps, tubeSteps, tunnelMaterial, tunnelMesh } from './tunnel-mesh.ts';
import { isFormat } from '../../tools/lib/format-id.ts';
import { t as tr } from './locale.ts';
import { still } from './still.ts';

/** Opening boxes the terrain shader tests at once. */
export const MAX_BOXES = 32;
/** Portals farther than this from the camera keep their hill closed, m. */
export const OPEN_RADIUS = 2000;
/** Collars and head walls are built within this distance of the camera (and dropped beyond 1.5 times it), m. */
const MOUTH_RADIUS = 2500;
/** Tubes nearer than this are built before the mouths, m. */
const NEAR_TUBES = 500;
const CELL = 1000;
/** The ground is looked for in the tubes within this distance of the camera, a stretch of this length at a time, m; so many stretches in an update, each again after so many updates. */
const GROUND_RADIUS = 1000;
const STRETCH = 60;
const LOOKS = 8;
const GROUND_AGE = 60;
/** Nothing grows this near to an opening in the ground, m. */
const ROOTS = 1;
/** A portal can keep obstacles away this far along either horizontal axis, m. */
export const PORTAL_BLOCK_REACH = 150;
/** A road over a tunnel carries a walker this far beside the openings too, m: the strip of ground between two bores is narrower than twice that. */
const BESIDE_OPENING = 1;
/** Whether two mouths open to the same side (not towards each other over a gap between two tunnels). */
const sideBySide = (p: TunnelPortal, q: TunnelPortal) => p.dx * q.dx + p.dz * q.dz > 0;
/** Tubes and mouths this near to a mouth can be one bore with it, m. */
const NEAR_MOUTH = 40;

/** Checks a parsed tunnels file. */
export function checkTunnels(json: unknown): TunnelsFile {
  const f = json as Partial<TunnelsFile> | null;
  if (!f || !isFormat(f.format, TUNNELS_FORMAT) || f.version !== 1 || !Array.isArray(f.portals)) throw new Error('tunnels: not a tunnels file');
  return f as TunnelsFile;
}

export interface TunnelUniforms {
  vtTunA: { value: Vector4[] };
  vtTunB: { value: Vector4[] };
  vtTunC: { value: Vector4[] };
  vtTunN: { value: number };
  vtTunBounds: { value: Vector4 };
}

/** `vtInOpening(p)`: whether a world point lies in one of the boxes of `openingUniforms`. */
export const OPENINGS_GLSL = /* glsl */ `
uniform vec4 vtTunA[${MAX_BOXES}];
uniform vec4 vtTunB[${MAX_BOXES}];
uniform vec4 vtTunC[${MAX_BOXES}];
uniform int vtTunN;
uniform vec4 vtTunBounds;
bool vtInOpening(vec3 p) {
  if (p.x < vtTunBounds.x || p.z < vtTunBounds.y || p.x > vtTunBounds.z || p.z > vtTunBounds.w) return false;
  for (int i = 0; i < ${MAX_BOXES}; i++) {
    if (i >= vtTunN) break;
    vec4 a = vtTunA[i];
    vec4 b = vtTunB[i];
    vec2 q = p.xz - a.xy;
    float al = dot(q, a.zw);
    if (abs(al) > b.x) continue;
    if (abs(q.y * a.z - q.x * a.w) > b.y) continue;
    float dy = p.y - (b.z + b.w * al);
    if (dy > -vtTunC[i].x && dy < vtTunC[i].y) return true;
  }
  return false;
}`;

/** Uniforms for `OPENINGS_GLSL`, without boxes. */
export const openingUniforms = (): TunnelUniforms => ({
  vtTunA: { value: Array.from({ length: MAX_BOXES }, () => new Vector4()) },
  vtTunB: { value: Array.from({ length: MAX_BOXES }, () => new Vector4()) },
  vtTunC: { value: Array.from({ length: MAX_BOXES }, () => new Vector4()) },
  vtTunN: { value: 0 },
  vtTunBounds: { value: new Vector4(1, 1, -1, -1) },
});

/** Writes `boxes` (at most MAX_BOXES) into the uniforms. */
export function setOpenings(u: TunnelUniforms, boxes: readonly OpeningBox[]): void {
  let x0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let z1 = -Infinity;
  boxes.forEach((b, i) => {
    u.vtTunA.value[i]!.set(b[0], b[1], b[2], b[3]);
    u.vtTunB.value[i]!.set(b[4], b[5], b[6], b[7]);
    u.vtTunC.value[i]!.set(b[8], b[9], 0, 0);
    const r = Math.hypot(b[4], b[5]);
    x0 = Math.min(x0, b[0] - r);
    z0 = Math.min(z0, b[1] - r);
    x1 = Math.max(x1, b[0] + r);
    z1 = Math.max(z1, b[1] + r);
  });
  u.vtTunN.value = boxes.length;
  u.vtTunBounds.value.set(x0, z0, x1, z1);
}

/** A box around several segments of a tube may be this much wider and higher than the tube, m (it ends in the walls and the rock). */
const BOX_SLACK = 0.3;

/** How far (x, z) is from the box seen from above, about, m (0 inside). */
export function boxDistance(b: OpeningBox, x: number, z: number): number {
  const along = Math.abs((x - b[0]) * b[2] + (z - b[1]) * b[3]) - b[4];
  const across = Math.abs((z - b[1]) * b[2] - (x - b[0]) * b[3]) - b[5];
  return Math.max(along, across, 0);
}

/** A mesh, and the work on the one that replaces it (the old one stays until then). */
interface Built {
  mesh?: Mesh;
  build?: ReturnType<typeof tubeSteps>;
}

interface Mouths extends Built {
  /** A tile beside them came or went: built again near the camera. */
  stale: boolean;
}

/** The tubes of a loaded centreline tile. */
interface Tile extends Built {
  tubes: Tube[];
  /** What lies past the tubes' ends that have neither a mouth nor another tube. */
  onward: Cover[];
  /** The tubes in stretches, and the openings where the ground runs through them though no mouth opens it. */
  stretches: { t: Tube; from: number; to: number; x: number; z: number; boxes: OpeningBox[]; age: number }[];
  /** The openings of the mouths near the tile. */
  open: OpeningBox[];
  /** Bounds of its tubes, world x/z. */
  box: Extent;
}

export class Tunnels {
  readonly root = new Group();
  private readonly network: RoadNetwork;
  private readonly material: MeshBasicMaterial;
  private portals: TunnelPortal[] = [];
  /** Portal indices per CELL m cell of their position. */
  private readonly grid = new Map<string, number[]>();
  private readonly tiles = new Map<string, Tile>();
  private readonly mouths = new Map<string, Mouths>();
  /** The opening boxes of each camera (the shader's). */
  private open: OpeningBox[][] = [];
  /** Those of all cameras (the collision's). */
  private active: readonly OpeningBox[] = [];
  readonly uniforms = openingUniforms();

  private readonly terrainAt: (x: number, z: number) => number | undefined;

  /**
   * `terrainAt` is the height of the terrain: it tells who is on the ground over a low tunnel from who is in it.
   * `night`: the night's light and the headlights (lighting.ts); without them it is day.
   */
  constructor(network: RoadNetwork, terrainAt: (x: number, z: number) => number | undefined = () => undefined, night?: NightUniforms) {
    this.material = tunnelMaterial(night);
    this.network = network;
    this.terrainAt = terrainAt;
    this.root.name = 'tunnels';
    still(this.root);
  }

  /** The portals of the given files (merged); files that fail are skipped. */
  setPortals(files: readonly TunnelsFile[]): void {
    this.portals = mergeMouths(files.flatMap((f) => f.portals));
    this.grid.clear();
    // mouths built from the old portals (a joined block's portal may merge with one shown): built again near the camera
    for (const m of this.mouths.values()) this.dropMesh(m);
    this.mouths.clear();
    this.portals.forEach((p, i) => {
      const k = this.key(Math.floor(p.x / CELL), Math.floor(p.z / CELL));
      const list = this.grid.get(k);
      if (list) list.push(i);
      else this.grid.set(k, [i]);
    });
    // the tubes next to a mouth depend on the portals: build the loaded ones again
    for (const t of this.tiles.values()) this.buildTile(t);
  }

  get portalCount(): number {
    return this.portals.length;
  }

  private key(cx: number, cz: number): string {
    return `${cx},${cz}`;
  }

  /** Portals whose cell lies within r of (x, z). */
  private near(x: number, z: number, r: number, fn: (p: TunnelPortal) => void): void {
    for (let cx = Math.floor((x - r) / CELL); cx <= Math.floor((x + r) / CELL); cx++)
      for (let cz = Math.floor((z - r) / CELL); cz <= Math.floor((z + r) / CELL); cz++) {
        const list = this.grid.get(this.key(cx, cz));
        if (!list) continue;
        for (const i of list) {
          const p = this.portals[i]!;
          if (Math.abs(p.x - x) <= r && Math.abs(p.z - z) <= r) fn(p);
        }
      }
  }

  // ---------------------------------------------------------------- tubes

  /** The tubes of a loaded road centreline tile. */
  addTile(id: string, file: RoadLinesFile): void {
    this.removeTile(id);
    const tubes = joinTubes(file.lines);
    if (!tubes.length) return;
    const boxes = tubes.map((t) => t.box);
    const tile: Tile = { tubes, onward: [], stretches: [], open: [], box: { minX: Math.min(...boxes.map((b) => b.minX)), maxX: Math.max(...boxes.map((b) => b.maxX)), minZ: Math.min(...boxes.map((b) => b.minZ)), maxZ: Math.max(...boxes.map((b) => b.maxZ)) } };
    this.tiles.set(id, tile);
    this.buildTile(tile);
    this.dropMouths(tile.box);
  }

  /** The tile's tubes, without the walls that the collar of a mouth encloses. */
  private buildTile(tile: Tile): void {
    const collars: Cover[] = [];
    const { minX, maxX, minZ, maxZ } = tile.box;
    for (const p of this.portals) if (!p.closed && p.x > minX - NEAR_MOUTH && p.x < maxX + NEAR_MOUTH && p.z > minZ - NEAR_MOUTH && p.z < maxZ + NEAR_MOUTH) collars.push(collarCover(p));
    tile.onward = tile.tubes.flatMap((t) => ([0, 1] as const).flatMap((k) => (goesOn(t, k, collars) ? [] : openEnd(t, k))));
    const boxes: OpeningBox[] = [];
    for (const p of this.portals) if (!p.closed && Math.abs(p.x - (minX + maxX) / 2) < (maxX - minX) / 2 + MAX_OPEN && Math.abs(p.z - (minZ + maxZ) / 2) < (maxZ - minZ) / 2 + MAX_OPEN) boxes.push(...p.openings);
    tile.open = boxes;
    tile.stretches = tile.tubes.flatMap((t) => {
      // (with what a joint adds past its nodes)
      const start = -t.past[0];
      const length = t.stations.at(-1)!.s - t.stations[0]!.s;
      const n = Math.ceil(length / STRETCH);
      const at = (i: number) => start + (i * length) / n;
      return Array.from({ length: n }, (_, i) => {
        const { x, z } = pointAt(t, 0, at(i + 0.5));
        return { t, from: at(i), to: at(i + 1), x, z, boxes: [], age: 0 };
      });
    });
    tile.build = tubeSteps(tile.tubes, collars);
  }

  /** Goes on with a mesh until `until` (performance.now), and shows it when it is done. */
  private work(part: Built, name: string, until: number): void {
    while (part.build && performance.now() < until) {
      const r = part.build.next();
      if (!r.done) continue;
      this.dropMesh(part);
      if (!r.value) return;
      part.mesh = tunnelMesh(r.value, this.material, name);
      this.root.add(part.mesh);
    }
  }

  removeTile(id: string): void {
    const tile = this.tiles.get(id);
    if (!tile) return;
    this.dropMesh(tile);
    this.tiles.delete(id);
    this.dropMouths(tile.box);
  }

  private dropMesh(part: Built): void {
    part.mesh?.removeFromParent();
    part.mesh?.geometry.dispose();
    delete part.mesh;
    delete part.build;
  }

  /** Mouths next to a tile that came or went are built again near the camera: their walls leave its tubes open. */
  private dropMouths(box: Extent): void {
    for (const [k, m] of this.mouths) {
      if (!this.grid.get(k)?.some((i) => {
        const p = this.portals[i]!;
        return p.x > box.minX - NEAR_MOUTH && p.x < box.maxX + NEAR_MOUTH && p.z > box.minZ - NEAR_MOUTH && p.z < box.maxZ + NEAR_MOUTH;
      })) continue;
      m.stale = true;
    }
  }

  /** The other bores at a mouth: the loaded tubes, and the collars of the mouths beside it. */
  private boresAt(p: TunnelPortal): Cover[] {
    const out: Cover[] = [];
    for (const { tubes, box } of this.tiles.values()) {
      if (p.x < box.minX - NEAR_MOUTH || p.x > box.maxX + NEAR_MOUTH || p.z < box.minZ - NEAR_MOUTH || p.z > box.maxZ + NEAR_MOUTH) continue;
      for (const t of tubes) if (t.stations.some((s, i) => Math.hypot(s.x - p.x, s.z - p.z) < NEAR_MOUTH + (t.stations[i + 1] ?? s).s - s.s)) out.push(t.cover);
    }
    return [...out, ...this.mouthsBeside(p).map((q) => collarCover(q))];
  }

  private mouthsBeside(p: TunnelPortal): TunnelPortal[] {
    const out: TunnelPortal[] = [];
    this.near(p.x, p.z, NEAR_MOUTH, (q) => {
      if (q !== p && !q.closed && Math.hypot(q.x - p.x, q.z - p.z) < NEAR_MOUTH) out.push(q);
    });
    return out;
  }

  // ---------------------------------------------------------------- per frame

  /** A tube or a mouth near the camera is still being built. */
  buildingNear = false;

  /** Chooses the openings and builds the tubes and the mouths near the cameras, for about `budgetMs` at a time; `aim` gives the shaders the openings of one of them. */
  update(eyes: readonly Eye[], budgetMs = Infinity): void {
    const until = performance.now() + budgetMs;
    // for each camera the boxes of the open portals whose tube is loaded, the nearest to it: a portal with many keeps its mouth, and the others theirs
    const open = eyes.map(({ x, z }) => {
      const boxes: { b: OpeningBox; d: number }[] = [];
      this.near(x, z, OPEN_RADIUS, (p) => {
        if (p.closed || !p.openings.length || Math.hypot(p.x - x, p.z - z) > OPEN_RADIUS) return;
        // the tube a little way in (a hole without it would show the sky)
        if (!this.network.tubeAt(p.x + p.dx * 2, p.z + p.dz * 2, p.y + p.grade * 2 + 1)) return;
        for (const b of p.openings) boxes.push({ b, d: boxDistance(b, x, z) });
      });
      return boxes;
    });
    // ... and wherever else the ground runs through a tube: behind a node, or in a valley that crosses the tunnel
    let looks = LOOKS;
    for (const { stretches, open: mouths, box } of this.tiles.values()) {
      if (!stretches.length || !eyes.some(({ x, z }) => meet(box, { minX: x, maxX: x, minZ: z, maxZ: z }, GROUND_RADIUS))) continue;
      for (const o of stretches) {
        if (nearestEye(eyes, o.x, o.z) > GROUND_RADIUS) continue;
        // (finer terrain may have come)
        if (o.age-- <= 0 && looks > 0) {
          looks--;
          o.boxes = openingsAlong(o.t, o.from, o.to, this.terrainAt, mouths);
          o.age = GROUND_AGE;
        }
        if (o.boxes.length)
          eyes.forEach(({ x, z }, i) => {
            if (Math.hypot(o.x - x, o.z - z) <= GROUND_RADIUS) for (const b of o.boxes) open[i]!.push({ b, d: boxDistance(b, x, z) });
          });
      }
    }
    this.open = open.map((boxes) => boxes.sort((a, b) => a.d - b.d).slice(0, MAX_BOXES).map((o) => o.b));
    this.active = this.open.length === 1 ? this.open[0]! : this.open.flat();
    // the tubes around the cameras first, then the mouths, then the tubes farther away
    const todo = [...this.tiles].flatMap(([id, tile]) => (tile.build ? { id, tile, far: Math.min(...eyes.map(({ x, z }) => Math.max(tile.box.minX - x, x - tile.box.maxX, tile.box.minZ - z, z - tile.box.maxZ, 0))) } : [])).sort((a, b) => a.far - b.far);
    for (const { id, tile, far } of todo) if (far < NEAR_TUBES) this.work(tile, `tunnels/${id}`, until);
    this.updateMouths(eyes, until);
    for (const { id, tile } of todo) this.work(tile, `tunnels/${id}`, until);
    this.buildingNear = todo.some(({ tile, far }) => tile.build && far < NEAR_TUBES) || [...this.mouths].some(([k, m]) => (m.stale || m.build) && this.grid.get(k)?.some((i) => nearestEye(eyes, this.portals[i]!.x, this.portals[i]!.z) < NEAR_TUBES));
  }

  /** The view of the camera at this place in the list of the last `update` is drawn next: the shaders open the ground for it. */
  aim(view: number): void {
    setOpenings(this.uniforms, this.open[view] ?? []);
  }

  private updateMouths(eyes: readonly Eye[], until: number): void {
    const want = new Set<string>();
    for (const { x, z } of eyes) for (let cx = Math.floor((x - MOUTH_RADIUS) / CELL); cx <= Math.floor((x + MOUTH_RADIUS) / CELL); cx++)
      for (let cz = Math.floor((z - MOUTH_RADIUS) / CELL); cz <= Math.floor((z + MOUTH_RADIUS) / CELL); cz++) {
        const k = this.key(cx, cz);
        if (!this.grid.has(k) || want.has(k)) continue;
        want.add(k);
        let m = this.mouths.get(k);
        if (!m) this.mouths.set(k, (m = { stale: true }));
        if (m.stale && performance.now() < until) {
          m.stale = false;
          const portals = this.grid.get(k)!.map((i) => this.portals[i]!);
          m.build = portalSteps(
            portals,
            (p) => this.boresAt(p),
            (p) => this.mouthsBeside(p).filter((q) => sideBySide(p, q)).map((q) => collarCover(q, true)),
          );
        }
        this.work(m, `tunnels/portals/${k}`, until);
      }
    for (const [k, m] of this.mouths) {
      const [cx, cz] = k.split(',').map(Number) as [number, number];
      const far = eyes.every(({ x, z }) => Math.max(Math.abs((cx + 0.5) * CELL - x), Math.abs((cz + 0.5) * CELL - z)) > MOUTH_RADIUS * 1.5);
      if (want.has(k) || !far) continue;
      this.dropMesh(m);
      this.mouths.delete(k);
    }
  }

  // ---------------------------------------------------------------- terrain

  /** Makes a terrain material discard what lies in the open portals' boxes (call before the material is copied for the lighting). */
  patch(material: Material): void {
    const previous = material.onBeforeCompile;
    const previousKey = material.customProgramCacheKey;
    const uniforms = this.uniforms;
    material.onBeforeCompile = (shader, renderer) => {
      previous.call(material, shader, renderer);
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vtTunP;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvtTunP = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vtTunP;${OPENINGS_GLSL}`).replace('void main() {', 'void main() {\n  if (vtInOpening(vtTunP)) discard;');
    };
    material.customProgramCacheKey = () => `${previousKey.call(material)}|vt-tunnel-open`;
    material.needsUpdate = true;
  }

  /** Whether the terrain at (x, h, z) is not drawn (it lies in an open portal's box): it does not collide either. */
  hidesTerrain(x: number, h: number, z: number): boolean {
    for (const b of this.active) if (insideOpening(b, x, h, z)) return true;
    return false;
  }

  /** The road that passes over an open portal at (x, z), for a walker at about height y: it is drawn there without the terrain under it (between the openings of two bores over terrain that can lie lower). */
  private roadOver(x: number, y: number, z: number): number | undefined {
    for (const beside of [0, BESIDE_OPENING])
      for (const b of this.active) {
        const deck = b[6] + b[7] * ((x - b[0]) * b[2] + (z - b[1]) * b[3]);
        const road = insideOpening(b, x, deck, z, beside) ? this.network.roadOverTunnel(x, z, y, this.terrainAt(x, z), deck) : undefined;
        if (road !== undefined) return road;
      }
    return undefined;
  }

  /**
   * The inside of the tubes and collars within r of (x, z), as boxes, the
   * nearest first: where no snow falls.
   */
  insides(x: number, z: number, r: number): OpeningBox[] {
    const segments: Segment[] = [];
    this.network.forEachTube(x, z, r, (s) => void (s.length > 1e-6 && segments.push(s)));
    const boxes = this.tubeBoxes(segments);
    this.near(x, z, r + 30, (p) => {
      if (p.closed) return;
      const sec = portalSection(p);
      const mid = ((p.reach ?? 0) + 0.5 - collarOf(p)) / 2;
      boxes.push([p.x + p.dx * mid, p.z + p.dz * mid, p.dx, p.dz, mid + collarOf(p), sec.halfWidth, p.y + p.grade * mid, p.grade, OPENING_BELOW, sec.height]);
    });
    return boxes
      .map((box) => ({ box, d: boxDistance(box, x, z) }))
      .filter((f) => f.d <= r)
      .sort((a, b) => a.d - b.d)
      .map((f) => f.box);
  }

  /** The tubes of `segments` as boxes: neighbours on a line share one as long as it stays within BOX_SLACK of their tube. */
  private tubeBoxes(segments: Segment[]): OpeningBox[] {
    segments.sort((a, b) => a.line - b.line || a.s0 - b.s0);
    const boxes: OpeningBox[] = [];
    let run: Segment[] = [];
    let box: OpeningBox | undefined;
    for (const s of segments) {
      const last = run[run.length - 1];
      if (last && last.line === s.line && last.bx === s.ax && last.bz === s.az) {
        const longer = this.tubeBox([...run, s]);
        if (longer) {
          run.push(s);
          box = longer;
          continue;
        }
      }
      if (box) boxes.push(box);
      run = [s];
      box = this.tubeBox(run);
    }
    if (box) boxes.push(box);
    return boxes;
  }

  /**
   * One box around the tube of consecutive segments, along the line between
   * their ends; undefined when the tube bends or its deck curves too much for
   * one (never for a single segment). It holds the walls' mitred corners, so
   * nothing is left open on the outside of a bend; on the inside the box then
   * reaches into the next segment's tube.
   */
  private tubeBox(run: readonly Segment[]): OpeningBox | undefined {
    const first = run[0]!;
    const last = run[run.length - 1]!;
    const sec = first.tunnel!.section;
    const chord = Math.hypot(last.bx - first.ax, last.bz - first.az);
    if (chord < 1e-6) return undefined;
    const dx = (last.bx - first.ax) / chord;
    const dz = (last.bz - first.az) / chord;
    const y0 = this.network.heightOn(first, 0);
    const grade = (this.network.heightOn(last, 1) - y0) / chord;
    // (a little longer than the line: no gap where lines meet without a mitre)
    let a0 = -0.5;
    let a1 = chord + 0.5;
    let wide = sec.halfWidth;
    let off = 0;
    for (const s of run) {
      if (s.tunnel!.section.halfWidth !== sec.halfWidth || s.tunnel!.section.height !== sec.height) return undefined;
      for (const [x, z, m, t] of [[s.ax, s.az, s.ma, 0], [s.bx, s.bz, s.mb, 1]] as const) {
        const a = (x - first.ax) * dx + (z - first.az) * dz;
        const u = (z - first.az) * dx - (x - first.ax) * dz;
        const da = Math.abs(m[0] * dx + m[1] * dz) * sec.halfWidth;
        a0 = Math.min(a0, a - da);
        a1 = Math.max(a1, a + da);
        wide = Math.max(wide, Math.abs(u) + Math.abs(m[1] * dx - m[0] * dz) * sec.halfWidth);
        off = Math.max(off, Math.abs(this.network.heightOn(s, t) - (y0 + grade * a)));
      }
    }
    if (run.length > 1 && (wide > sec.halfWidth + BOX_SLACK || off > BOX_SLACK)) return undefined;
    const mid = (a0 + a1) / 2;
    return [first.ax + dx * mid, first.az + dz * mid, dx, dz, (a1 - a0) / 2, wide, y0 + grade * mid, grade, OPENING_BELOW, sec.height + off];
  }

  /** Whether no tree may grow at (x, z): in a portal's opening or in front of its head wall. */
  blocked(x: number, z: number): boolean {
    // where the ground runs through a bore (most places are far from any, and need no height)
    let ground = this.network.tubesNear(x, z) ? this.terrainAt(x, z) : undefined;
    let hit = ground !== undefined && !!this.network.tubeAt(x, z, ground);
    this.near(x, z, PORTAL_BLOCK_REACH, (p) => {
      if (hit || p.closed) return;
      const { a, u } = portalLocal(p, x, z);
      const hw = portalSection(p).halfWidth;
      if (a >= -collarOf(p) - 6 && a <= p.open + 2 && Math.abs(u) <= hw + wingOf(p) + 2) hit = true;
      // the opening of a tunnel that bends goes on beside that strip
      else if (p.openings.length) {
        const y = (ground ??= this.terrainAt(x, z));
        hit = y !== undefined && p.openings.some((b) => insideOpening([b[0], b[1], b[2], b[3], b[4] + ROOTS, b[5] + ROOTS, b[6], b[7], b[8], b[9]], x, y, z));
      }
    });
    return hit;
  }

  /** Where trees planted before a road tile was there may stand in its tubes: for each tube its bounds, and whether a tree there is `blocked`. */
  growth(id: string): { box: Extent; blocked: (x: number, z: number) => boolean }[] {
    return (this.tiles.get(id)?.tubes ?? []).map((t) => ({ box: t.box, blocked: (x, z) => !!t.cover(x, z) && this.blocked(x, z) }));
  }

  /** The same for the mouths of a file set after them. */
  growthAt(file: TunnelsFile): { box: Extent; blocked: (x: number, z: number) => boolean }[] {
    return file.portals
      .filter((p) => !p.closed)
      .map((p) => {
        const r = Math.min(PORTAL_BLOCK_REACH, p.open + portalSection(p).halfWidth + wingOf(p) + 10);
        return { box: { minX: p.x - r, maxX: p.x + r, minZ: p.z - r, maxZ: p.z + r }, blocked: (x, z) => this.blocked(x, z) };
      });
  }

  // ---------------------------------------------------------------- collision and names

  /** The collision part: decks in the tubes and collars, walls, arches and head walls. */
  collision(): CollisionWorld {
    return {
      groundAt: (x, z, fromY, depth) => {
        let best: number | undefined;
        const take = (g: number | undefined) => {
          if (g !== undefined && g <= fromY && g >= fromY - depth && (best === undefined || g > best)) best = g;
        };
        take(this.network.tubeAt(x, z, fromY, depth)?.deck);
        this.near(x, z, 100, (p) => {
          take(collarDeck(p, x, z));
          take(collarSlab(p, x, z, fromY));
        });
        take(this.network.slabAt(x, z, fromY, true));
        take(this.roadOver(x, fromY, z));
        return best;
      },
      pushOut: (bottom: Vector3, top: Vector3, radius: number, includeVertical = false) => {
        const x = (bottom.x + top.x) / 2;
        const z = (bottom.z + top.z) / 2;
        const lo = Math.min(bottom.y, top.y);
        const hi = Math.max(bottom.y, top.y);
        // a head that comes up to a flat roof (a jump, standing up)
        if (includeVertical) {
          const roof = Math.max(this.network.flatRoofAt(x, z, lo) ?? -Infinity, this.flatCollar(x, z, lo)?.roof ?? -Infinity);
          if (roof > lo - radius && roof < hi + radius) return { x: 0, z: 0 };
        }
        // the walls stand in the ground under who is on a road over the tunnel
        const over = (deck: number, roadOnly: boolean) => this.network.coversTunnel(x, z, lo, this.terrainAt(x, z), deck, roadOnly);
        const portals: TunnelPortal[] = [];
        this.near(x, z, 100, (p) => void (!p.closed && portals.push(p)));
        // in the tubes and collars, which are one space: held by the walls around all of it
        const rooms: Cover[] = [];
        const onward: Cover[] = [];
        const here = { minX: x, maxX: x, minZ: z, maxZ: z };
        for (const { tubes, onward: ends, box } of this.tiles.values()) {
          if (!meet(box, here, radius)) continue;
          for (const t of tubes) if (meet(t.box, here, radius)) rooms.push(t.cover);
          onward.push(...ends);
        }
        const ways = portals.filter((p) => Math.hypot(p.x - x, p.z - z) < NEAR_MOUTH).map((p) => ({ p, way: collarCover(p, true) }));
        for (const { p } of ways) rooms.push(collarCover(p));
        const free = (px: number, pz: number) => ways.some(({ way }) => inCover(way, px, pz, lo, radius)) || onward.some((o) => !!o(px, pz));
        const held = rooms.length ? spacePush(rooms, x, z, lo, hi, radius, free) : 'outside';
        if (held !== 'outside') return held && !over(held.deck, false) ? { x: held.x, z: held.z } : undefined;
        // beside them, or in front of a mouth
        const larger = (a: { x: number; z: number } | undefined, b: { x: number; z: number } | undefined) => (!a || (b && Math.hypot(b.x, b.z) > Math.hypot(a.x, a.z)) ? b : a);
        // the way into a mouth is free of what belongs to the mouths beside it
        const into = ways.filter(({ way }) => inCover(way, x, z, lo, radius)).map(({ p }) => p);
        const wall = into.length ? undefined : this.network.tunnelPush(x, z, lo, hi, radius);
        // (a box may stand out of the ground beside it: its wall stops who is not over the concrete, but nobody on a road over it)
        const above = wall && (wall.slab === undefined || lo - radius >= wall.slab ? over(wall.deck, false) : over(wall.deck, true));
        let push = wall && !above ? { x: wall.x, z: wall.z } : undefined;
        for (const p of portals) {
          if (!into.includes(p) && into.some((q) => sideBySide(p, q))) continue;
          const q = portalPush(p, x, z, lo, hi, radius);
          if (q && !over(portalLocal(p, x, z).deck, true)) push = larger(push, q);
        }
        return push;
      },
    };
  }

  /** The deck and the flat roof of a low tunnel's collar around (x, z), for something at height y over that deck. */
  private flatCollar(x: number, z: number, y: number): { deck: number; roof: number } | undefined {
    let best: { deck: number; roof: number } | undefined;
    this.near(x, z, 100, (p) => {
      const deck = p.roof === undefined ? undefined : collarDeck(p, x, z);
      if (deck !== undefined && y > deck - 0.6 && (!best || deck + p.roof! > best.roof)) best = { deck, roof: deck + p.roof! };
    });
    return best;
  }

  /** The flat roof over a vehicle in a mouth's collar, where the tunnel's line has not started yet; undefined for one on the open level or on a road over it. */
  collarRoofAt(x: number, z: number, y: number, level: Level | undefined): number | undefined {
    const c = level === 'open' ? undefined : this.flatCollar(x, z, y);
    return c && y < c.roof && !this.network.coversTunnel(x, z, y, this.terrainAt(x, z), c.deck, true) ? c.roof : undefined;
  }

  /** The name of the tunnel at (x, y, z) ("Tunnel" in the player's language when it has none), or undefined outside one. */
  nameAt(x: number, y: number, z: number): string | undefined {
    const t = this.network.tunnelAt(x, z, y, this.terrainAt(x, z), undefined, undefined, true);
    return t ? (t.segment.tunnel?.name ?? tr('world.tunnel.unnamed')) : undefined;
  }

  stats(): string {
    return `tunnels: ${this.portals.length} portals, ${this.active.length} boxes open, ${this.tiles.size} tube tiles, ${this.mouths.size} mouth cells`;
  }

  dispose(): void {
    for (const id of [...this.tiles.keys()]) this.removeTile(id);
    for (const m of this.mouths.values()) m.mesh?.geometry.dispose();
    this.mouths.clear();
    this.material.dispose();
  }
}


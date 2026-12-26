/**
 * The vines of the mapped vineyards near the camera, in the game look (the setting `grassDetail`; tools/map/README.md,
 * "Vineyards").
 *
 * - **Where:** the land cover says which ground is a vineyard and how its rows run (ground-format.ts). A row is a line of
 *   the national grid, cut into pieces of `VINE_PIECE` m that also begin at fixed places, so nothing changes at the edge of
 *   a cell, a tile or a block. `plantCell` plants a square of `CELL` m; a piece belongs to the cell its middle lies in.
 *   Nothing stands near a road, a path or a building (the clearance plane), nor on a pitch, a playground or a placed
 *   object (`blocked`).
 * - **On the drawn ground:** the height is that of the terrain tile that is drawn at that moment; when another level is
 *   drawn there, the vines of the cell are set on it again.
 * - **Near and far:** beyond `reach` the ground itself shows the rows as bands (vine-rows.ts, used by
 *   ground-material.ts). There the vines sink into the ground, and by the same share the bands rise to their height:
 *   they show as much of a row as its wall of leaves would hide from the eye. Bands finer than a pixel become their mean.
 * - **Cost:** a mesh per cell, so what is behind the camera is not drawn; no shadows are cast, the bands darken the ground
 *   where the shadow of a row lies.
 */
import { DoubleSide, DynamicDrawUsage, Group, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute, Mesh, MeshLambertMaterial, Sphere, Vector3, type BufferGeometry, type Material, type Texture } from 'three';
import { clearanceAt, DIRECTIONS, ROW_SPACING, rowAt, type GroundTile } from '../../tools/map/world/ground-format.ts';
import type { Detail, Quality } from './graphics.ts';
import { SNOW_GLSL } from './ground-material.ts';
import { hash } from './procedural.ts';
import type { Point3Like } from './tiles.ts';
import { leafTexture, twigTexture } from './trees.ts';
import { VINE_COLOURS, VINE_FOOT, VINE_PIECE, VINE_TOP, vinePiece } from './vine-model.ts';
import { f, rowsOf, SINK_GLSL, vec3, type Origin } from './vine-rows.ts';

/** How far the vines stand, m, by detail level (`detailLevel`). */
export const VINE_REACH: Record<Quality, number> = { lowest: 40, low: 60, medium: 120, high: 200 };
/** Lowest quality has only the bands, unless the player chooses a level. */
export const VINES_BY_QUALITY: Partial<Record<Quality, Detail>> = { lowest: 'off' };
/** Side of a cell, m. */
export const CELL = 40;
/** The posts, the stems and the single leaves are drawn this far, m. */
const CLOSE = 30;
/** A vine keeps this far from what the clearance plane knows, m. */
const ROOM = 0.9;
/** Shorter pieces are left out, m. */
const SHORTEST = 1;
const SHAPE = ['position', 'normal', 'uv', 'vtPart'] as const;
/** Time for planting per frame, ms. */
const BUDGET = 1.5;

export interface Box {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}
/** A finest tile's land cover and the square it covers. */
export interface VineTile {
  ground: GroundTile;
  box: Box;
}

/** The pieces of the rows in a cell: per piece its start (x, z), its way to its end (dx, dz) and a seed. */
export function plantCell(cell: Box, tiles: readonly VineTile[], origin: Origin, blocked: (x: number, z: number) => boolean = () => false): Float32Array {
  const directions = new Set<number>();
  for (const { ground: g, box } of tiles) {
    if (!g.vines) continue;
    const side = (box.maxX - box.minX) / g.size;
    const range = (from: number, to: number, start: number): [number, number] => [Math.max(0, Math.floor((from - start) / side)), Math.min(g.size - 1, Math.floor((to - start) / side))];
    const [c0, c1] = range(cell.minX - VINE_PIECE, cell.maxX + VINE_PIECE, box.minX);
    const [r0, r1] = range(cell.minZ - VINE_PIECE, cell.maxZ + VINE_PIECE, box.minZ);
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) if (g.vines[r * g.size + c]) directions.add(g.vines[g.size * (g.size + r) + c]!);
  }
  const out: number[] = [];
  if (!directions.size) return new Float32Array();
  const planted = (x: number, z: number, direction: number): boolean => {
    const t = tiles.find(({ box: b }) => x >= b.minX && x < b.maxX && z >= b.minZ && z < b.maxZ);
    const v = t?.ground.vines;
    if (!t || !v) return false;
    const n = t.ground.size;
    const [u, w] = [(x - t.box.minX) / (t.box.maxX - t.box.minX), (z - t.box.minZ) / (t.box.maxZ - t.box.minZ)];
    // the share between the pixels' middles, as the shader reads it, and the direction of the pixel itself
    const at = (c: number, r: number): number => v[Math.min(n - 1, Math.max(0, r)) * n + Math.min(n - 1, Math.max(0, c))]!;
    const [fx, fy] = [u * n - 0.5, w * n - 0.5];
    const [c, r] = [Math.floor(fx), Math.floor(fy)];
    const [s, q] = [fx - c, fy - r];
    if ((at(c, r) * (1 - s) + at(c + 1, r) * s) * (1 - q) + (at(c, r + 1) * (1 - s) + at(c + 1, r + 1) * s) * q < 128) return false;
    if (rowsOf(t.ground, Math.floor(u * n), Math.floor(w * n)) !== direction) return false;
    return Math.min(clearanceAt(t.ground, u, w, 0) ?? ROOM, clearanceAt(t.ground, u, w, 1) ?? ROOM) >= ROOM && !blocked(x, z);
  };
  for (const direction of [...directions].sort((a, b) => a - b)) {
    const a = (direction * Math.PI) / DIRECTIONS;
    const [ce, cn] = [Math.cos(a), Math.sin(a)];
    const corners = [[cell.minX, cell.minZ], [cell.maxX, cell.minZ], [cell.minX, cell.maxZ], [cell.maxX, cell.maxZ]].map(([x, z]) => [origin.e0 + x!, origin.n0 - z!] as const);
    const across = corners.map(([e, n]) => rowAt(direction, e, n));
    const along = corners.map(([e, n]) => (e * ce + n * cn) / VINE_PIECE);
    for (let row = Math.ceil(Math.min(...across)); row <= Math.max(...across); row++)
      for (let k = Math.floor(Math.min(...along)); k <= Math.max(...along); k++) {
        // the place `s` m along the row
        const place = (s: number): [number, number] => [s * ce - row * ROW_SPACING * cn - origin.e0, origin.n0 - s * cn - row * ROW_SPACING * ce];
        const [mx, mz] = place((k + 0.5) * VINE_PIECE);
        if (mx < cell.minX || mx >= cell.maxX || mz < cell.minZ || mz >= cell.maxZ) continue;
        let [from, to, start] = [0, 0, -1];
        for (let i = 0; i <= VINE_PIECE; i++) {
          const ok = i < VINE_PIECE && planted(...place(k * VINE_PIECE + i + 0.5), direction);
          if (ok && start < 0) start = i;
          else if (!ok && start >= 0) {
            if (i - start > to - from) [from, to] = [start, i];
            start = -1;
          }
        }
        if (to - from < SHORTEST) continue;
        const [x0, z0] = place(k * VINE_PIECE + from);
        const [x1, z1] = place(k * VINE_PIECE + to);
        out.push(x0, z0, x1 - x0, z1 - z0, hash(k & 0xffff, row & 0xffff, 1301));
      }
  }
  return new Float32Array(out);
}

const VERTEX_HEAD = /* glsl */ `
attribute vec2 vtPart;
attribute vec4 vtFrom;
attribute vec4 vtTo;
uniform float vtVineReach;
uniform float vtTime;
uniform float vtSnow;
uniform float vtBare;
varying vec4 vtVine;
varying vec3 vtVineAt;
varying vec2 vtVineUv;
${SINK_GLSL}`;

const VERTEX_NORMAL = /* glsl */ `
  vec3 vtRow = normalize(vec3(vtTo.x, 0.0, vtTo.z));
  vec3 vtAcross = vec3(-vtRow.z, 0.0, vtRow.x);
  objectNormal = normalize(vtAcross * objectNormal.z * 0.7 + vec3(0.0, max(objectNormal.y, 0.0) + 0.6, 0.0) + vtRow * objectNormal.x);`;

const VERTEX_BODY = /* glsl */ `
  {
    vec3 at = vtFrom.xyz + vtTo.xyz * position.x;
    float dist = distance(at, cameraPosition);
    float up = vtVineSink(dist, vtVineReach);
    float near = vtPart.y * smoothstep(${f(CLOSE)}, ${f(CLOSE * 0.6)}, dist);
    bool leaves = vtPart.x < 0.5;
    vec3 p = vec3(0.0, position.y, position.z);
    if (leaves) {
      // no two metres of a row are alike; the end of a piece is the start of the next
      float k = sin(at.x * 1.7 + at.z * 2.3) + sin(at.x * 0.61 - at.z * 0.83);
      p.y += (p.y - ${f(VINE_FOOT)}) * 0.09 * k;
      p.z *= 1.0 + 0.16 * sin(at.x * 2.9 - at.z * 1.9);
      // without leaves only the canes are left
      p.z *= mix(1.0, 0.4, vtBare);
      p.y = mix(p.y, ${f(VINE_FOOT)} + (p.y - ${f(VINE_FOOT)}) * 0.8, vtBare);
      p.z += 0.03 * sin(vtTime * 1.9 + at.x * 0.7 + at.z * 0.5) * (p.y - ${f(VINE_FOOT)}) * (1.0 - vtBare);
    }
    // what is only drawn close by draws back into the wall, or into the ground
    if (vtPart.y > 0.5) p = leaves ? mix(vec3(0.0, p.y, 0.0), p, near * mix(1.0, 0.3, vtBare)) : p * near;
    p.y *= up;
    transformed = at + vtAcross * p.z + vec3(0.0, p.y - 0.12 * (1.0 - up), 0.0);
    if (vtPart.y > 0.5 && near <= 0.0) transformed = at - vec3(0.0, 1.0, 0.0);
    vtVine = vec4(vtPart.x, clamp((position.y - ${f(VINE_FOOT)}) / ${f(VINE_TOP - VINE_FOOT)}, 0.0, 1.0), vtFrom.w, vtPart.y);
    vtVineUv = uv;
    vtVineAt = vec3(dot(at, vtRow) , transformed.y, dist);
  }`;

const FRAGMENT_HEAD = /* glsl */ `
varying vec4 vtVine;
varying vec3 vtVineAt;
varying vec2 vtVineUv;
uniform sampler2D vtLeafTex;
uniform sampler2D vtTwigTex;
uniform float vtBare;`;

const FRAGMENT_COLOR = /* glsl */ `
  {
    vec4 twig = texture2D(vtTwigTex, vtVineUv);
    float grain = texture2D(vtLeafTex, vec2(vtVineAt.x, vtVineAt.y) * 0.34 + vtVine.z).r;
    bool card = vtVine.w > 0.5;
    bool leaves = vtVine.x < 0.5;
    if (leaves && card && twig.a < 0.5) discard;
    float close = 1.0 - smoothstep(50.0, 120.0, vtVineAt.z);
    // the wall of leaves has a ragged top
    if (leaves && !card && grain < 0.5 * smoothstep(0.62, 1.0, vtVine.y) * smoothstep(90.0, 50.0, vtVineAt.z)) discard;
    // without leaves there are upright canes on two wires, and one sees between them
    float canes = 0.0;
    if (vtBare > 0.5) {
      canes = texture2D(vtLeafTex, vec2(vtVineAt.x * 1.3 + vtVineAt.y * 0.12, vtVineAt.y * 0.09 + vtVine.z)).r;
      float wire = min(abs(vtVine.y - 0.12), abs(vtVine.y - 0.62));
      if (leaves && (card || (canes < 0.56 * smoothstep(75.0, 30.0, vtVineAt.z) && wire > 0.025))) discard;
      grain = canes;
    }
    float light = mix(1.0, card ? 0.5 + 1.0 * twig.r : 0.4 + 1.35 * grain, close);
    vec3 leaf = ${vec3(VINE_COLOURS.leaves)} * light * mix(0.72, 1.2, vtVine.y) * (0.88 + 0.24 * vtVine.z);
    // (too far to see between them: what lies behind is a part of their colour)
    vec3 cane = mix(${vec3(VINE_COLOURS.bare)} * light, mix(vec3(0.1, 0.11, 0.05), ${SNOW_GLSL}, vtSnow * 0.85), 0.4 * smoothstep(20.0, 60.0, vtVineAt.z));
    vec3 col = leaves ? mix(leaf, cane, vtBare) : vtVine.x < 1.5 ? ${vec3(VINE_COLOURS.wood)} : ${vec3(VINE_COLOURS.post)};
    float white = vtSnow * smoothstep(0.75, 1.0, vtVine.y) * mix(0.75, 0.55, vtBare);
    diffuseColor.rgb = mix(col, ${SNOW_GLSL}, white);
  }`;

export interface VineSource {
  /** The finest land cover over a square; undefined while a part of it is not loaded. */
  tiles: (box: Box) => VineTile[] | undefined;
  /** The terrain that is drawn there. */
  drawn: (box: Box) => readonly { id: string; heights: { at(x: number, z: number): number | undefined } }[];
  blocked: (x: number, z: number) => boolean;
  /** Changes when `tiles`, `drawn` or `blocked` may answer something else. */
  version: () => string;
  /** Counts the changes of `blocked`. */
  blockedVersion: () => number;
  origin: Origin;
}

interface Cell {
  box: Box;
  /** The version of the source in which it was last looked at. */
  seen: string;
  pieces: Float32Array;
  /** What it was planted from (nothing yet while its land cover is not loaded) and what it stands on. */
  tiles?: readonly GroundTile[];
  blocked: number;
  ground: string;
  buffer?: InstancedInterleavedBuffer;
  close?: InstancedBufferGeometry;
  far?: InstancedBufferGeometry;
  mesh?: Mesh<InstancedBufferGeometry, MeshLambertMaterial>;
}

/** The distance in plan from the nearest camera to a square, m. */
const nearestSquare = (b: Box, eyes: readonly Point3Like[]): number => eyes.reduce((d, eye) => Math.min(d, Math.hypot(Math.max(b.minX - eye.x, 0, eye.x - b.maxX), Math.max(b.minZ - eye.z, 0, eye.z - b.maxZ))), Infinity);

export class Vines {
  readonly group = new Group();
  /** Shared with the ground: how far the vines stand now, m (0: only the bands). */
  readonly reach = { value: 0 };
  private readonly cells = new Map<string, Cell>();
  private readonly shapes = { close: vinePiece(true), far: vinePiece(false) };
  private readonly material: MeshLambertMaterial;
  private readonly uniforms: { vtVineReach: { value: number }; vtLeafTex: { value: Texture }; vtTwigTex: { value: Texture }; vtBare: { value: number } };
  private waiting = false;

  /** `fade`: patches the material like the rest of the world (lighting.ts; it also brings the time and the snow). `bare`: 1 in winter, shared with the ground. */
  constructor(bare: { value: number }, fade?: (m: Material) => void) {
    this.uniforms = { vtVineReach: this.reach, vtLeafTex: { value: leafTexture() }, vtTwigTex: { value: twigTexture() }, vtBare: bare };
    const m = new MeshLambertMaterial({ color: 0xffffff, side: DoubleSide });
    m.name = 'vines';
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>${VERTEX_HEAD}`)
        .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>${VERTEX_NORMAL}`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>${VERTEX_BODY}`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>${FRAGMENT_HEAD}`)
        .replace('#include <color_fragment>', `#include <color_fragment>${FRAGMENT_COLOR}`)
        // both faces take the light of the side they stand on
        .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n  normal = normalize(vNormal);');
    };
    m.customProgramCacheKey = () => 'vt-vines';
    fade?.(m);
    this.material = m;
    this.group.name = 'vines';
  }

  /** The pieces that stand now, the cells that wait for their ground, and whether every cell in reach is planted (tests, diagnostics). */
  get count(): { pieces: number; cells: number; waiting: boolean } {
    let [pieces, cells] = [0, 0];
    for (const c of this.cells.values())
      if (c.mesh?.visible) {
        pieces += c.pieces.length / 5;
        cells++;
      }
    return { pieces, cells, waiting: this.waiting };
  }

  update(eyes: readonly Point3Like[], level: Detail, src: VineSource, budgetMs = BUDGET): void {
    const reach = level === 'off' ? 0 : VINE_REACH[level];
    this.reach.value = reach;
    if (!reach) {
      this.waiting = false;
      if (this.cells.size) this.clear();
      return;
    }
    const version = src.version();
    const wanted: { key: string; box: Box; d: number }[] = [];
    const keep = new Set<string>();
    const r = Math.ceil(reach / CELL);
    for (const eye of eyes) {
      const [ci, cj] = [Math.floor(eye.x / CELL), Math.floor(eye.z / CELL)];
      for (let j = cj - r; j <= cj + r; j++)
        for (let i = ci - r; i <= ci + r; i++) {
          const key = `${i},${j}`;
          if (keep.has(key)) continue;
          const box = { minX: i * CELL, maxX: (i + 1) * CELL, minZ: j * CELL, maxZ: (j + 1) * CELL };
          const d = nearestSquare(box, eyes);
          if (d >= reach) continue;
          wanted.push({ key, box, d });
          keep.add(key);
        }
    }
    wanted.sort((a, b) => a.d - b.d);
    for (const [key, c] of this.cells) {
      if (keep.has(key)) continue;
      this.drop(c);
      this.cells.delete(key);
    }
    const t0 = performance.now();
    this.waiting = false;
    for (const w of wanted) {
      let c = this.cells.get(w.key);
      if (c?.seen !== version) {
        if (performance.now() - t0 > budgetMs) this.waiting = true;
        else {
          if (!c) this.cells.set(w.key, (c = { box: w.box, seen: '', pieces: new Float32Array(), blocked: 0, ground: '' }));
          c.seen = version;
          this.plant(c, src);
        }
      }
      if (!c?.mesh) continue;
      // (the bounds of the cell say how far away it is, also from above)
      const s = c.mesh.geometry.boundingSphere!;
      const away = eyes.reduce((d, eye) => Math.min(d, s.center.distanceTo(eye)), Infinity) - s.radius;
      c.mesh.visible = away < reach;
      const shape = away < CLOSE ? c.close! : c.far!;
      if (c.mesh.geometry !== shape) c.mesh.geometry = shape;
    }
  }

  /** Plants a cell, or sets it on the ground that is drawn now, where that changed. While its land cover loads again it keeps its vines. */
  private plant(c: Cell, src: VineSource): void {
    const tiles = src.tiles(c.box);
    if (!tiles) return;
    const blocked = src.blockedVersion();
    if (c.blocked !== blocked || c.tiles?.length !== tiles.length || tiles.some((t, i) => t.ground !== c.tiles![i])) {
      this.drop(c);
      Object.assign(c, { pieces: plantCell(c.box, tiles, src.origin, src.blocked), tiles: tiles.map((t) => t.ground), blocked, ground: '' });
      this.build(c);
    }
    if (c.mesh) this.stand(c, src);
  }

  private build(c: Cell): void {
    const n = c.pieces.length / 5;
    if (!n) return;
    const buffer = new InstancedInterleavedBuffer(new Float32Array(n * 8), 8);
    buffer.setUsage(DynamicDrawUsage);
    const [from, to] = [new InterleavedBufferAttribute(buffer, 4, 0), new InterleavedBufferAttribute(buffer, 4, 4)];
    const bounds = new Sphere();
    const make = (shape: BufferGeometry): InstancedBufferGeometry => {
      const g = new InstancedBufferGeometry();
      for (const name of SHAPE) g.setAttribute(name, shape.getAttribute(name));
      g.setAttribute('vtFrom', from);
      g.setAttribute('vtTo', to);
      g.instanceCount = n;
      g.boundingSphere = bounds;
      return g;
    };
    Object.assign(c, { buffer, close: make(this.shapes.close), far: make(this.shapes.far) });
    c.mesh = new Mesh(c.far!, this.material);
    c.mesh.name = 'vines';
    c.mesh.receiveShadow = true;
    c.mesh.visible = false;
    this.group.add(c.mesh);
  }

  /** Sets the pieces of a cell on the terrain that is drawn under them. */
  private stand(c: Cell, src: VineSource): void {
    const reach = { minX: c.box.minX - VINE_PIECE, maxX: c.box.maxX + VINE_PIECE, minZ: c.box.minZ - VINE_PIECE, maxZ: c.box.maxZ + VINE_PIECE };
    const drawn = src.drawn(reach);
    const ground = drawn.map((t) => t.id).join();
    if (ground === c.ground || !drawn.length) return;
    let last = drawn[0]!.heights;
    const height = (x: number, z: number): number | undefined => {
      const h = last.at(x, z);
      if (h !== undefined) return h;
      for (const t of drawn) {
        const y = t.heights.at(x, z);
        if (y === undefined) continue;
        last = t.heights;
        return y;
      }
      return undefined;
    };
    const a = c.buffer!.array as Float32Array;
    let [lo, hi] = [Infinity, -Infinity];
    let whole = true;
    for (let i = 0, k = 0; k < c.pieces.length; i += 8, k += 5) {
      const [x, z, dx, dz, seed] = [c.pieces[k]!, c.pieces[k + 1]!, c.pieces[k + 2]!, c.pieces[k + 3]!, c.pieces[k + 4]!];
      const [y0, y1] = [height(x, z), height(x + dx, z + dz)];
      const y = y0 ?? y1;
      if (y0 === undefined || y1 === undefined) whole = false;
      if (y === undefined) {
        a.fill(0, i, i + 8);
        continue;
      }
      a.set([x, y0 ?? y, z, seed, dx, (y1 ?? y) - (y0 ?? y), dz, 0], i);
      lo = Math.min(lo, y0 ?? y, y1 ?? y);
      hi = Math.max(hi, y0 ?? y, y1 ?? y);
    }
    if (hi < lo) return;
    c.buffer!.needsUpdate = true;
    const middle = new Vector3((c.box.minX + c.box.maxX) / 2, (lo + hi + VINE_TOP) / 2, (c.box.minZ + c.box.maxZ) / 2);
    c.close!.boundingSphere!.set(middle, Math.hypot(CELL / 2 + VINE_PIECE, CELL / 2 + VINE_PIECE, (hi - lo) / 2 + VINE_TOP));
    // (a tile beside it that is not drawn yet: again when it is)
    c.ground = whole ? ground : '';
  }

  private drop(c: Cell): void {
    c.mesh?.removeFromParent();
    for (const g of [c.close, c.far]) {
      // (the shape itself is shared with the other cells)
      for (const name of SHAPE) g?.deleteAttribute(name);
      g?.dispose();
    }
    c.mesh = c.close = c.far = c.buffer = undefined;
  }

  clear(): void {
    for (const c of this.cells.values()) this.drop(c);
    this.cells.clear();
  }

  dispose(): void {
    this.clear();
    this.group.removeFromParent();
    this.shapes.close.dispose();
    this.shapes.far.dispose();
    this.uniforms.vtLeafTex.value.dispose();
    this.uniforms.vtTwigTex.value.dispose();
    this.material.dispose();
  }
}

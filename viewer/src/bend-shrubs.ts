/**
 * Shrubs at the outside of bends, in the game look: a bend on open land has something near behind the road, so the
 * player sees from far where the road turns.
 *
 * - **Where** (`plantCell`, pure): on the outer side of a bend of a paved road, `VERGE` m from its edge, where the land
 *   cover is meadow or wood (`green`). Never at the inside of a bend, beside a straight, or where another paved road
 *   lies on that side (`outsideOf`): so none can hide the road ahead, a gate on it or a junction. The clearance plane,
 *   the mapped street objects, the tracks and the pitches keep their room. A steep bank has none (`STEEP`). They stand in
 *   thickets, and every place is seeded by the map, not by the scene.
 * - **Low:** the nearer to the road the lower (`tallest`), and never as high as the eye of the chase camera, so the
 *   mountains stay free. High in the mountains they get smaller and end (`TREE_LINE`).
 * - **Only a picture:** nothing collides with them, and nothing else asks for them. They are drawn in races too: they
 *   show the bend, and their places keep the way free.
 * - **Look:** cards of twigs, as the near trees (trees.ts), around a dark heart; in winter bare twigs, with snow on them.
 *   Towards the end of the reach they shrink into the ground, so nothing pops.
 * - **Cost:** one draw call for all; no shadows are cast. Cells are planted a few rows per frame (`BUDGET`), the nearest
 *   first, and kept when they leave the reach (`CELLS_KEPT`): a road driven again plants nothing.
 */
import { BufferGeometry, DynamicDrawUsage, Float32BufferAttribute, IcosahedronGeometry, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute, Mesh, MeshLambertMaterial, type Material, type Texture, type Vector3 } from 'three';
import { BARE_ALPHA_GLSL, bareTwigTexture } from './bare-trees.ts';
import type { Detail, Quality } from './graphics.ts';
import { SNOW_GLSL } from './ground-material.ts';
import { hash } from './procedural.ts';
import { RoadNetwork, type Segment } from './roadnet.ts';
import type { MapOrigin } from './street-life.ts';
import { twigTexture, type Box2 } from './trees.ts';

/** How far the shrubs stand, m, by detail level (`detailLevel`): less than the ground that `PATCHES_KEPT` (grass.ts) looks after. */
export const SHRUB_REACH: Record<Quality, number> = { lowest: 60, low: 90, medium: 140, high: 200 };
/** Lowest quality has none, unless the player chooses a level. */
export const SHRUBS_BY_QUALITY: Partial<Record<Quality, Detail>> = { lowest: 'off' };
/** Side of a cell, and of the squares in it that have a shrub at most, m. */
export const CELL = 24;
const STEP = 1.5;
/** They stand this far from the edge of the road, m. */
export const VERGE = { min: 2.5, max: 9 } as const;
/** Height of the highest one, m. */
export const HIGHEST = 2.1;
/** They get smaller from here, and there are none above, m over the sea. */
export const TREE_LINE = { from: 1800, to: 2500 } as const;
/** Paved roads at least this wide have them, m. */
const ROAD_WIDTH = 4.4;
/** The road is looked at this far on both sides of a place, m, at points this far from each other. */
const LOOK = 40;
const POINTS = 4;
/** The land cover has to be meadow or wood by this share: also the ground with single rocks or loose stones in it. */
const GREEN = 0.4;
/** Numbers per shrub: x, y, z, height, seed. */
export const STRIDE = 5;
/** None on ground steeper than this (rise per metre): a bank is no empty bend, and on it single shrubs stand like shelves. */
export const STEEP = 0.7;
/** Time for planting per frame, ms. */
const BUDGET = 1;
/** Cells kept, also far from the camera: most have no shrub. */
export const CELLS_KEPT = 6000;
/** The cells in reach are listed again when the camera comes to another square of this side, m, so they are listed a little beyond the reach. */
const LISTED = 4;
const BEYOND = 6;

const smoothstep = (a: number, b: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Smooth noise over the squares of the map, 0 … 1. */
function patches(u: number, v: number): number {
  const [i, j] = [Math.floor(u), Math.floor(v)];
  const [s, t] = [smoothstep(0, 1, u - i), smoothstep(0, 1, v - j)];
  const h = (a: number, b: number): number => hash((i + a) & 0xffff, (j + b) & 0xffff, 1405);
  return (h(0, 0) * (1 - s) + h(1, 0) * s) * (1 - t) + (h(0, 1) * (1 - s) + h(1, 1) * s) * t;
}

/** The land at a point: the share of meadow and wood, the room to roads, buildings and paths (m), the height; undefined where it is not loaded. */
export interface ShrubGround {
  green: number;
  clear: number;
  y: number;
}

/** The highest shrub `clear` m from the road, at a height over the sea. */
export const tallest = (clear: number, y: number): number => Math.min(HIGHEST, 0.5 + 0.23 * clear) * (1 - 0.5 * smoothstep(TREE_LINE.from, TREE_LINE.to, y));

/** The points of the paved roads near a cell, for `outsideOf`. */
export function roadPoints(segments: readonly Segment[]): number[] {
  const out: number[] = [];
  for (const s of segments) {
    const n = Math.max(1, Math.ceil(s.length / POINTS));
    for (let k = 0; k <= n; k++) out.push(s.ax + ((s.bx - s.ax) * k) / n, s.az + ((s.bz - s.az) * k) / n);
  }
  return out;
}

/**
 * How much (x, z) lies at the outside of a bend, 0 … 1. Seen from the nearest point of the road, the road leaves the
 * line through that point to the other side, before it or after it. 0 where any paved road comes to this side:
 * the inside of a bend, the next bend, a junction.
 */
export function outsideOf(x: number, z: number, segments: readonly Segment[], points: readonly number[]): number {
  let foot: { x: number; z: number; distance: number; segment: Segment } | undefined;
  for (const s of segments) {
    const hit = RoadNetwork.project(s, x, z);
    if (!foot || hit.distance < foot.distance) foot = hit;
  }
  if (!foot || foot.distance < foot.segment.half || foot.segment.half * 2 < ROAD_WIDTH || foot.distance > foot.segment.half + VERGE.max + 2) return 0;
  const [nx, nz] = [(x - foot.x) / foot.distance, (z - foot.z) / foot.distance];
  // how near the road stays to the line, before and after
  const stays = [-Infinity, -Infinity];
  for (let i = 0; i < points.length; i += 2) {
    const [dx, dz] = [points[i]! - foot.x, points[i + 1]! - foot.z];
    const d = Math.hypot(dx, dz);
    if (d > LOOK) continue;
    const off = dx * nx + dz * nz;
    if (off > 0.8) return 0;
    const side = dx * nz - dz * nx > 0 ? 1 : 0;
    if (d > LOOK * 0.6) stays[side] = Math.max(stays[side]!, off);
  }
  // (a road that ends here does not bend)
  return stays.includes(-Infinity) ? 0 : smoothstep(1.5, 5, -Math.min(...stays));
}

/** The shrubs of a cell of the map: `STRIDE` numbers each. `roads`: the paved roads on open ground within `LOOK` + `VERGE.max` m of it. */
export function plantCell(cell: Box2, roads: readonly Segment[], ground: (x: number, z: number) => ShrubGround | undefined, origin: MapOrigin): Float32Array {
  const rows = plantRows(cell, roads, ground, origin);
  for (;;) {
    const row = rows.next();
    if (row.done) return row.value;
  }
}

/** `plantCell`, one row of squares at a time. */
function* plantRows(cell: Box2, roads: readonly Segment[], ground: (x: number, z: number) => ShrubGround | undefined, origin: MapOrigin): Generator<void, Float32Array, void> {
  const out: number[] = [];
  const near = roads.filter((s) => Math.max(s.ax, s.bx) > cell.minX - VERGE.max - s.half && Math.min(s.ax, s.bx) < cell.maxX + VERGE.max + s.half && Math.max(s.az, s.bz) > cell.minZ - VERGE.max - s.half && Math.min(s.az, s.bz) < cell.maxZ + VERGE.max + s.half);
  if (!near.length) return new Float32Array();
  const points = roadPoints(roads);
  // the squares of the map, not of the scene
  const [i0, i1] = [Math.floor((cell.minX + origin.e0) / STEP), Math.floor((cell.maxX + origin.e0) / STEP)];
  const [j0, j1] = [Math.floor((cell.minZ - origin.n0) / STEP), Math.floor((cell.maxZ - origin.n0) / STEP)];
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const h = (salt: number): number => hash(i & 0xffff, j & 0xffff, salt);
      const x = (i + h(1401)) * STEP - origin.e0;
      const z = (j + h(1403)) * STEP + origin.n0;
      if (x < cell.minX || x >= cell.maxX || z < cell.minZ || z >= cell.maxZ) continue;
      // thickets with gaps between them: close together, and lower towards their edge
      const thick = smoothstep(0.28, 0.42, patches(i / 4, j / 4));
      if (h(1407) >= thick) continue;
      const bend = outsideOf(x, z, near, points);
      if (h(1407) >= thick * bend) continue;
      const g = ground(x, z);
      if (!g || g.green < GREEN || g.clear < VERGE.min || g.clear > VERGE.max || g.y > TREE_LINE.to) continue;
      const [east, south] = [ground(x + 1, z), ground(x, z + 1)];
      const slope = east && south ? Math.hypot(east.y - g.y, south.y - g.y) : Infinity;
      if (slope > STEEP) continue;
      const height = tallest(g.clear, g.y) * (0.6 + 0.4 * h(1409)) * (0.6 + 0.4 * thick);
      // (on a slope its lower side reaches the ground too)
      out.push(x, g.y - 0.4 * slope * height, z, height, h(1411));
    }
    yield;
  }
  return new Float32Array(out);
}

/** The masses of leaves of a shrub one unit high: middle and radius. */
const LOBES: readonly (readonly [number, number, number, number])[] = [
  [0, 0.52, 0, 0.36],
  [0.36, 0.34, 0.1, 0.28],
  [-0.3, 0.36, 0.22, 0.29],
  [-0.08, 0.32, -0.36, 0.28],
];
const TWIGS_PER_LOBE = 7;

/**
 * A shrub at the origin, one unit high. `uv`: a point of a card of twigs, or -1 on the dark heart. `twig`: half the
 * card's size and its turn; the shader spreads it from its middle, `position`, to face the eye.
 */
export function shrubGeometry(): BufferGeometry {
  const data: Record<'position' | 'normal' | 'uv' | 'twig', number[]> = { position: [], normal: [], uv: [], twig: [] };
  const heart = new IcosahedronGeometry(1, 0).getAttribute('position');
  for (let i = 0; i < heart.count; i++) {
    const n = [heart.getX(i), heart.getY(i), heart.getZ(i)] as const;
    data.position.push(n[0] * 0.42, 0.3 + n[1] * 0.34, n[2] * 0.42);
    data.normal.push(...n);
    data.uv.push(-1, -1);
    data.twig.push(0, 0);
  }
  LOBES.forEach(([lx, ly, lz, r], l) => {
    for (let k = 0; k < TWIGS_PER_LOBE; k++) {
      const u = 1 - (1.7 * (k + 0.5)) / TWIGS_PER_LOBE;
      const a = k * 2.39996 + l * 1.7;
      const s = Math.sqrt(1 - u * u);
      const n = [s * Math.cos(a), u, s * Math.sin(a)] as const;
      const p = [lx + n[0] * r * 0.7, ly + n[1] * r * 0.7, lz + n[2] * r * 0.7] as const;
      const size = [0.16 + 0.05 * hash(k, l, 1421), hash(k, l, 1423) * Math.PI * 2] as const;
      for (const [cu, cv] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]] as const) {
        data.position.push(...p);
        data.normal.push(n[0] * 0.8, n[1] * 0.6 + 0.5, n[2] * 0.8);
        data.uv.push(cu, cv);
        data.twig.push(...size);
      }
    }
  });
  const g = new BufferGeometry();
  for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2], ['twig', 2]] as const) g.setAttribute(name, new Float32BufferAttribute(data[name], size));
  return g;
}

const VERTEX_HEAD = /* glsl */ `
attribute vec4 vtShrub;
attribute float vtShrubSeed;
attribute vec2 twig;
uniform float vtShrubReach;
uniform float vtTime;
uniform float vtBare;
varying vec2 vtTwigUv;
varying vec3 vtShrubTint;
varying float vtShrubUp;
varying float vtCard;`;

const VERTEX_NORMAL = /* glsl */ `
  float vtA = vtShrubSeed * 251.3;
  mat2 vtSpin = mat2(cos(vtA), sin(vtA), -sin(vtA), cos(vtA));
  objectNormal.xz = vtSpin * objectNormal.xz;
  objectNormal = normalize(objectNormal);`;

const VERTEX_BODY = /* glsl */ `
  {
    float s = vtShrubSeed;
    float dist = distance(vtShrub.xyz, cameraPosition);
    float size = vtShrub.w * (1.0 - smoothstep(vtShrubReach * 0.8, vtShrubReach, dist));
    vec3 q = position;
    bool card = uv.x > -0.5;
    // without leaves there is no dark heart
    if (!card) q = mix(q, vec3(0.0), vtBare);
    q *= vec3(1.35 + 0.5 * fract(s * 13.7), 1.0, 1.35 + 0.5 * fract(s * 5.1));
    q.xz = vtSpin * q.xz;
    vec3 at = vtShrub.xyz + q * size - vec3(0.0, 0.08 * size, 0.0);
    if (card) {
      vec3 to = normalize(cameraPosition - at + vec3(1e-3, 0.0, 1e-3));
      vec3 side = normalize(vec3(to.z, 0.0, -to.x));
      vec3 above = cross(to, side);
      vec2 c = (uv * 2.0 - 1.0) * twig.x;
      float turn = twig.y;
      if (vtBare > 0.5) {
        // a spray of bare twigs grows up from its foot, and outwards
        c = vec2(c.x, uv.y * 2.4 * twig.x) * 1.25;
        turn = -0.9 * dot(objectNormal, side);
        at.y -= 0.22 * size;
      }
      float cs = cos(turn), sn = sin(turn);
      at += (side * (cs * c.x - sn * c.y) + above * (sn * c.x + cs * c.y)) * size;
    }
    float up = max(at.y - vtShrub.y, 0.0);
    at.xz += vec2(0.03, 0.02) * up * up * (sin(vtTime * 1.6 + vtShrub.x * 0.3 + vtShrub.z * 0.2) + 0.5 * sin(vtTime * 3.9 + s * 40.0));
    transformed = at;
    vtTwigUv = uv;
    vtCard = fract(s * 31.0 + twig.y);
    vtShrubUp = clamp(up / max(vtShrub.w, 0.01), 0.0, 1.0);
    // from a dark to a fresh and to a yellowish green
    vtShrubTint = mix(vec3(0.05, 0.082, 0.026), vec3(0.115, 0.135, 0.036), fract(s * 7.3)) * (0.85 + 0.35 * fract(s * 53.0));
  }`;

const FRAGMENT_HEAD = /* glsl */ `
uniform sampler2D vtTwigTex;
uniform sampler2D vtBareTex;
uniform float vtBare;
varying vec2 vtTwigUv;
varying vec3 vtShrubTint;
varying float vtShrubUp;
varying float vtCard;
${BARE_ALPHA_GLSL}`;

const FRAGMENT_COLOUR = /* glsl */ `
  {
    vec4 leaves = texture2D(vtTwigTex, vtTwigUv);
    vec4 twigs = texture2D(vtBareTex, vtTwigUv);
    bool card = vtTwigUv.x > -0.5;
    float shade = mix(0.55, 1.3, vtShrubUp);
    if (vtBare > 0.5) {
      diffuseColor.rgb = vec3(0.075, 0.054, 0.04) * shade * 2.0 * twigs.r;
      diffuseColor.a = card ? vtBareAlpha(min(1.0, twigs.a * 2.2), vtCard) : 1.0;
      if (diffuseColor.a < 0.01) discard;
      diffuseColor.rgb = mix(diffuseColor.rgb, ${SNOW_GLSL}, 0.22 * vtSnow);
    } else {
      if (card && leaves.a < 0.5) discard;
      diffuseColor.rgb = vtShrubTint * shade * (card ? 0.35 + 1.25 * leaves.r : 0.5);
      diffuseColor.rgb = mix(diffuseColor.rgb, ${SNOW_GLSL}, vtSnow * 0.75 * smoothstep(0.45, 0.95, vtShrubUp));
    }
  }`;

/** The cells within `reach` m of the eye, the nearest first. */
function cellsNear(eye: Vector3, reach: number): { key: string; box: Box2 }[] {
  const [ci, cj, r] = [Math.floor(eye.x / CELL), Math.floor(eye.z / CELL), Math.ceil(reach / CELL)];
  const out: { key: string; box: Box2; d: number }[] = [];
  for (let j = cj - r; j <= cj + r; j++)
    for (let i = ci - r; i <= ci + r; i++) {
      const box = { minX: i * CELL, maxX: (i + 1) * CELL, minZ: j * CELL, maxZ: (j + 1) * CELL };
      const d = Math.hypot(Math.max(box.minX - eye.x, 0, eye.x - box.maxX), Math.max(box.minZ - eye.z, 0, eye.z - box.maxZ));
      if (d < reach) out.push({ key: `${i},${j}`, box, d });
    }
  return out.sort((a, b) => a.d - b.d);
}

/** The paved roads on open ground that `plantCell` asks for. */
function roadsNear(box: Box2, roads: Pick<RoadNetwork, 'forEachNear'>): Segment[] {
  const out: Segment[] = [];
  roads.forEachNear((box.minX + box.maxX) / 2, (box.minZ + box.maxZ) / 2, CELL / 2 + VERGE.max + LOOK, (s) => {
    if (s.surface === 'paved' && !s.tunnel) out.push(s);
  });
  return out;
}

export interface ShrubSource {
  roads: Pick<RoadNetwork, 'forEachNear'>;
  ground: (x: number, z: number) => ShrubGround | undefined;
  /** Changes when the roads, or the ground anywhere, may answer something else. The ground of one area: `groundChanged`. */
  version: () => number;
  /** Where the scene's (0, 0) lies in the map. */
  origin: MapOrigin;
}

interface Cell {
  box: Box2;
  shrubs: Float32Array;
  /** That of the source when it was planted; undefined: its ground changed since then. */
  version: number | undefined;
}

export class BendShrubs {
  readonly mesh: Mesh<InstancedBufferGeometry, MeshLambertMaterial>;
  private readonly cells = new Map<string, Cell>();
  /** The cells in reach, the nearest first, and what they were listed for. */
  private wanted: { key: string; box: Box2 }[] = [];
  private listed = '';
  /** The cell that is being planted. */
  private job: { key: string; box: Box2; version: number; rows: Generator<void, Float32Array, void> } | undefined;
  /** The cells' shrubs in the buffer. */
  private drawn: Float32Array[] = [];
  /** Every cell in reach was planted for this version. */
  private done: number | undefined;
  private readonly uniforms: { vtShrubReach: { value: number }; vtTwigTex: { value: Texture }; vtBareTex: { value: Texture }; vtBare: { value: number } };
  private room = 0;
  /** Cells in reach were still to be planted at the last update. */
  planting = false;

  /** `fade`: patches the material like the rest of the world (lighting.ts; it also brings the time and the snow). `bare`: 1 in winter, shared with the ground. */
  constructor(bare: { value: number }, fade?: (m: Material) => void) {
    this.uniforms = { vtShrubReach: { value: 0 }, vtTwigTex: { value: twigTexture() }, vtBareTex: { value: bareTwigTexture() }, vtBare: bare };
    const base = shrubGeometry();
    const g = new InstancedBufferGeometry();
    for (const [name, a] of Object.entries(base.attributes)) g.setAttribute(name, a);
    g.instanceCount = 0;
    // (the bare twigs are thinner than a pixel: their cover goes to the samples)
    const m = new MeshLambertMaterial({ color: 0xffffff, alphaToCoverage: true });
    m.name = 'bend-shrubs';
    m.onBeforeCompile = (shader, renderer) => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>${VERTEX_HEAD}`)
        .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>${VERTEX_NORMAL}`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>${VERTEX_BODY}`);
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>${FRAGMENT_HEAD}`).replace('#include <color_fragment>', `#include <color_fragment>${FRAGMENT_COLOUR}`);
      if (renderer.getContext().getContextAttributes()?.antialias) shader.fragmentShader = `#define VT_MSAA\n${shader.fragmentShader}`;
    };
    m.customProgramCacheKey = () => 'vt-bend-shrubs';
    fade?.(m);
    this.mesh = new Mesh(g, m);
    this.mesh.name = 'bend-shrubs';
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.visible = false;
  }

  /** The shrubs that are drawn. */
  get count(): number {
    return this.mesh.visible ? this.mesh.geometry.instanceCount : 0;
  }

  update(eye: Vector3, level: Detail, src: ShrubSource, budgetMs = BUDGET): void {
    const reach = level === 'off' ? 0 : SHRUB_REACH[level];
    this.uniforms.vtShrubReach.value = reach;
    this.planting = false;
    if (!reach) {
      if (this.cells.size) this.clear();
      return;
    }
    const at = `${Math.floor(eye.x / LISTED)},${Math.floor(eye.z / LISTED)},${reach}`;
    if (at !== this.listed) {
      this.listed = at;
      this.wanted = cellsNear(eye, reach + BEYOND);
      this.done = undefined;
    }
    const version = src.version();
    if (this.done === version) return;
    const missing = this.wanted.filter((w) => this.cells.get(w.key)?.version !== version);
    // those without anything first, then the nearest
    missing.sort((a, b) => Number(this.cells.has(a.key)) - Number(this.cells.has(b.key)));
    if (this.job?.version !== version) this.job = undefined;
    const t0 = performance.now();
    // (a row always: a slow computer comes to an end too)
    for (let first = true; this.job || missing.length; first = false) {
      if (!first && performance.now() - t0 > budgetMs) {
        this.planting = true;
        break;
      }
      if (!this.job) {
        const w = missing.shift()!;
        if (this.cells.get(w.key)?.version === version) continue;
        this.job = { ...w, version, rows: plantRows(w.box, roadsNear(w.box, src.roads), src.ground, src.origin) };
      }
      const { key, box, rows } = this.job;
      const row = rows.next();
      if (!row.done) continue;
      this.job = undefined;
      const old = this.cells.get(key)?.shrubs;
      const same = old?.length === row.value.length && old.every((v, i) => v === row.value[i]);
      // (the last in the map is the last to be forgotten)
      this.cells.delete(key);
      this.cells.set(key, { box, shrubs: same ? old : row.value, version });
    }
    if (!this.planting) this.done = version;
    this.forget();
    const lists = this.wanted.map((w) => this.cells.get(w.key)?.shrubs).filter((l): l is Float32Array => !!l?.length);
    if (lists.length !== this.drawn.length || lists.some((l, i) => l !== this.drawn[i])) this.fill(lists);
    this.mesh.visible = this.mesh.geometry.instanceCount > 0;
  }

  /** The ground of an area answers something else (no `box`: all of it): its cells are planted again when they are in reach, and drawn as they are until then. */
  groundChanged(box?: Box2): void {
    // (the slope is asked 1 m beside a shrub)
    const touched = (b: Box2): boolean => !box || (b.maxX + 1 >= box.minX && b.minX <= box.maxX && b.maxZ + 1 >= box.minZ && b.minZ <= box.maxZ);
    for (const c of this.cells.values()) if (touched(c.box)) c.version = undefined;
    if (this.job && touched(this.job.box)) this.job = undefined;
    this.done = undefined;
  }

  /** Forgets the cells planted first, but none in reach. */
  private forget(): void {
    if (this.cells.size <= CELLS_KEPT) return;
    const keep = new Set(this.wanted.map((w) => w.key));
    for (const key of this.cells.keys()) {
      // (some more than needed, so this is seldom)
      if (this.cells.size <= CELLS_KEPT * 0.9) return;
      if (!keep.has(key)) this.cells.delete(key);
    }
  }

  private fill(lists: Float32Array[]): void {
    this.drawn = lists;
    const n = lists.reduce((sum, s) => sum + s.length / STRIDE, 0);
    const g = this.mesh.geometry;
    if (n > this.room) {
      this.room = Math.ceil(n * 1.4) + 32;
      // a changed buffer size needs new GPU state: the geometry is disposed, its static attributes are uploaded again
      g.dispose();
      const buffer = new InstancedInterleavedBuffer(new Float32Array(this.room * STRIDE), STRIDE);
      buffer.setUsage(DynamicDrawUsage);
      g.setAttribute('vtShrub', new InterleavedBufferAttribute(buffer, 4, 0));
      g.setAttribute('vtShrubSeed', new InterleavedBufferAttribute(buffer, 1, 4));
    }
    const a = g.getAttribute('vtShrub') as InterleavedBufferAttribute | undefined;
    if (a) {
      let o = 0;
      for (const s of lists) {
        (a.data.array as Float32Array).set(s, o);
        o += s.length;
      }
      a.data.clearUpdateRanges();
      a.data.addUpdateRange(0, o);
      a.data.needsUpdate = true;
    }
    g.instanceCount = n;
  }

  clear(): void {
    this.cells.clear();
    this.wanted = [];
    this.listed = '';
    this.job = undefined;
    this.drawn = [];
    this.done = undefined;
    this.planting = false;
    this.mesh.geometry.instanceCount = 0;
    this.mesh.visible = false;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.uniforms.vtTwigTex.value.dispose();
    this.uniforms.vtBareTex.value.dispose();
  }
}

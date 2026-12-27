/**
 * Blades of grass around the camera in the game look (as the quality level:
 * medium and high; the setting `grassDetail` chooses a level): tufts on the lawns and meadows of the land cover, so the ground
 * at the player's feet is not a flat picture.
 *
 * - **Where:** square patches of `PATCH` m are planted once (`plantPatch`,
 *   seeded by their place) where the land cover is grass and the clearance
 *   plane leaves room to roads and buildings, a few patches per frame, the
 *   nearest first; they are kept while near. A patch planted before its land
 *   cover or finest terrain was there is planted again when more has loaded.
 * - **Look:** the same colours as the ground under them (`GRASS_TINT_GLSL` of
 *   ground-material.ts, read in the vertex shader), darker at the root, lit
 *   like the ground (an upright normal), swaying a little. Towards the edge
 *   of the reach the tufts shrink into the ground, so nothing pops. With snow
 *   (`vtSnow`) they stand lower in it where it lies, with white tips.
 * - **Several cameras** (two people at one screen): the patches around all of
 *   them, each once; the shader shrinks the tufts by the camera that draws.
 * - **Cost:** one draw call; no shadows cast.
 */
import { BufferGeometry, DynamicDrawUsage, Float32BufferAttribute, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshLambertMaterial, DoubleSide, type Material, type Texture } from 'three';
import { nearestEye } from './eyes.ts';
import type { Detail, Quality } from './graphics.ts';
import { FOREST_FLOOR_GLSL, GRASS_TINT_GLSL, LAWN_TINT_GLSL, SNOW_GLSL, SNOW_LIE_GLSL } from './ground-material.ts';
import { hash } from './procedural.ts';
import type { Point3Like } from './tiles.ts';

/** How far the grass stands, m, and tufts per square metre, by detail level (`detailLevel`). */
export const GRASS: Record<Quality, { reach: number; density: number }> = {
  lowest: { reach: 12, density: 4 },
  low: { reach: 18, density: 5 },
  medium: { reach: 24, density: 6 },
  high: { reach: 38, density: 10 },
};
/** Lowest and low quality have no grass unless the player chooses a level. */
export const GRASS_BY_QUALITY: Partial<Record<Quality, Detail>> = { lowest: 'off', low: 'off' };
/** Side of a patch, m. */
export const PATCH = 6;
/** Above this height over the ground the blades are too small to see. */
const CEILING = 30;
const PATCHES_PER_FRAME = 3;
/** Patches this far from the camera are forgotten, m. */
export const PATCHES_KEPT = 200;

/** The ground at a point: the share of grass, of forest (shaded grass between the trunks), the room to the nearest road or building (m) and the height; undefined where it is not loaded. */
export interface GrassGround {
  grass: number;
  forest: number;
  clear: number;
  y: number;
  /** The mown grass of a park. */
  lawn?: true;
}

/** Ground without any grass, as on the ballast of a track: with its height, which `Grass` asks for under the camera. */
export const bareGround = (y: number): GrassGround => ({ grass: 0, forest: 0, clear: 0, y });

/** The tufts of patch (i, j): x, y, z and a seed each (0 … 1, one more on a forest's floor, two more on a mown lawn); `complete` is false when some of its ground was not loaded. */
export function plantPatch(i: number, j: number, density: number, ground: (x: number, z: number) => GrassGround | undefined): { tufts: Float32Array; complete: boolean } {
  const side = Math.round(PATCH * Math.sqrt(density));
  const step = PATCH / side;
  const out: number[] = [];
  let complete = true;
  for (let b = 0; b < side; b++)
    for (let a = 0; a < side; a++) {
      const gx = (i * side + a) & 0xffff;
      const gz = (j * side + b) & 0xffff;
      const x = i * PATCH + (a + hash(gx, gz, 1201)) * step;
      const z = j * PATCH + (b + hash(gx, gz, 1203)) * step;
      const g = ground(x, z);
      if (!g) {
        complete = false;
        continue;
      }
      const seed = hash(gx, gz, 1207);
      // the lawn thins out where the land cover changes
      if (g.clear < 0.35 || g.grass + 0.9 * g.forest < 0.45 + 0.4 * seed) continue;
      out.push(x, g.y, z, g.forest > g.grass ? seed + 1 : g.lawn ? seed + 2 : seed);
    }
  return { tufts: new Float32Array(out), complete };
}

/** A tuft at the origin, one unit high: five bent blades. `uv`: across, up. */
export function tuftGeometry(): BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2 + 0.4 * k;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const h = 0.62 + 0.38 * ((k * 0.37 + 0.4) % 1);
    const w = 0.085;
    const at = (out: number, across: number, up: number, u: number): void => {
      pos.push(c * out - s * across, up, s * out + c * across);
      uv.push(u, up);
    };
    const [r0, r1, r2] = [0.1, 0.2, 0.42];
    // a quad and a tip
    at(r0, -w, 0, 0); at(r0, w, 0, 1); at(r1, w * 0.75, 0.55 * h, 1);
    at(r0, -w, 0, 0); at(r1, w * 0.75, 0.55 * h, 1); at(r1, -w * 0.75, 0.55 * h, 0);
    at(r1, -w * 0.75, 0.55 * h, 0); at(r1, w * 0.75, 0.55 * h, 1); at(r2, 0, h, 0.5);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  return g;
}

const VERTEX_HEAD = /* glsl */ `
attribute vec4 vtTuft;
uniform vec2 vtGrassReach;
uniform float vtTime;
uniform float vtSnow;
uniform sampler2D vtDetB;
varying vec3 vtBlade;
${GRASS_TINT_GLSL}
${LAWN_TINT_GLSL}
${SNOW_LIE_GLSL}`;

const VERTEX_BODY = /* glsl */ `
  {
    float s = fract(vtTuft.w);
    float a = s * 251.3;
    float dist = distance(vtTuft.xz, cameraPosition.xz);
    float size = (0.11 + 0.13 * fract(s * 17.0)) * (1.0 - smoothstep(vtGrassReach.x * 0.55, vtGrassReach.x, dist));
    bool lawn = vtTuft.w >= 2.0;
    if (lawn) size *= 0.5;
    // the snow at the tuft, from the ground's own noise
    float lie = 0.0;
    if (vtSnow > 0.0) {
      vec2 p = vtTuft.xz;
      lie = vtSnow * vtSnowLie(texture2D(vtDetB, p * (1.0 / 730.0)).b, texture2D(vtDetB, mat2(0.6, -0.8, 0.8, 0.6) * p * (1.0 / 83.0) + 0.53).a, texture2D(vtDetB, p * (1.0 / 11.3)).a, 0.5, 0.0);
      size *= 1.0 - 0.35 * lie;
    }
    float c = cos(a), n = sin(a);
    vec3 q = vec3(c * position.x - n * position.z, position.y, n * position.x + c * position.z) * vec3(size * 1.1, size, size * 1.1);
    // gusts run over the lawn
    float gust = sin(vtTime * 1.7 + vtTuft.x * 0.35 + vtTuft.z * 0.21) + 0.5 * sin(vtTime * 4.3 + s * 40.0);
    q.xz += vec2(0.8, 0.5) * gust * 0.12 * size * position.y * position.y;
    transformed = vtTuft.xyz + q;
    vec3 tint = vtTuft.w >= 1.0 && !lawn ? ${FOREST_FLOOR_GLSL} : vtGrassTint(vtTuft.xz, vtTuft.y, 0.0);
    if (lawn) tint = vtLawnTint(tint);
    // a few blades are dry
    tint = mix(tint, vec3(0.17, 0.16, 0.08), step(0.94, fract(s * 91.0)) * 0.4);
    vtBlade = tint * mix(0.62, 1.5, position.y) * (0.82 + 0.36 * fract(s * 53.0));
    // white tips, green below; on some tufts more than on others
    vtBlade = mix(vtBlade, ${SNOW_GLSL}, smoothstep(0.3, 1.0, position.y) * vtSnow * (0.45 + 0.3 * lie + 0.25 * fract(s * 29.0)));
  }`;

export interface GrassSource {
  ground: (x: number, z: number) => GrassGround | undefined;
  /** Changes when terrain or land cover near the camera are loaded (within `PATCHES_KEPT`). */
  version: () => number;
  /** The tiling detail texture of the ground (its large-scale noise). */
  detail: () => Texture | undefined;
}

/** The patches that the cameras are over. */
function squaresOf(eyes: readonly Point3Like[]): string {
  let out = '';
  for (let i = 0; i < eyes.length; i++) out += `${i ? ' ' : ''}${Math.floor(eyes[i]!.x / PATCH)},${Math.floor(eyes[i]!.z / PATCH)}`;
  return out;
}

interface Patch {
  tufts: Float32Array;
  complete: boolean;
  version: number;
}

export class Grass {
  readonly mesh: Mesh<InstancedBufferGeometry, MeshLambertMaterial>;
  private readonly patches = new Map<string, Patch>();
  private readonly uniforms = { vtGrassReach: { value: { x: 0, y: 0 } }, vtDetB: { value: null as Texture | null } };
  private room = 0;
  private level: Detail | undefined;
  private shown = '';
  private lastAt = '';
  /** Patches in reach were still to be planted, or planted again, at the last update. */
  planting = false;
  private dirty = true;
  /** The cameras near enough to the ground to see the grass. */
  private readonly low: Point3Like[] = [];

  /** `fade`: patches the material like the rest of the world (lighting.ts; it also brings the time). */
  constructor(fade?: (m: Material) => void) {
    const base = tuftGeometry();
    const g = new InstancedBufferGeometry();
    for (const name of ['position', 'normal', 'uv']) g.setAttribute(name, base.getAttribute(name));
    g.instanceCount = 0;
    const m = new MeshLambertMaterial({ color: 0xffffff, side: DoubleSide });
    m.name = 'grass';
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>${VERTEX_HEAD}`).replace('#include <begin_vertex>', `#include <begin_vertex>${VERTEX_BODY}`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vtBlade;')
        .replace('#include <color_fragment>', '#include <color_fragment>\n  diffuseColor.rgb = vtBlade;')
        // both faces of a blade take the light from above, like the ground
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n  normal = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);');
    };
    m.customProgramCacheKey = () => 'vt-grass';
    fade?.(m);
    this.mesh = new Mesh(g, m);
    this.mesh.name = 'grass';
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = false;
    this.mesh.visible = false;
  }

  get count(): number {
    return this.mesh.visible ? this.mesh.geometry.instanceCount : 0;
  }

  /** `coveredMs`: a screen covers the game: patches are planted for this long, instead of a few. */
  update(eyes: readonly Point3Like[], level: Detail, src: GrassSource, coveredMs?: number): void {
    this.forget(eyes);
    const { reach, density } = level === 'off' ? { reach: 0, density: 0 } : GRASS[level];
    const detail = src.detail();
    const { low } = this;
    low.length = 0;
    if (reach && detail)
      for (let i = 0; i < eyes.length; i++) {
        const here = src.ground(eyes[i]!.x, eyes[i]!.z);
        if (here && !(eyes[i]!.y - here.y > CEILING)) low.push(eyes[i]!);
      }
    if (!detail || !low.length) {
      this.mesh.visible = false;
      this.planting = false;
      return;
    }
    if (level !== this.level) this.clear();
    this.level = level;
    this.uniforms.vtDetB.value = detail;
    this.uniforms.vtGrassReach.value.x = reach;
    const version = src.version();
    // the patches in reach, the nearest first
    const wanted: { key: string; i: number; j: number; d: number }[] = [];
    for (let k = 0; k < low.length; k++) this.near(low[k]!, reach, wanted);
    let budget = PATCHES_PER_FRAME;
    const missing = wanted.filter((w) => {
      const p = this.patches.get(w.key);
      return !p || p.version !== version;
    });
    let left = missing.length;
    const t0 = performance.now();
    if (missing.length) {
      missing.sort((a, b) => Number(this.patches.has(a.key)) - Number(this.patches.has(b.key)) || a.d - b.d);
      for (const w of missing) {
        // (the first one always: a slow computer comes to an end too)
        if (coveredMs === undefined ? !budget-- : left < missing.length && performance.now() - t0 > coveredMs) break;
        left--;
        const p = plantPatch(w.i, w.j, density, src.ground);
        const old = this.patches.get(w.key);
        this.patches.set(w.key, { ...p, version });
        if (!old || old.tufts.length !== p.tufts.length || old.tufts.some((v, i) => v !== p.tufts[i])) this.dirty = true;
      }
    }
    this.planting = left > 0;
    const shown = squaresOf(low);
    if (this.dirty || shown !== this.shown) {
      this.shown = shown;
      this.dirty = false;
      this.fill(wanted.map((w) => w.key));
    }
    this.mesh.visible = this.mesh.geometry.instanceCount > 0;
  }

  /** Adds the patches in reach of a camera to those of the cameras before it, each once with its smallest distance. */
  private near(eye: Point3Like, reach: number, wanted: { key: string; i: number; j: number; d: number }[]): void {
    const others = wanted.length ? new Map(wanted.map((w) => [w.key, w])) : undefined;
    const ci = Math.floor(eye.x / PATCH);
    const cj = Math.floor(eye.z / PATCH);
    const r = Math.ceil(reach / PATCH);
    for (let j = cj - r; j <= cj + r; j++)
      for (let i = ci - r; i <= ci + r; i++) {
        const dx = Math.max(i * PATCH - eye.x, 0, eye.x - (i + 1) * PATCH);
        const dz = Math.max(j * PATCH - eye.z, 0, eye.z - (j + 1) * PATCH);
        const d = Math.hypot(dx, dz);
        if (d >= reach) continue;
        const key = `${i},${j}`;
        const had = others?.get(key);
        if (had) had.d = Math.min(had.d, d);
        else wanted.push({ key, i, j, d });
      }
  }

  /** Forgets the patches far from all cameras, also while the grass is not drawn: their ground may load again without a new version. */
  private forget(eyes: readonly Point3Like[]): void {
    const at = squaresOf(eyes);
    if (at === this.lastAt) return;
    this.lastAt = at;
    for (const k of this.patches.keys()) {
      const [i, j] = k.split(',').map(Number) as [number, number];
      if (nearestEye(eyes, (i + 0.5) * PATCH, (j + 0.5) * PATCH) > PATCHES_KEPT) this.patches.delete(k);
    }
  }

  private fill(keys: readonly string[]): void {
    const keep = new Set(keys);
    // a margin of patches behind the player is kept, the rest forgotten
    if (this.patches.size > keys.length * 2) for (const k of this.patches.keys()) if (!keep.has(k)) this.patches.delete(k);
    const lists = keys.map((k) => this.patches.get(k)?.tufts).filter((t): t is Float32Array => !!t && t.length > 0);
    const n = lists.reduce((s, t) => s + t.length / 4, 0);
    const g = this.mesh.geometry;
    if (n > this.room) {
      this.room = Math.ceil(n * 1.4);
      // a changed buffer size needs new GPU state: the geometry is disposed, its static attributes are uploaded again
      g.dispose();
      const a = new InstancedBufferAttribute(new Float32Array(this.room * 4), 4);
      a.setUsage(DynamicDrawUsage);
      g.setAttribute('vtTuft', a);
    }
    const a = g.getAttribute('vtTuft') as InstancedBufferAttribute | undefined;
    if (a) {
      let o = 0;
      for (const t of lists) {
        (a.array as Float32Array).set(t, o);
        o += t.length;
      }
      a.clearUpdateRanges();
      a.addUpdateRange(0, o);
      a.needsUpdate = true;
    }
    g.instanceCount = n;
  }

  clear(): void {
    this.patches.clear();
    this.shown = '';
    this.dirty = true;
    this.mesh.geometry.instanceCount = 0;
    this.mesh.visible = false;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

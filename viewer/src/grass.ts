/**
 * The grass around the camera in the game look (as the quality level: medium and high; the setting `grassDetail`
 * chooses a level): bunches of blades on the lawns and meadows of the land cover, so the ground at the player's feet
 * and beside the road is not a flat picture.
 *
 * - **Where:** square patches of `PATCH` m are planted once (`plantPatch`,
 *   seeded by their place) where the land cover is grass and the clearance
 *   plane leaves room to roads and buildings, a few patches per frame, the
 *   nearest first; they are kept while near. A patch planted before its land
 *   cover or finest terrain was there is planted again when more has loaded.
 * - **Look:** a tuft is three cards with a picture of blades on them
 *   (grass-picture.ts): short on a mown lawn, long on a meadow, with ears or
 *   flowers here and there. They have the colours of the ground under them
 *   (`GRASS_TINT_GLSL` of ground-material.ts, read in the vertex shader), are
 *   lit like the ground, and by a low sun also from the side and through the
 *   blades; they sway a little. With snow (`vtSnow`) only some dry stalks
 *   stand out of it where it lies.
 * - **Less with the distance:** a patch keeps its tufts in an order in which
 *   every first part of them is spread evenly. `shareAt` says how many stand
 *   at a distance; those that are left are wider, and each shrinks into the
 *   ground before its turn to go comes, so nothing pops.
 * - **Several cameras** (two people at one screen): the patches around all of
 *   them, each once; the shader shrinks the tufts by the camera that draws.
 * - **Cost:** one draw call with what the cameras see (gathered again when one
 *   has turned or moved a little); no shadows cast.
 */
import { BufferGeometry, DynamicDrawUsage, Float32BufferAttribute, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshLambertMaterial, DoubleSide, Vector3, type Camera, type Material, type Texture, type WebGLProgramParametersWithUniforms, type WebGLRenderer } from 'three';
import { nearestEye } from './eyes.ts';
import { BUNCHES, grassTexture } from './grass-picture.ts';
import type { Detail, Quality } from './graphics.ts';
import { FOREST_FLOOR_GLSL, GRASS_SKY_GLSL, GRASS_TINT_GLSL, LAWN_TINT_GLSL, SNOW_GLSL, SNOW_LIE_GLSL } from './ground-material.ts';
import { hash } from './procedural.ts';
import type { Box3Like, Point3Like } from './tiles.ts';

/** How far the grass stands, m, and tufts per square metre close by, by detail level (`detailLevel`). */
export const GRASS: Record<Quality, { reach: number; density: number }> = {
  lowest: { reach: 14, density: 4 },
  low: { reach: 20, density: 5 },
  medium: { reach: 32, density: 8 },
  high: { reach: 45, density: 12 },
};
/** Lowest and low quality have no grass unless the player chooses a level. */
export const GRASS_BY_QUALITY: Partial<Record<Quality, Detail>> = { lowest: 'off', low: 'off' };
/** Side of a patch, m. */
export const PATCH = 6;
/** The ground is asked at the corners of squares of a patch, so many along a side; between them it is even. */
const SQUARES = 6;
/** Above this height over the ground the blades are too small to see. */
const CEILING = 30;
const PATCHES_PER_FRAME = 3;
/** Patches this far from the camera are forgotten, m. */
export const PATCHES_KEPT = 200;
/** All tufts stand up to here, m; beyond, the share of them falls with this power of the distance. */
const DENSE = 6;
const FALL = 1.6;
/** What is drawn is gathered again when a camera has moved by this, m, or turned by this, rad. */
const MOVED = 2.5;
const TURNED = 0.14;

/** A mown lawn has so many times the tufts of a meadow: they are smaller. */
const LAWN_DENSER = 1.8;

/** The share of a patch's tufts that stand at the distance `d`, m. */
export const shareAt = (d: number): number => (d <= DENSE ? 1 : (DENSE / d) ** FALL);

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

const part = (v: number): number => v - Math.floor(v);

/**
 * The tufts of patch (i, j): x, y, z and their rank each (0 … 1: those of a small rank stand also far away; one more on
 * a forest's floor, two more on a mown lawn), by their rank; `complete` is false when some of its ground was not loaded.
 */
export function plantPatch(i: number, j: number, density: number, ground: (x: number, z: number) => GrassGround | undefined): { tufts: Float32Array; complete: boolean } {
  const [x0, z0] = [i * PATCH, j * PATCH];
  const side = PATCH / SQUARES;
  const corners: (GrassGround | undefined)[] = [];
  let complete = true;
  let grows = false;
  let mown = 0;
  for (let b = 0; b <= SQUARES; b++)
    for (let a = 0; a <= SQUARES; a++) {
      const g = ground(x0 + a * side, z0 + b * side);
      if (!g) complete = false;
      else if (g.grass + g.forest > 0.2) grows = true;
      if (g?.lawn) mown++;
      corners.push(g);
    }
  if (!grows) return { tufts: new Float32Array(0), complete };
  const count = Math.round(density * (mown > corners.length / 2 ? LAWN_DENSER : 1) * PATCH * PATCH);
  const out = new Float32Array(count * 4);
  const [p, q] = [i & 0xffff, j & 0xffff];
  const [fromX, fromZ] = [hash(p, q, 1201), hash(p, q, 1203)];
  let n = 0;
  for (let k = 0; k < count; k++) {
    // every first part of this series is spread evenly over the square; a little off its place, so no rows show
    const off = 0.7 / Math.sqrt(k + 1);
    const u = part(fromX + k * 0.7548776662 + off * (hash(p + k, q, 1205) - 0.5)) * SQUARES;
    const v = part(fromZ + k * 0.569840291 + off * (hash(p, q + k, 1207) - 0.5)) * SQUARES;
    const [a, b] = [Math.min(SQUARES - 1, Math.floor(u)), Math.min(SQUARES - 1, Math.floor(v))];
    const at = b * (SQUARES + 1) + a;
    const [g00, g10, g01, g11] = [corners[at], corners[at + 1], corners[at + SQUARES + 1], corners[at + SQUARES + 2]];
    if (!g00 || !g10 || !g01 || !g11) continue;
    const [s, t] = [u - a, v - b];
    const [w00, w10, w01, w11] = [(1 - s) * (1 - t), s * (1 - t), (1 - s) * t, s * t];
    const grass = g00.grass * w00 + g10.grass * w10 + g01.grass * w01 + g11.grass * w11;
    const forest = g00.forest * w00 + g10.forest * w10 + g01.forest * w01 + g11.forest * w11;
    // the lawn thins out where the land cover changes
    if (g00.clear * w00 + g10.clear * w10 + g01.clear * w01 + g11.clear * w11 < 0.35 || grass + 0.9 * forest < 0.45 + 0.4 * hash(p + k, q - k, 1209)) continue;
    const lawn = (s < 0.5 ? (t < 0.5 ? g00 : g01) : t < 0.5 ? g10 : g11).lawn;
    out[n++] = x0 + u * side;
    out[n++] = g00.y * w00 + g10.y * w10 + g01.y * w01 + g11.y * w11;
    out[n++] = z0 + v * side;
    out[n++] = (lawn ? 2 : forest > grass ? 1 : 0) + (k + 0.5) / count;
  }
  return { tufts: out.slice(0, n), complete };
}

/** A tuft at the origin, one unit wide and high: three cards around its middle that open upwards. `uv`: across, up; the normal of a card is the way it opens (the light takes the ground's). */
export function tuftGeometry(): BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2 + 0.3;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]] as const) {
      const out = 0.08 + 0.3 * v;
      pos.push(c * (u - 0.5) - s * out, v, s * (u - 0.5) + c * out);
      nor.push(-s, 0, c);
      uv.push(u, v);
    }
    index.push(4 * k, 4 * k + 1, 4 * k + 2, 4 * k, 4 * k + 2, 4 * k + 3);
  }
  const g = new BufferGeometry();
  g.setIndex(index);
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  return g;
}

const VERTEX_HEAD = /* glsl */ `
attribute vec4 vtTuft;
uniform vec2 vtGrassReach;
uniform float vtBlooms;
uniform float vtTime;
uniform float vtSnow;
uniform sampler2D vtDetB;
varying vec3 vtBlade;
varying vec4 vtBunch;
varying vec3 vtPetal;
${GRASS_TINT_GLSL}
${LAWN_TINT_GLSL}
${SNOW_LIE_GLSL}`;

const VERTEX_BODY = /* glsl */ `
  {
    float kind = floor(vtTuft.w);
    float rank = fract(vtTuft.w);
    bool lawn = kind > 1.5;
    vec2 p = vtTuft.xz;
    // a random number of its own
    float s = fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
    float dist = distance(p, cameraPosition.xz);
    // fewer with the distance, and wider ones
    float share = dist < ${DENSE.toFixed(1)} ? 1.0 : pow(${DENSE.toFixed(1)} / dist, ${FALL.toFixed(2)});
    float stands = clamp((share - rank) / (0.15 * share), 0.0, 1.0) * (1.0 - smoothstep(vtGrassReach.x * 0.7, vtGrassReach.x, dist));
    // tall and short grass side by side
    float near = texture2D(vtDetB, p * (1.0 / 11.3)).a;
    float broad = texture2D(vtDetB, p * (1.0 / 47.0) + 0.31).a;
    float tall = 0.55 + 1.1 * smoothstep(0.25, 0.8, 0.55 * near + 0.45 * broad);
    vec2 size = lawn ? vec2(0.2, 0.07) : vec2(0.42, 0.23 * tall);
    size.y *= 0.75 + 0.5 * fract(s * 17.0);
    // which bunch: ears where the grass is tall, flowers in places
    float pick = fract(s * 71.0);
    float flowers = vtBlooms * smoothstep(0.52, 0.7, texture2D(vtDetB, mat2(0.6, -0.8, 0.8, 0.6) * p * (1.0 / 31.0) + 0.7).a);
    float bunch = lawn ? 0.0 : 1.0;
    if (kind != 1.0 && pick < (lawn ? 0.12 : 0.3) * flowers) {
      // (on one of its cards)
      if (gl_VertexID < 4) bunch = 3.0;
      if (lawn) size.y *= 1.3;
    } else if (!lawn && kind < 0.5 && fract(s * 131.0) < 0.5 * (tall - 0.75)) bunch = 2.0;
    // the snow at the tuft, from the ground's own noise: most of the grass lies under it
    float lie = 0.0;
    if (vtSnow > 0.0) {
      lie = vtSnow * vtSnowLie(texture2D(vtDetB, p * (1.0 / 730.0)).b, texture2D(vtDetB, mat2(0.6, -0.8, 0.8, 0.6) * p * (1.0 / 83.0) + 0.53).a, near, 0.5, 0.0);
      stands *= lawn ? 1.0 - smoothstep(0.1, 0.4, lie) : step(fract(s * 61.0), 1.0 - 0.8 * lie);
      size *= 1.0 - 0.35 * lie;
      if (bunch > 2.5) bunch = lawn ? 0.0 : 1.0;
    }
    size.x *= min(2.4, inversesqrt(share)) * (0.8 + 0.4 * fract(s * 37.0));
    float a = s * 251.3;
    float c = cos(a), n = sin(a);
    // (short blades lie flatter)
    vec3 q = position + normal * (lawn ? 0.35 * position.y : 0.0);
    q = vec3(c * q.x - n * q.z, q.y, n * q.x + c * q.z) * size.xyx;
    q.y *= stands;
    q.xz *= step(0.001, stands);
    // gusts run over the grass
    float gust = sin(vtTime * 1.7 + p.x * 0.35 + p.y * 0.21) + 0.5 * sin(vtTime * 4.3 + s * 40.0);
    q.xz += vec2(0.8, 0.5) * (0.35 + gust) * 0.16 * q.y * position.y;
    transformed = vtTuft.xyz + q;
    vec3 tint = kind == 1.0 ? ${FOREST_FLOOR_GLSL} : vtGrassTint(p, vtTuft.y, 0.0);
    if (lawn) tint = vtLawnTint(tint);
    // (no flowers: the season of bare trees)
    if (kind != 1.0) tint = vtWinterGrass(tint, 1.0 - vtBlooms);
    vtBlade = tint * (0.84 + 0.32 * fract(s * 53.0));
    // what the snow leaves of it is dry, with frost at the tips
    vtBlade = mix(vtBlade, vec3(0.17, 0.15, 0.075), (lawn ? 0.25 : 0.6) * vtSnow);
    vtBunch = vec4(((s < 0.5 ? uv.x : 1.0 - uv.x) + bunch) * ${(1 / BUNCHES).toFixed(4)}, uv.y, uv.y, 0.55 * vtSnow * lie);
    float which = fract(s * 211.0 + 0.6 * broad);
    vtPetal = which < 0.5 ? vec3(0.78, 0.78, 0.74) : which < 0.85 ? vec3(0.72, 0.5, 0.03) : vec3(0.36, 0.2, 0.55);
  }`;

const FRAGMENT_HEAD = /* glsl */ `
uniform sampler2D vtGrassPicture;
varying vec3 vtBlade;
varying vec4 vtBunch;
varying vec3 vtPetal;
const vec3 vtGrassSky = ${GRASS_SKY_GLSL};`;

const COLOUR = /* glsl */ `
  {
    vec4 g = texture2D(vtGrassPicture, vtBunch.xy);
    // (far away a blade is thinner than a pixel: there the mean of the cover counts)
    float cover = clamp((g.a - 0.36) / max(fwidth(g.a), 0.22) + 0.5, 0.0, 1.0);
    #ifndef VT_MSAA
      cover = step(0.5, cover);
    #endif
    if (cover < 0.06) discard;
    diffuseColor.a = cover;
    vec3 green = vtBlade * 2.15 * g.r * (1.0 + (g.g - 0.3) * vec3(1.25, 0.35, -0.1));
    vec3 bloom = mix(vec3(0.7, 0.45, 0.03), vtPetal, smoothstep(0.6, 0.9, g.b)) * 1.7 * g.r;
    diffuseColor.rgb = mix(mix(green, bloom, smoothstep(0.2, 0.5, g.b)), ${SNOW_GLSL}, vtBunch.w * smoothstep(0.35, 1.0, vtBunch.z));
  }`;

// the sun on blades: like on the ground, but a low one lights them from the side too, and shines through them from behind
const LIGHT = /* glsl */ `
void vtGrassDirect(const in IncidentLight light, const in vec3 at, const in vec3 n, const in vec3 eye, const in vec3 coat, const in LambertMaterial material, inout ReflectedLight reflected) {
  float up = saturate(dot(n, light.direction));
  float against = saturate(-dot(eye, light.direction));
  float low = 1.0 - up;
  vec3 lit = material.diffuseColor * (up + 0.3 * low * low + low * vtBunch.z * 1.1 * against * against * against * vec3(1.25, 1.2, 0.5));
  reflected.directDiffuse += lit * light.color * RECIPROCAL_PI;
}
#undef RE_Direct
#define RE_Direct vtGrassDirect`;

export interface GrassSource {
  ground: (x: number, z: number) => GrassGround | undefined;
  /** Changes when terrain or land cover near the camera are loaded (within `PATCHES_KEPT`). */
  version: () => number;
  /** The tiling detail texture of the ground (its large-scale noise). */
  detail: () => Texture | undefined;
}

/** A camera over the grass, and what it sees when that is known (`StreamView`); without it, all around it is drawn. */
export type GrassEye = Point3Like & { camera?: Camera; inView?: (box: Box3Like) => boolean };

interface Patch {
  readonly tufts: Float32Array;
  readonly version: number;
}

/** A patch in reach of a camera. */
interface Square {
  readonly key: number;
  readonly i: number;
  readonly j: number;
  /** To the nearest camera, m. */
  d: number;
}

const keyOf = (i: number, j: number): number => (i + 0x100000) * 0x200000 + j + 0x100000;

/** From where, and which way, a camera looked. */
interface Look {
  readonly at: Vector3;
  readonly way: Vector3;
  fov: number;
}

export class Grass {
  readonly mesh: Mesh<InstancedBufferGeometry, MeshLambertMaterial>;
  private readonly patches = new Map<number, Patch>();
  private readonly uniforms = { vtGrassReach: { value: { x: 0, y: 0 } }, vtBlooms: { value: 1 }, vtDetB: { value: null as Texture | null }, vtGrassPicture: { value: null as Texture | null } };
  private room = 0;
  private level: Detail | undefined;
  /** The patches in reach, for the squares that the cameras are over and the ground's version; and those of them that must still be planted, the nearest last. */
  private wanted: Square[] = [];
  private missing: Square[] = [];
  private over: number[] = [];
  private version = NaN;
  /** The squares at the last look for patches to forget. */
  private lastOver: number[] = [];
  /** From where the drawn tufts were gathered. */
  private readonly looks: Look[] = [];
  /** Patches in reach were still to be planted, or planted again, at the last update. */
  planting = false;
  private dirty = true;
  /** The cameras near enough to the ground to see the grass. */
  private readonly low: GrassEye[] = [];
  private readonly way = new Vector3();

  /** Whether flowers stand in the grass: not while the trees are bare. */
  set blooms(on: boolean) {
    this.uniforms.vtBlooms.value = on ? 1 : 0;
  }

  /** `fade`: patches the material like the rest of the world (lighting.ts; it also brings the time). */
  constructor(fade?: (m: Material) => void) {
    const base = tuftGeometry();
    const g = new InstancedBufferGeometry();
    g.setIndex(base.getIndex());
    for (const name of ['position', 'normal', 'uv']) g.setAttribute(name, base.getAttribute(name));
    g.instanceCount = 0;
    const m = new MeshLambertMaterial({ color: 0xffffff, side: DoubleSide, alphaToCoverage: true });
    m.name = 'grass';
    m.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms, renderer: WebGLRenderer) => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>${VERTEX_HEAD}`).replace('#include <begin_vertex>', `#include <begin_vertex>${VERTEX_BODY}`);
      const f = shader.fragmentShader
        .replace('#include <common>', `#include <common>${FRAGMENT_HEAD}`)
        .replace('#include <color_fragment>', `#include <color_fragment>${COLOUR}`)
        .replace('#include <lights_lambert_pars_fragment>', `#include <lights_lambert_pars_fragment>${LIGHT}`)
        .replace('#include <aomap_fragment>', '#include <aomap_fragment>\n  reflectedLight.indirectDiffuse *= vtGrassSky;')
        // both faces of a blade take the light from above, like the ground
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n  normal = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);');
      shader.fragmentShader = renderer.getContext().getContextAttributes()?.antialias ? `#define VT_MSAA\n${f}` : f;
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
  update(eyes: readonly GrassEye[], level: Detail, src: GrassSource, coveredMs?: number): void {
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
    this.uniforms.vtGrassPicture.value ??= grassTexture();
    this.uniforms.vtDetB.value = detail;
    this.uniforms.vtGrassReach.value.x = reach;
    const version = src.version();
    if (version !== this.version || !isOver(low, this.over)) {
      this.version = version;
      this.over = squaresUnder(low);
      this.wanted = this.squaresNear(low, reach);
      // new ones before those that only may have changed
      this.missing = this.wanted.filter((w) => this.patches.get(w.key)?.version !== version).sort((a, b) => Number(this.patches.has(b.key)) - Number(this.patches.has(a.key)) || b.d - a.d);
      this.dirty = true;
    }
    const { missing } = this;
    const t0 = performance.now();
    for (let done = 0; missing.length; done++) {
      // (the first one always: a slow computer comes to an end too)
      if (coveredMs === undefined ? done >= PATCHES_PER_FRAME : done && performance.now() - t0 > coveredMs) break;
      const w = missing.pop()!;
      const { tufts } = plantPatch(w.i, w.j, density, src.ground);
      const old = this.patches.get(w.key)?.tufts;
      this.patches.set(w.key, { tufts, version });
      if (!old || old.length !== tufts.length || old.some((v, i) => v !== tufts[i])) this.dirty = true;
    }
    this.planting = missing.length > 0;
    if (this.dirty || this.strayed(low)) {
      this.dirty = false;
      this.gather(low);
    }
    this.mesh.visible = this.mesh.geometry.instanceCount > 0;
  }

  /** The patches in reach of the cameras, each once. */
  private squaresNear(eyes: readonly GrassEye[], reach: number): Square[] {
    const all = new Map<number, Square>();
    const r = Math.ceil(reach / PATCH);
    for (const eye of eyes) {
      const [ci, cj] = [Math.floor(eye.x / PATCH), Math.floor(eye.z / PATCH)];
      for (let j = cj - r; j <= cj + r; j++)
        for (let i = ci - r; i <= ci + r; i++) {
          const d = distanceTo(i, j, eye);
          if (d >= reach) continue;
          const key = keyOf(i, j);
          const had = all.get(key);
          if (had) had.d = Math.min(had.d, d);
          else all.set(key, { key, i, j, d });
        }
    }
    return [...all.values()];
  }

  /** Whether a camera has moved or turned so far that others of the tufts are seen. */
  private strayed(eyes: readonly GrassEye[]): boolean {
    if (eyes.length !== this.looks.length) return true;
    for (let i = 0; i < eyes.length; i++) {
      const { camera, x, y, z } = eyes[i]!;
      const look = this.looks[i]!;
      if (Math.hypot(x - look.at.x, y - look.at.y, z - look.at.z) > MOVED) return true;
      if (camera && (camera.getWorldDirection(this.way).dot(look.way) < Math.cos(TURNED) || Math.abs(fovOf(camera) - look.fov) > 2)) return true;
    }
    return false;
  }

  /** Forgets the patches far from all cameras, also while the grass is not drawn: their ground may load again without a new version. */
  private forget(eyes: readonly Point3Like[]): void {
    if (isOver(eyes, this.lastOver)) return;
    this.lastOver = squaresUnder(eyes);
    for (const k of this.patches.keys()) {
      const i = Math.floor(k / 0x200000) - 0x100000;
      const j = (k % 0x200000) - 0x100000;
      if (nearestEye(eyes, (i + 0.5) * PATCH, (j + 0.5) * PATCH) > PATCHES_KEPT) {
        this.patches.delete(k);
        this.version = NaN;
      }
    }
  }

  /** Puts the tufts that the cameras see into the buffer, as many of each patch as stand at its distance, the nearest first (they hide the others). */
  private gather(eyes: readonly GrassEye[]): void {
    this.looks.length = 0;
    for (const { camera, x, y, z } of eyes) this.looks.push({ at: new Vector3(x, y, z), way: camera ? camera.getWorldDirection(new Vector3()) : new Vector3(), fov: camera ? fovOf(camera) : 0 });
    const parts: { d: number; tufts: Float32Array }[] = [];
    let n = 0;
    for (const w of this.wanted) {
      const tufts = this.patches.get(w.key)?.tufts;
      if (!tufts?.length) continue;
      let d = Infinity;
      for (const eye of eyes) {
        const to = distanceTo(w.i, w.j, eye);
        if (to >= d) continue;
        // (wider than the view: the camera may turn and move until the next time)
        const by = MOVED + 0.5 + (to + PATCH) * TURNED;
        const box = { minX: w.i * PATCH - by, maxX: (w.i + 1) * PATCH + by, minY: tufts[1]! - 5, maxY: tufts[1]! + 5, minZ: w.j * PATCH - by, maxZ: (w.j + 1) * PATCH + by };
        if (!eye.inView || eye.inView(box)) d = to;
      }
      if (d === Infinity) continue;
      const count = this.standing(tufts, shareAt(Math.max(0, d - MOVED)));
      parts.push({ d, tufts: count * 4 < tufts.length ? tufts.subarray(0, count * 4) : tufts });
      n += count;
    }
    parts.sort((a, b) => a.d - b.d);
    this.fill(parts, n);
  }

  /** How many of the tufts have a rank below `share`: they are in the order of their ranks. */
  private standing(tufts: Float32Array, share: number): number {
    if (share >= 1) return tufts.length / 4;
    let [from, to] = [0, tufts.length / 4];
    while (from < to) {
      const m = (from + to) >> 1;
      if (tufts[m * 4 + 3]! % 1 < share) from = m + 1;
      else to = m;
    }
    return from;
  }

  private fill(parts: readonly { tufts: Float32Array }[], n: number): void {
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
    if (a && n) {
      let o = 0;
      for (const { tufts } of parts) {
        (a.array as Float32Array).set(tufts, o);
        o += tufts.length;
      }
      a.clearUpdateRanges();
      a.addUpdateRange(0, o);
      a.needsUpdate = true;
    }
    g.instanceCount = n;
  }

  clear(): void {
    this.patches.clear();
    this.wanted = [];
    this.missing = [];
    this.version = NaN;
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

/** From a point in plan to patch (i, j), m. */
const distanceTo = (i: number, j: number, { x, z }: Point3Like): number => Math.hypot(Math.max(i * PATCH - x, 0, x - (i + 1) * PATCH), Math.max(j * PATCH - z, 0, z - (j + 1) * PATCH));

/** The squares that the cameras are over. */
const squaresUnder = (eyes: readonly Point3Like[]): number[] => eyes.map((e) => keyOf(Math.floor(e.x / PATCH), Math.floor(e.z / PATCH)));

/** Whether the cameras are still over `squares`. */
function isOver(eyes: readonly Point3Like[], squares: readonly number[]): boolean {
  if (eyes.length !== squares.length) return false;
  for (let i = 0; i < eyes.length; i++) if (squares[i] !== keyOf(Math.floor(eyes[i]!.x / PATCH), Math.floor(eyes[i]!.z / PATCH))) return false;
  return true;
}

const fovOf = (camera: Camera): number => (camera as { fov?: number }).fov ?? 0;

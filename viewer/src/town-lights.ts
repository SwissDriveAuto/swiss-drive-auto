/**
 * The lit windows of a town by night, for the shaders of the buildings.
 *
 * - **Close by** the facades light their own windows (facade-material.ts): each
 *   window by its place in the wall, each house more or less by its seed
 *   (`homeLight`), so the same ones are lit every time.
 * - **From afar** a window is less than a pixel, and the simple far boxes have
 *   none. `vtTownLights` then draws points of light on the walls, the same on
 *   detailed buildings and far boxes, so no dark ring shows where one takes over
 *   from the other. One window stands for a cell of the wall that grows with
 *   the distance, and shines for all of it: the light of a wall stays the same,
 *   a point is never smaller than a pixel, and coming closer only adds more
 *   points to those already there.
 */
import type { Material } from 'three';
import { isAirportCode } from '../../tools/map/airport-style.ts';
import { FACADE_MATERIALS, FACADE_UNIT, GRAND_CODE, roomForWindows, unpackStyle, type FacadeMaterial } from '../../tools/map/facade-style.ts';
import { shaderTables } from './shader-tables.ts';

/** The share of the windows lit in the evening, per wall material, in a house as busy as most. */
const LIT: Readonly<Record<FacadeMaterial, number>> = { plaster: 0.42, stone: 0.36, wood: 0.36, industrial: 0.2, modern: 0.46, shed: 0, block: 0.5, town: 0.46 };
/** The share of the houses where nobody is at home. */
const AWAY = 0.1;
/** The same mean on the walls from afar: the share of the cells of `CELL` m with a lit window. */
const TOWN_LIT = 0.3;
const CELL = 3;
/** A wall whose lower edge is higher than this over the ground stands on a roof and lights no ground, m. */
const ABOVE_GROUND = 2.5;

const f = (v: number): string => (Number.isInteger(v) ? `${v}.0` : `${v}`);

/** The share of its windows a building lights, 0 … 1, from its style code's material and seed. As `vtHomeLight` in the shader. */
export function homeLight(material: number, seed: number): number {
  const busy = (seed * 0.618034) % 1;
  return busy < AWAY ? 0 : LIT[FACADE_MATERIALS[material] ?? 'shed'] * (0.5 + busy);
}

const TABLES = shaderTables({ VT_LIT: FACADE_MATERIALS.map((m) => LIT[m]) });
/** What `WINDOW_LIGHT_GLSL` reads. */
export const WINDOW_LIGHT_UNIFORMS = TABLES.uniforms;

/** The light of a building's rooms (`vtWindowLight`, black by day, is declared with the lamps' light, lamp-light.ts). */
export const WINDOW_LIGHT_GLSL = /* glsl */ `
${TABLES.glsl}float vtHomeLight(int material, float seed) {
  float busy = fract(seed * 0.618034);
  return busy < ${f(AWAY)} ? 0.0 : VT_LIT[material] * (0.5 + busy);
}
// lamps differ from room to room: from candle light to a bright kitchen
vec3 vtRoomColour(float h) {
  return vtWindowLight * mix(vec3(1.0, 0.72, 0.42), vec3(1.0, 1.18, 1.5), h * h * h) * (0.7 + 0.5 * fract(h * 7.3));
}`;

/** `vtTownLights(n, q, pw)`: the light of the windows from afar on a wall with the world normal `n`; `q` = `vtTownPlace(p, n)` at the world position `p`, and `pw` the metres of a pixel there. */
export const TOWN_LIGHTS_GLSL = /* glsl */ `
float vtTownHash(vec3 c) {
  return fract(sin(dot(vec3(mod(c.xy, 1024.0), c.z), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
}
// along the wall and up; walls behind each other are shifted, so they do not repeat one pattern
vec2 vtTownPlace(vec3 p, vec3 n) {
  vec2 out2 = normalize(n.xz + vec2(1e-5, 0.0));
  return vec2(dot(p.xz, vec2(-out2.y, out2.x)) + 1.7 * dot(p.xz, out2), p.y);
}
vec3 vtTownDots(vec2 q, float pw, float level) {
  float side = ${f(CELL)} * exp2(level);
  vec2 cell = floor(q / side);
  // the window that shines for the cell: also at every finer level
  vec2 w = cell;
  for (float l = level; l > 0.5; l -= 1.0) {
    float h = vtTownHash(vec3(w, l)) * 4.0;
    w = w * 2.0 + vec2(mod(floor(h), 2.0), step(2.0, h));
  }
  float h = vtTownHash(vec3(w, 21.0));
  if (h > ${f(TOWN_LIT)}) return vec3(0.0);
  float r = max(0.62, 0.85 * pw);
  vec2 centre = clamp((w + 0.5) * ${f(CELL)} + 0.7 * (vec2(fract(h * 91.7), fract(h * 57.3)) - 0.5), cell * side + min(r, 0.5 * side), (cell + 1.0) * side - min(r, 0.5 * side));
  vec2 d = (q - centre) / r;
  return vtRoomColour(fract(h * 33.1)) * (exp(-dot(d, d)) * min(1.7, 0.68 * exp2(2.0 * level) / (r * r)));
}
vec3 vtTownLights(vec3 n, vec2 q, float pw) {
  float wall = 1.0 - smoothstep(0.3, 0.6, abs(n.y));
  if (wall <= 0.0) return vec3(0.0);
  // the cells are at least 4 pixels wide
  float level = clamp(log2(4.0 * pw / ${f(CELL)}), 0.0, 6.0);
  float l = floor(level);
  vec3 dots = mix(vtTownDots(q, pw, l), vtTownDots(q, pw, l + 1.0), level - l);
  // very far off, where a wall is a pixel or two: its mean
  return wall * mix(dots, vtWindowLight * 0.07, smoothstep(3.0, 9.0, pw));
}`;

/**
 * Lets the walls of a material without windows of its own (the far boxes, the
 * coloured and plain looks) shine by night: from afar the points of light of
 * the facades, close by a faint glow. Call it before lighting.ts patches the
 * material.
 */
export function townLightsOn(material: Material): void {
  const previous = material.onBeforeCompile;
  const previousKey = material.customProgramCacheKey;
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer);
    Object.assign(shader.uniforms, WINDOW_LIGHT_UNIFORMS);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${WINDOW_LIGHT_GLSL}${TOWN_LIGHTS_GLSL}`)
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
  if (vtWindowLight.r > 0.0) {
    vec3 n = (vec4(normal, 0.0) * viewMatrix).xyz;
    vec2 q = vtTownPlace(vtWorldPos, n);
    float pw = max(max(fwidth(q.x), fwidth(q.y)), 0.01);
    vec3 glow = vtWindowLight * (0.05 - 0.05 * smoothstep(0.3, 0.6, abs(n.y)));
    totalEmissiveRadiance += mix(glow, vtTownLights(n, q, pw), smoothstep(0.25, 0.8, pw));
  }`,
      );
  };
  material.customProgramCacheKey = () => `${previousKey.call(material)}|vt-town`;
}

/**
 * What the windows of a building tile's walls light on the ground, per piece
 * of wall that stands on it (lamp-light.ts `SPILL_STRIDE`): from the
 * attributes the facades are drawn from. Hidden buildings have none, and
 * neither has a wall without room for windows or one that stands on a roof,
 * nor one where the ground's height (`terrain`) is not known yet.
 */
export function windowSpill(position: ArrayLike<number>, facade: ArrayLike<number>, shape: ArrayLike<number>, index: ArrayLike<number>, terrain: (x: number, z: number) => number | undefined, look?: ArrayLike<number>): Float32Array {
  const out: number[] = [];
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i]!;
    const b = index[i + 1]!;
    const c = index[i + 2]!;
    // no triangle (hidden), or a wall without a facade: 0, and -1 on a church and a representative building
    const long = facade[a * 4 + 3]!;
    if (a === b || long === 0 || long === -1) continue;
    const code = Math.round(shape[a * 4 + 3]!);
    // (the walls of airports throw none: the lowest point of these buildings tells nothing about their ground)
    if (isAirportCode(code)) continue;
    // (and a church lights no homes)
    if (long < 0 && unpackStyle(code).storey < GRAND_CODE) continue;
    const strength = homeLight(code & 7, code >> 7);
    if (!strength) continue;
    let left = a;
    let right = a;
    let feet = 0;
    let foot = Infinity;
    for (const v of [a, b, c]) {
      const lift = (facade[v * 4 + 1]! - facade[v * 4 + 2]!) * FACADE_UNIT;
      if (lift < 1) feet++;
      foot = Math.min(foot, position[v * 3 + 1]! - lift);
      if (facade[v * 4]! < facade[left * 4]!) left = v;
      if (facade[v * 4]! > facade[right * 4]!) right = v;
    }
    // (the triangle with the lower edge: the wall's other one has only a corner down there)
    if (feet < 2) continue;
    const [ax, az, bx, bz] = [position[left * 3]!, position[left * 3 + 2]!, position[right * 3]!, position[right * 3 + 2]!];
    const length = Math.hypot(bx - ax, bz - az);
    // (a sliver of a wall)
    if (length < 0.5) continue;
    // the walls of swissBUILDINGS3D reach some metres into the ground: the light lies on the terrain
    const land = terrain((ax + bx) / 2, (az + bz) / 2);
    if (land === undefined || foot - land > ABOVE_GROUND) continue;
    const ground = Math.max(foot, land);
    const base = position[a * 3 + 1]! - facade[a * 4 + 1]! * FACADE_UNIT;
    if (!roomForWindows(code, long * FACADE_UNIT, shape[a * 4]! * FACADE_UNIT, shape[a * 4 + 2]! * FACADE_UNIT, ground - base, look && [look[a * 2]!, look[a * 2 + 1]!])) continue;
    // out of the wall: the triangles face outwards
    const e = [position[b * 3]! - position[a * 3]!, position[b * 3 + 1]! - position[a * 3 + 1]!, position[b * 3 + 2]! - position[a * 3 + 2]!] as const;
    const g = [position[c * 3]! - position[a * 3]!, position[c * 3 + 1]! - position[a * 3 + 1]!, position[c * 3 + 2]! - position[a * 3 + 2]!] as const;
    const nx = e[1] * g[2] - e[2] * g[1];
    const nz = e[0] * g[1] - e[1] * g[0];
    const n = Math.hypot(nx, nz);
    if (n < 1e-6) continue;
    out.push(ax, az, bx, bz, ground, nx / n, nz / n, strength);
  }
  return Float32Array.from(out);
}

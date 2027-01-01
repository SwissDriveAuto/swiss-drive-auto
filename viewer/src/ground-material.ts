/**
 * The game look of the ground: terrain shaded from the land cover of the
 * world package (tools/map/world/ground-format.ts) instead of the aerial
 * imagery. Per terrain tile one lit Lambert material (it takes the sun,
 * the sky light and the shadows of the scene like everything else) whose
 * shader
 *
 * - reads the tile's two land-cover planes (share of forest, rock, scree,
 *   snow, water, wetland, gravel and asphalt per 2 m at the finest level;
 *   grass is the rest; in a tile with a public park a third one says which of it
 *   is mown), with the lookup wobbled by noise and the shares
 *   sharpened near the camera, so borders are soft but not blurred;
 * - adds rock on steep faces (more than about 45°) and alpine grass and snow
 *   with height;
 * - colours every surface from a small palette varied by two large noise
 *   scales (fields, hill sides), times tiling detail from two procedural
 *   textures made here at load time (grass, tree crowns seen from above,
 *   rock, pebbles, scree, snow, noise; no downloaded assets), each sampled at
 *   two scales and turned against each other so the tiling does not show;
 *   rock is projected from three sides on steep faces;
 * - close up lays photographs of real slabs, gravel and grass on them, with
 *   their relief (photo-surfaces.ts; at the qualities that have them): one
 *   lookup, of what there is most of at a place;
 * - draws water dark, with small drifting waves (water-waves.ts) that mirror
 *   the sky and what stands at the shore (water-mirror.ts) by a Fresnel term
 *   and glint in the sun (the time and the sun's direction are lighting.ts's
 *   shared uniforms);
 * - with the shared snow amount `vtSnow` (the setting "Xmas Edition") gives
 *   part of the grass, forest floor, wetland, gravel and scree to the snow
 *   share; steep faces, water and paving keep theirs;
 * - with `GroundLook.bare` colours the broadleaf forest seen from afar
 *   grey-brown, as its trees without leaves (the setting "Season of the trees").
 *
 * The tiles' own vertex normals are computed from their height grid when the
 * material is first used (`gridNormals`); their uv (north-west at 0, 0) maps
 * the land cover as it maps the aerial image.
 */
import { BufferAttribute, DataTexture, LinearFilter, LinearMipmapLinearFilter, MeshLambertMaterial, NoColorSpace, RedFormat, RGFormat, RGBAFormat, UnsignedByteType, type PixelFormat, type BufferGeometry, type Texture } from 'three';
import type { GroundTile } from '../../tools/map/world/ground-format.ts';
import { rowTexels, vineBandsGlsl } from './vine-rows.ts';
import { PHOTO_GLSL, photoLayer, photoScale, photoUniforms } from './photo-surfaces.ts';
import { SKY_PHOTO_GLSL, skyPhotoUniforms } from './sky-photo.ts';
import { WATER_MIRROR_GLSL, waterMirrorUniforms } from './water-mirror.ts';
import { WAVE_PEAK, WAVE_SIZE, waveSlopes } from './water-waves.ts';
import { byte, cellular, fbm, hash, noise, tilingTexture, wrap } from './procedural.ts';

/** Side of the procedural detail textures, px (two RGBA8 with mipmaps: about 0.7 MB of GPU memory). */
export const DETAIL_SIZE = 256;

/** Nearest feature point of a tiling cellular pattern: its offset from (x, y) in cells, its distance, the second distance and its hash. */
function nearestCell(x: number, y: number, cells: number, seed: number): { dx: number; dy: number; f1: number; f2: number; id: number } {
  const fx = x * cells;
  const fy = y * cells;
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  let best = { dx: 0, dy: 0, f1: 9, f2: 9, id: 0 };
  for (let j = -1; j <= 1; j++)
    for (let i = -1; i <= 1; i++) {
      const cx = wrap(ix + i, cells);
      const cy = wrap(iy + j, cells);
      const px = ix + i + 0.15 + 0.7 * hash(cx, cy, seed);
      const py = iy + j + 0.15 + 0.7 * hash(cx, cy, seed + 1);
      const d = Math.hypot(px - fx, py - fy);
      if (d < best.f1) best = { dx: fx - px, dy: fy - py, f1: d, f2: best.f1, id: hash(cx, cy, seed + 2) };
      else if (d < best.f2) best.f2 = d;
    }
  return best;
}

/** Paint bent blades into the repeating grass channel, preserving its mean for distant mip levels. */
function paintGrassTufts(a: Uint8Array, size: number): void {
  let sequence = 0;
  const rnd = () => hash(sequence++, size, 83);
  let sum = 0;
  const clamp = (v: number): number => Math.max(0, Math.min(255, Math.round(v)));
  const add = (x: number, y: number, d: number): void => {
    const i = (wrap(y, size) * size + wrap(x, size)) * 4;
    const v = clamp(a[i]! + d);
    sum += v - a[i]!;
    a[i] = v;
  };
  const k = Math.min(1, Math.max(0.5, size / DETAIL_SIZE));
  const tufts = Math.floor((size * size) / 300);
  for (let n = 0; n < tufts; n++) {
    const cx = rnd() * size;
    const cy = rnd() * size;
    const lean = rnd() * 2 * Math.PI;
    const blades = 5 + Math.floor(rnd() * 5);
    for (let b = 0; b < blades; b++) {
      let ang = lean + (rnd() - 0.5) * 1.8;
      const bend = (rnd() - 0.5) * 1.4;
      const len = (6 + rnd() * 12) * k;
      const w0 = 0.8 + rnd() * 0.9 * k;
      const steps = Math.ceil(len / 0.7);
      let x = cx + (rnd() - 0.5) * 3 * k;
      let y = cy + (rnd() - 0.5) * 2 * k;
      for (let j = 0; j < steps; j++) {
        const u = j / steps;
        ang += bend / steps;
        x += Math.cos(ang) * 0.7;
        y += Math.sin(ang) * 0.7;
        const w = (1 - u) * w0;
        const d = -24 * (1 - u) * (1 - u) * (1 - u) + 62 * u * u;
        const px = Math.floor(x);
        const py = Math.floor(y);
        add(px, py, d);
        if (w > 0.55) add(px + 1, py, d * 0.7);
        if (w > 1.1) add(px, py + 1, d * 0.5);
      }
    }
  }
  const shift = sum / (size * size);
  for (let i = 0, n = size * size * 4; i < n; i += 4) a[i] = clamp(a[i]! - shift);
}

/**
 * The detail textures, values around 0.5 (brightness factors in the shader).
 * A: grass, tree crowns from above (lit from the sun's side), rock, pebbles.
 * B: scree, fields (patches with their own shade, darker margins), large-scale noise, mid-scale noise.
 */
export function groundDetailData(size = DETAIL_SIZE): { a: Uint8Array; b: Uint8Array } {
  const a = new Uint8Array(size * size * 4);
  const b = new Uint8Array(size * size * 4);
  // the sun's side in texture space (u east, v south; sun bearing 130°)
  const sx = 0.77;
  const sy = 0.64;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const o = (y * size + x) * 4;
      // grass: tufts and darker gaps, a little clover-like mottling
      const tuft = cellular(u, v, 24, 3);
      // (features of 4–30 px: still there a few mip levels down, where grass is mostly seen)
      const grass = 0.5 + 1.1 * (fbm(u, v, 8, 4, 1) - 0.5) + 0.3 * (noise(u, v, 48, 2) - 0.5) - 0.22 * (1 - Math.min(1, (tuft.f2 - tuft.f1) * 2.5));
      // tree crowns from above: round, lit on the sun's side, dark gaps between them
      const c = nearestCell(u, v, 6, 11);
      const r = c.f1 / 0.62;
      const crown = r < 1 ? Math.sqrt(1 - r * r) : 0;
      const lit = r < 1 ? (c.dx * sx + c.dy * sy) / Math.max(c.f1, 1e-3) : 0;
      const canopy = 0.18 + crown * (0.5 + 0.25 * lit * Math.min(1, r * 1.5)) * (0.8 + 0.4 * c.id) + 0.12 * (noise(u, v, 96, 13) - 0.5);
      // rock: layered, with fine cracks
      const crack = 1 - Math.min(1, Math.abs(fbm(u, v, 8, 3, 21) - 0.5) / 0.02);
      const rock = 0.5 + 0.34 * (fbm(u * 1.0, v * 2.0, 4, 4, 23) - 0.5) + 0.16 * (noise(u, v, 64, 25) - 0.5) - 0.3 * crack;
      // pebbles
      const p = cellular(u, v, 48, 31);
      const pebbles = 0.32 + 0.45 * Math.min(1, (p.f2 - p.f1) * 4) * (0.55 + 0.45 * p.id) + 0.06 * (noise(u, v, 128, 33) - 0.5);
      a[o] = byte(grass);
      a[o + 1] = byte(canopy);
      a[o + 2] = byte(rock);
      a[o + 3] = byte(pebbles);
      // scree: angular stones of many sizes, shaded on the sun's side
      const s = nearestCell(u, v, 20, 41);
      const edge = Math.min(1, (s.f2 - s.f1) * 3);
      const scree = 0.3 + 0.45 * edge * (0.5 + 0.5 * s.id) + 0.1 * ((s.dx * sx + s.dy * sy) / Math.max(s.f1, 1e-3)) * edge + 0.08 * (noise(u, v, 96, 43) - 0.5);
      // fields: irregular patches, each with its own shade, a darker margin between them
      const f = nearestCell(u + 0.03 * (noise(u, v, 16, 55) - 0.5), v + 0.03 * (noise(u, v, 16, 57) - 0.5), 8, 51);
      const field = (0.15 + 0.8 * f.id) * Math.min(1, (f.f2 - f.f1) * 30);
      b[o] = byte(scree);
      b[o + 1] = byte(field);
      b[o + 2] = byte(0.5 + (fbm(u, v, 4, 5, 61) - 0.5) * 1.7);
      b[o + 3] = byte(0.5 + (fbm(u, v, 8, 3, 71) - 0.5) * 1.5);
    }
  paintGrassTufts(a, size);
  return { a, b };
}

/** Colours (linear) of the surfaces. The sky the water reflects comes from the light look (lighting.ts). */
const PALETTE = {
  grass: [0.084, 0.11, 0.045],
  grassDry: [0.128, 0.14, 0.063],
  grassAlpine: [0.15, 0.14, 0.07],
  /** The mown grass of a park. */
  lawn: [0.063, 0.104, 0.038],
  broadleaf: [0.03, 0.062, 0.016],
  broadleafBare: [0.075, 0.064, 0.052],
  conifer: [0.018, 0.04, 0.02],
  forestFloor: [0.058, 0.073, 0.03],
  rock: [0.17, 0.16, 0.145],
  scree: [0.25, 0.24, 0.22],
  snow: [0.8, 0.84, 0.9],
  water: [0.016, 0.036, 0.034],
  wetland: [0.07, 0.085, 0.03],
  gravel: [0.27, 0.245, 0.2],
  asphalt: [0.225, 0.218, 0.205],
  /** As the road beside it (road-material.ts). */
  tarmac: [0.1, 0.1, 0.1],
} as const;

const vec3 = (c: readonly number[]) => `vec3(${c.map((x) => x.toFixed(4)).join(', ')})`;

/** × the light of the sky on grass: it passes from blade to blade, so the shade on a lawn is lighter and greener than on a stone. Shared with grass.ts. */
export const GRASS_SKY_GLSL = 'vec3(1.36, 1.3, 1.02)';

/** The colour of the ground between a forest's trunks. */
export const FOREST_FLOOR_GLSL = vec3(PALETTE.forestFloor);

/** The colour of snow. */
export const SNOW_GLSL = vec3(PALETTE.snow);

/**
 * `vtSnowLie(macro, mid, fine, blades, k)`: how much of open, level ground the
 * snow covers (0 … 1) at full snow, thinner in patches where grass and earth
 * show. From the ground's noise: `macro` (730 m), `mid` (83 m) and `fine`
 * (11 m) of `vtDetB`, and the grass detail `blades` (blades stick out of the
 * snow). `k`: 0 near … 1 far, where the patches fade into their mean.
 * Shared with the blades of grass.ts, so tufts and ground agree.
 */
export const SNOW_LIE_GLSL = /* glsl */ `
float vtSnowLie(float macro, float mid, float fine, float blades, float k) {
  float n = 0.45 * mid + 0.35 * fine + 0.2 * macro - 0.35 * (blades - 0.5);
  return mix(0.12 + 0.83 * smoothstep(0.3, 0.52, n), 0.78, 0.6 * k);
}`;

/**
 * `vtGrassTint(p, y, k)`: the colour of grass at `p` (plan, m) and height `y`
 * without its fine detail: meadow colour drifting with the fields and hill
 * sides. Shared with the blades of grass.ts, so they match the ground. `k`:
 * 0 near … 1 far. Needs `vtDetB`. `vtGrassTintOf`: the same for who has read
 * the noise `macro`, `macro2` and `mid` already.
 */
export const GRASS_TINT_GLSL = /* glsl */ `
vec3 vtGrassTintOf(vec2 p, float y, float k, float macro, float macro2, float mid) {
  float h = y + (macro - 0.5) * 300.0;
  // drier and browner high up
  vec3 gc = mix(${vec3(PALETTE.grass)}, ${vec3(PALETTE.grassDry)}, smoothstep(0.35, 0.85, macro * 0.6 + macro2 * 0.4));
  gc *= 0.82 + 0.36 * smoothstep(0.2, 0.8, mid);
  // fields in the valleys: mown, grazed and long grass side by side
  float field = texture2D(vtDetB, p * (1.0 / 760.0) + 0.17).g;
  vec3 fieldTint = field < 0.05 ? vec3(0.8, 0.78, 0.6) : mix(vec3(1.18, 1.1, 0.85), vec3(0.85, 0.95, 0.8), field);
  gc *= mix(fieldTint, vec3(1.0), smoothstep(900.0, 1300.0, h) * 0.8 + 0.2 * k);
  return mix(gc, ${vec3(PALETTE.grassAlpine)}, smoothstep(1500.0, 2200.0, h));
}
vec3 vtGrassTint(vec2 p, float y, float k) {
  float macro = texture2D(vtDetB, p * (1.0 / 730.0)).b;
  float macro2 = texture2D(vtDetB, mat2(0.8, -0.6, 0.6, 0.8) * p * (1.0 / 3100.0) + 0.21).b;
  float mid = texture2D(vtDetB, mat2(0.6, -0.8, 0.8, 0.6) * p * (1.0 / 83.0) + 0.53).a;
  return vtGrassTintOf(p, y, k, macro, macro2, mid);
}`;

/**
 * `vtLawnTint(gc)`: the mown grass of a park where the meadow would be `gc`: greener and more even.
 * `vtWinterGrass(c, bare)`: grass of the colour `c` in the season of bare trees (`bare` 1): dull and yellowish.
 * Shared with the blades of grass.ts.
 */
export const LAWN_TINT_GLSL = /* glsl */ `
vec3 vtLawnTint(vec3 gc) {
  return mix(gc, ${vec3(PALETTE.lawn)}, 0.72);
}
vec3 vtWinterGrass(vec3 c, float bare) {
  return mix(c, c.g * vec3(1.12, 1.03, 0.58), 0.6 * bare);
}`;

/**
 * `vtPavement(p, dist, photo, macro, stone)`: the colour of a pavement at `p` (plan, m), `dist` m away: slabs, from
 * the photograph `photo` (`vtPhotoAt` of `slabs`) or drawn here. `macro`: a broad noise; `stone`: the pebbles of `vtDetA`.
 * Shared with the raised pavements of sidewalks.ts. Needs `PHOTO_GLSL`.
 */
export const PAVEMENT_GLSL = /* glsl */ `
vec3 vtPavement(vec2 p, float dist, vec4 photo, float macro, float stone) {
  // slabs of half a metre, each its own shade, joints between them close by
  vec2 slab = p * 2.0 + vec2(0.5 * mod(floor(p.y * 2.0), 2.0), 0.0);
  vec2 joint = abs(fract(slab) - 0.5);
  float tone = fract(sin(dot(floor(slab), vec2(12.9898, 78.233))) * 43758.5453);
  float drawn = (0.8 + 0.4 * stone) * mix(1.0, (0.92 + 0.16 * tone) * (1.0 - 0.3 * smoothstep(0.465, 0.485, max(joint.x, joint.y))), smoothstep(45.0, 12.0, dist));
  vec3 real = photo.x * (1.0 + (photo.w - 0.5) * vec3(0.22, 0.02, -0.24));
  return ${vec3(PALETTE.asphalt)} * mix(vec3(drawn), real, vtPhotoOn) * (0.86 + 0.28 * macro);
}`;

const VERTEX_HEAD = /* glsl */ `
varying vec3 vtGP;
varying vec3 vtGN;
varying vec2 vtGUv;`;

const VERTEX_BODY = /* glsl */ `
  vtGP = (modelMatrix * vec4(transformed, 1.0)).xyz;
  vtGN = normalize(mat3(modelMatrix) * objectNormal);
  vtGUv = uv;`;

const FRAGMENT_HEAD = /* glsl */ `
uniform sampler2D vtLcA;
uniform sampler2D vtLcB;
uniform sampler2D vtDetA;
uniform sampler2D vtDetB;
uniform float vtLcTexel;
uniform float vtBare;
#ifdef VT_LAWN
uniform sampler2D vtLawn;
#endif
#ifdef VT_VINES
uniform sampler2D vtVines;
uniform sampler2D vtRows;
uniform float vtSide;
${vineBandsGlsl(SNOW_GLSL)}
#endif
varying vec3 vtGP;
varying vec3 vtGN;
varying vec2 vtGUv;
float vtWater;
vec3 vtWaterLight;
// the relief of the ground, its slope to the east and to the south
vec2 vtGroundSlope = vec2(0.0);
// how much of the point is grass, for the light of the sky on it
float vtGrassy = 0.0;
${PHOTO_GLSL}
${SKY_PHOTO_GLSL}
${WATER_MIRROR_GLSL}
uniform sampler2D vtWaves;
${PAVEMENT_GLSL}
// a share sharpened into a crisp, noisy edge near the camera (k: 0 sharp … 1 as stored)
float vtSharp(float w, float n, float width, float k) {
  return mix(smoothstep(0.5 - width, 0.5 + width, w + (n - 0.5) * 0.6 * width * 2.0), w, k);
}
${GRASS_TINT_GLSL}
${LAWN_TINT_GLSL}
${SNOW_LIE_GLSL}
// waves as large as steep (their mean slope) on a square side m wide, turned by way and drifting: their slope (xy), and the square of the slopes that are too small to see (z)
vec3 vtWave(mat2 way, float side, float steep, float drift, vec2 p, vec2 px, vec2 py) {
  mat2 m = way * (1.0 / side);
  vec4 w = textureGrad(vtWaves, m * p - vec2(drift / side, 0.0), m * px, m * py);
  float most = steep * ${WAVE_PEAK.toFixed(1)};
  vec2 s = (w.xy * 2.0 - 1.0) * most;
  return vec3(s * way, max(2.0 * w.a * most * most - dot(s, s), 0.0));
}
vec3 vtGroundColour() {
  vec2 p = vtGP.xz;
  vec3 n = normalize(vtGN);
  float dist = length(vtGP - cameraPosition);
  vec4 dA1 = texture2D(vtDetA, p * (1.0 / 6.7));
  vec4 dA2 = texture2D(vtDetA, mat2(0.8, 0.6, -0.6, 0.8) * p * (1.0 / 29.0) + 0.37);
  vec4 dB1 = texture2D(vtDetB, p * (1.0 / 11.3));
  // (sampled outside any branch: a texture lookup in a branch has no reliable derivatives for its mip level)
  float gf = texture2D(vtDetA, mat2(0.6, 0.8, -0.8, 0.6) * p * (1.0 / 0.8) + 0.71).r;
  vec4 dB2 = texture2D(vtDetB, mat2(0.6, -0.8, 0.8, 0.6) * p * (1.0 / 83.0) + 0.53);
  float macro = texture2D(vtDetB, p * (1.0 / 730.0)).b;
  float macro2 = texture2D(vtDetB, mat2(0.8, -0.6, 0.6, 0.8) * p * (1.0 / 3100.0) + 0.21).b;
  float mid = dB2.a;
  // the land cover, its lookup wobbled so borders are not pixel-straight
  vec2 wob = (vec2(dB2.b, mid) - 0.5) * vtLcTexel * 1.6 + (vec2(dB1.a, dA2.a) - 0.5) * vtLcTexel * 0.6;
  vec4 a = texture2D(vtLcA, vtGUv + wob);
  vec4 b = texture2D(vtLcB, vtGUv + wob);
  // what people laid out keeps its straight edges
  vec4 laid = texture2D(vtLcB, vtGUv);
  float k = smoothstep(150.0, 2500.0, dist);
  float forest = vtSharp(a.r, mid * 0.6 + dA2.a * 0.4, 0.18, k);
  float rock = vtSharp(a.g, dB1.a, 0.25, k);
  float scree = vtSharp(a.b, dB1.a, 0.25, k);
  float snow = vtSharp(a.a, mid, 0.2, k);
  float water = vtSharp(b.r, dB2.b, 0.12, k);
  float wet = vtSharp(b.g, mid, 0.25, k);
  // (close by the blades of the grass make its edge)
  float blades = (gf - 0.5) * 0.3 * smoothstep(40.0, 10.0, dist);
  float crisp = mix(0.45, 1.0, smoothstep(12.0, 60.0, dist));
  float gravel = vtSharp(laid.b - blades, mix(0.5, dB1.a, 0.35), 0.16 * crisp, k);
  float asphalt = vtSharp(laid.a - blades, mix(0.5, dB1.a, 0.15), 0.12 * crisp, k);
  // steep faces are rock, except under water, snow and roads
  float steep = smoothstep(0.74, 0.56, n.y + (mid - 0.5) * 0.18);
  float soft = max(0.0, 1.0 - water - snow - asphalt - gravel);
  rock = max(rock, steep * soft);
  forest *= 1.0 - steep * 0.85;
  scree *= 1.0 - steep;
  // snow high up on gentle slopes
  float h = vtGP.y + (macro - 0.5) * 300.0;
  snow = max(snow, smoothstep(2650.0, 2900.0, h) * smoothstep(0.6, 0.8, n.y) * soft);
  float sum = forest + rock + scree + snow + water + wet + gravel + asphalt;
  if (sum > 1.0) {
    forest /= sum; rock /= sum; scree /= sum; snow /= sum; water /= sum; wet /= sum; gravel /= sum; asphalt /= sum;
    sum = 1.0;
  }
  float grass = 1.0 - sum;

  vec3 gc = vtGrassTintOf(p, vtGP.y, k, macro, macro2, mid);
  // close up a finer grass sample too (blades and tufts at a few centimetres)
  float gd = mix(dA1.r, dA2.r, 0.4);
  gd = mix(mix(gd, gf, 0.6), gd, smoothstep(15.0, 60.0, dist));
  // the photograph of what there is most of here (on the line between two the lookup takes their mean: that does not show)
  float paved = step(0.5, asphalt);
  float stony = step(0.5, gravel) * (1.0 - paved);
  vec4 photo = vtPhotoAt(paved * ${photoLayer('slabs')} + stony * ${photoLayer('gravel')} + (1.0 - paved - stony) * ${photoLayer('grass')}, p * (paved * ${photoScale('slabs')} + stony * ${photoScale('gravel')} + (1.0 - paved - stony) * ${photoScale('grass')}));
  float lawnLike = vtPhotoOn * (1.0 - paved - stony);
  gd = mix(gd, clamp(0.5 * photo.x + 0.5 * (gd - 0.5), 0.0, 1.2), lawnLike);
  gc *= 1.0 + lawnLike * (photo.w - 0.5) * vec3(0.7, -0.05, -0.2);
  vtGroundSlope = photo.yz * vtPhotoOn * (paved * 0.8 + 0.55 * stony + 0.7 * lawnLike) * (1.0 - max(water, snow));
#ifdef VT_LAWN
  // (what people laid out keeps its edges)
  float mown = smoothstep(0.2, 0.8, texture2D(vtLawn, vtGUv).r);
  vec3 lawnCol = vtWinterGrass(vtLawnTint(gc), vtBare) * (0.74 + 0.52 * gd);
  gc = mix(vtWinterGrass(gc, vtBare) * (0.55 + 0.9 * gd), lawnCol, mown);
#else
  gc = vtWinterGrass(gc, vtBare) * (0.55 + 0.9 * gd);
#endif
  // forest seen from above: crowns, darker for conifers high up
  float conifers = smoothstep(900.0, 1500.0, h);
  vec3 fc = mix(mix(${vec3(PALETTE.broadleaf)}, ${vec3(PALETTE.broadleafBare)}, vtBare), ${vec3(PALETTE.conifer)}, conifers);
  fc *= (0.45 + 1.1 * dA2.g) * (0.85 + 0.3 * macro);
  // close by the crowns are trees of their own: between them the forest floor, leaf litter and shaded grass
  vec3 floorCol = ${FOREST_FLOOR_GLSL} * (0.45 + 1.1 * gd) * (0.8 + 0.4 * dB1.a);
#ifdef VT_LAWN
  // (the trees of a park stand on its lawn)
  floorCol = mix(floorCol, lawnCol, mown);
#endif
  fc = mix(floorCol, fc, smoothstep(120.0, 700.0, dist));
  // rock: projected from the three sides on steep faces
  float rd = dA1.b;
  if (rock > 0.01) {
    vec3 bw = pow(abs(n), vec3(4.0));
    bw /= bw.x + bw.y + bw.z;
    vec2 q = vec2(p.x, vtGP.y);
    rd = bw.y * mix(dA1.b, dA2.b, 0.4) + bw.x * texture2D(vtDetA, vec2(p.y, vtGP.y) * (1.0 / 9.0)).b + bw.z * texture2D(vtDetA, q * (1.0 / 9.0)).b;
  }
  vec3 rc = ${vec3(PALETTE.rock)} * (0.5 + 1.0 * rd) * (0.85 + 0.3 * macro2);
  vec3 sc = ${vec3(PALETTE.scree)} * (0.55 + 0.9 * dB1.r);
  vec3 snc = ${SNOW_GLSL} * (0.9 + 0.2 * dB2.a);
  vec3 wc = ${vec3(PALETTE.water)} * (0.9 + 0.2 * macro);
  vec3 wlc = mix(${vec3(PALETTE.wetland)} * (0.7 + 0.6 * dA1.r), wc, smoothstep(0.62, 0.7, dB2.a) * 0.7);
  vec3 grc = ${vec3(PALETTE.gravel)} * mix(vec3(0.6 + 0.8 * dA1.a), photo.x * (1.0 + (photo.w - 0.5) * vec3(0.3, 0.0, -0.35)), vtPhotoOn * stony) * (0.9 + 0.2 * mid);
  // pavements and squares; but beside a motorway it is the asphalt of the road, marked with some wetland (class tarmac, ground-format.ts)
  float isTarmac = smoothstep(0.06, 0.13, laid.g / max(laid.a, 0.01)) * step(0.05, laid.a);
  vec3 ac = mix(vtPavement(p, dist, mix(vec4(1.0, 0.0, 0.0, 0.5), photo, paved), macro, dA1.a), ${vec3(PALETTE.tarmac)} * (0.8 + 0.4 * dA1.a) * (0.86 + 0.28 * macro), isTarmac);
  vtGroundSlope *= 1.0 - isTarmac;
  // winter: the snow takes its part of the open ground (no texture lookups in the branch)
  if (vtSnow > 0.0) {
    // (the blades stick out close by only: from afar their fine pattern would shimmer)
    float lie = vtSnow * vtSnowLie(macro, mid, dB1.a, mix(gd, 0.5, smoothstep(30.0, 200.0, dist)), k) * smoothstep(0.55, 0.8, n.y);
    // from afar the forest is its crowns: they hold less than the floor, on any slope
    float lieForest = mix(lie * 0.75, vtSnow * mix(0.17, 0.22, vtBare), smoothstep(120.0, 700.0, dist));
    vec4 taken = vec4(grass, wet, gravel, scree) * lie * vec4(1.0, 0.75, 0.8, 0.7);
    grass -= taken.x; wet -= taken.y; gravel -= taken.z; scree -= taken.w;
    snow += taken.x + taken.y + taken.z + taken.w + forest * lieForest;
    forest *= 1.0 - lieForest;
  }
  vtGrassy = grass + forest * (1.0 - smoothstep(120.0, 700.0, dist));
  vec3 col = gc * grass + fc * forest + rc * rock + sc * scree + snc * snow + wc * water + wlc * wet + grc * gravel + ac * asphalt;
#ifdef VT_VINES
  // (over the snow: the vines stand out of it)
  float planted = smoothstep(0.35, 0.65, texture2D(vtVines, vtGUv).r);
  vec2 rows = texture2D(vtRows, vtGUv).rg;
  col = mix(col, vtVineBands(col, vtGUv * vtSide, rows, dFdx(p), dFdy(p), normalize(vtGP - cameraPosition), dist, n, vtBare, vtDirectSun * smoothstep(0.02, 0.2, vtSunDir.y), vtSnow, (0.6 + 0.8 * dA2.r) * (0.75 + 0.5 * mid)), planted);
#endif

  // water: the sky reflected in small waves (Fresnel), which smooth out with distance, and the sun's glints
  // (all of it only where there is water: the branch reads its textures with the slopes from before it)
  vtWater = water;
  vtWaterLight = vec3(0.0);
  vec2 px = dFdx(p);
  vec2 py = dFdy(p);
  if (water > 0.002) {
  vec3 v = normalize(cameraPosition - vtGP);
  // (the waves move on medium and high quality, which have the clouds; on low the water lies still)
  vec3 wave = vec3(0.0);
  if (vtCloudShade > 0.0) {
    // gusts: here the water is nearly smooth, there it is ruffled
    float gust = 0.4 + 0.9 * smoothstep(0.25, 0.75, 0.5 * mid + 0.5 * macro) + 0.25 * (dB1.b - 0.5);
    wave = vtWave(mat2(0.96, 0.28, -0.28, 0.96), 3.7, 0.042 * gust, 0.3 * vtTime, p, px, py) + vtWave(mat2(0.6, -0.8, 0.8, 0.6), 15.0, 0.034 * gust, 0.75 * vtTime, p, px, py);
  }
  vec3 wn = normalize(vec3(-wave.x, 1.0, -wave.y));
  vec3 wr = reflect(-v, wn);
  wr.y = abs(wr.y);
  float rough = sqrt(wave.z);
  float facing = clamp(dot(v, wn), 0.0, 1.0);
  float fres = 0.02 + 0.98 * pow(1.0 - min(1.0, sqrt(facing * facing + 2.0 * wave.z)), 5.0);
  float sunny = 1.0 - max(dot(wr, vtSunDir), 0.0);
  // (waves throw back a sky that is higher up than still water does)
  vec3 sent = normalize(wr + vec3(0.0, 0.8 * rough, 0.0));
  vec3 mirrored = mix(vtWaterLow, vtWaterHigh, sqrt(clamp(sent.y, 0.0, 1.0)));
  if (vtSkyPhotoOn > 0.0) {
    vec3 seen = textureLod(vtSkyPhoto, vtSkyPlace(sent), 2.0 + 12.0 * rough).rgb;
    mirrored = mix(mirrored, 1.2 * seen * seen * (0.25 + 0.75 * seen), smoothstep(0.0, 0.12, sent.y));
  }
  // the glints: small and bright close by, a wide shine where the waves are too far to see
  float spread = 0.0014 + 2.0 * wave.z;
  vec3 glint = vtWaterSun * step(0.0001, vtCloudShade) * exp(-sunny / spread) * 0.0045 / spread;
  // what stands at the shore hides the sky and the sun
  if (vtMirrorEye.w > 0.0) {
    vec4 stands = vtMirrored(vtGP, wr - vec3(-v.x, v.y, -v.z), 0.006 + rough);
    vec3 seen = stands.rgb / max(stands.a, 0.004);
    seen = 1.2 * seen * seen * (0.25 + 0.75 * seen);
    // (making light of screen colours leaves them too bright a colour)
    mirrored = mix(mirrored, mix(vec3(dot(seen, vec3(0.2126, 0.7152, 0.0722))), seen, 0.78), stands.a);
    glint *= 1.0 - stands.a;
  }
  vtWaterLight = water * (mirrored * fres + glint);
  }
  return col;
}`;

const MAP_BODY = /* glsl */ `
  diffuseColor.rgb = vtGroundColour();`;

const NORMAL_BODY = /* glsl */ `
  normal = normalize(mix(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz), vtWater) + (viewMatrix * vec4(vtGroundSlope.x, 0.0, vtGroundSlope.y, 0.0)).xyz);`;

const EMISSIVE_BODY = /* glsl */ `
  totalEmissiveRadiance += vtWaterLight;`;

/** What every tile's ground material shares: the detail textures. */
export class GroundLook {
  readonly detailA: DataTexture;
  readonly detailB: DataTexture;
  private readonly waves: DataTexture;
  /** 1 where the broadleaf forest stands without leaves, 0 with them; read by every tile's material. */
  readonly bare = { value: 0 };
  /** How far the vines of vines.ts stand now, m; beyond, the ground shows their rows. */
  vineReach = { value: 0 };
  /** Time spent making the detail textures, ms. */
  readonly ms: number;

  constructor(anisotropy: number) {
    const t0 = performance.now();
    const d = groundDetailData();
    this.detailA = tilingTexture(d.a, DETAIL_SIZE, anisotropy);
    this.detailB = tilingTexture(d.b, DETAIL_SIZE, anisotropy);
    this.waves = tilingTexture(waveSlopes(), WAVE_SIZE, anisotropy);
    this.ms = performance.now() - t0;
  }

  /** The material of one terrain tile, `side` m wide, from its land cover textures. */
  material({ a: lcA, b: lcB, lawn, vines, rows }: GroundTextures, size: number, side: number): MeshLambertMaterial {
    const m = new MeshLambertMaterial({ color: 0xffffff });
    m.name = 'ground';
    if (lawn || vines) m.defines = { ...(lawn ? { VT_LAWN: 1 } : {}), ...(vines ? { VT_VINES: 1 } : {}) };
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, photoUniforms(), skyPhotoUniforms(), waterMirrorUniforms());
      shader.uniforms.vtLcA = { value: lcA };
      shader.uniforms.vtLcB = { value: lcB };
      shader.uniforms.vtDetA = { value: this.detailA };
      shader.uniforms.vtDetB = { value: this.detailB };
      shader.uniforms.vtWaves = { value: this.waves };
      shader.uniforms.vtLcTexel = { value: 1 / size };
      shader.uniforms.vtBare = this.bare;
      if (lawn) shader.uniforms.vtLawn = { value: lawn };
      if (vines) Object.assign(shader.uniforms, { vtVines: { value: vines }, vtRows: { value: rows }, vtSide: { value: side }, vtVineReach: this.vineReach });
      shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>${VERTEX_HEAD}`).replace('#include <project_vertex>', `#include <project_vertex>${VERTEX_BODY}`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>${FRAGMENT_HEAD}`)
        .replace('#include <map_fragment>', `#include <map_fragment>${MAP_BODY}`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>${NORMAL_BODY}`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>${EMISSIVE_BODY}`)
        .replace('#include <aomap_fragment>', `#include <aomap_fragment>\n  reflectedLight.indirectDiffuse *= mix(vec3(1.0), ${GRASS_SKY_GLSL}, vtGrassy);`);
    };
    m.customProgramCacheKey = () => 'vt-ground';
    return m;
  }

  dispose(): void {
    this.detailA.dispose();
    this.detailB.dispose();
    this.waves.dispose();
  }
}

/** The textures of a tile's land cover: its two planes, that of its lawns, and of its vineyards the planted share and the rows (`rowTexels`), where it has some. */
export interface GroundTextures {
  a: DataTexture;
  b: DataTexture;
  lawn?: DataTexture;
  vines?: DataTexture;
  rows?: DataTexture;
}

/** The land-cover textures of a decoded ground tile (linear, mipmapped, clamped at the tile edge; the rows as they are). `corner`: its north-west corner in the national grid. */
export function groundTextures(tile: GroundTile, corner: { e0: number; n0: number }, anisotropy = 1): GroundTextures {
  const plain = (data: Uint8Array, format: PixelFormat) => {
    const t = new DataTexture(data, tile.size, tile.size, format, UnsignedByteType);
    t.colorSpace = NoColorSpace;
    t.needsUpdate = true;
    return t;
  };
  const make = (data: Uint8Array, format: PixelFormat = RGBAFormat) => {
    const t = plain(data, format);
    t.magFilter = LinearFilter;
    t.minFilter = LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = Math.min(anisotropy, 4);
    return t;
  };
  return {
    a: make(tile.a),
    b: make(tile.b),
    ...(tile.lawn ? { lawn: make(tile.lawn, RedFormat) } : {}),
    ...(tile.vines ? { vines: make(tile.vines.subarray(0, tile.size ** 2), RedFormat), rows: plain(rowTexels(tile, corner), RGFormat) } : {}),
  };
}

/**
 * Vertex normals of a terrain tile from its grid of (n + 1)² posts (row by
 * row, then the skirt, as the build writes them): central differences inside,
 * one-sided at the edge; the skirt gets the normal of the edge post above it.
 */
export function gridNormals(geometry: BufferGeometry, n: number): void {
  if (geometry.getAttribute('normal')) return;
  const pos = geometry.getAttribute('position');
  const s = n + 1;
  const count = pos.count;
  const out = new Float32Array(count * 3);
  const normal = postNormals(pos, n);
  for (let k = 0; k < s * s; k++) normal(k, out);
  // the skirt: each vertex below an edge post gets that post's normal
  const dx = (pos.getX(n) - pos.getX(0)) / n;
  const dz = (pos.getZ(n * s) - pos.getZ(0)) / n;
  for (let v = s * s; v < count; v++) {
    const i = Math.round((pos.getX(v) - pos.getX(0)) / dx);
    const j = Math.round((pos.getZ(v) - pos.getZ(0)) / dz);
    const k = (Math.min(n, Math.max(0, j)) * s + Math.min(n, Math.max(0, i))) * 3;
    out[v * 3] = out[k]!;
    out[v * 3 + 1] = out[k + 1]!;
    out[v * 3 + 2] = out[k + 2]!;
  }
  geometry.setAttribute('normal', new BufferAttribute(out, 3));
}

/** Writes the normal of post k of a grid of n × n cells into `out`. */
function postNormals(pos: BufferGeometry['attributes'][string], n: number): (k: number, out: ArrayLike<number> & { [i: number]: number }) => void {
  const s = n + 1;
  // (read straight from the numbers: a tile has more than twenty thousand posts)
  const plain = pos instanceof BufferAttribute && !pos.normalized;
  const { array, itemSize } = pos;
  const h = plain ? (i: number, j: number) => array[(j * s + i) * itemSize + 1]! : (i: number, j: number) => pos.getY(j * s + i);
  const dx = (pos.getX(n) - pos.getX(0)) / n;
  const dz = (pos.getZ(n * s) - pos.getZ(0)) / n;
  return (k, out) => {
    const i = k % s;
    const j = (k - i) / s;
    const i0 = Math.max(0, i - 1);
    const i1 = Math.min(n, i + 1);
    const j0 = Math.max(0, j - 1);
    const j1 = Math.min(n, j + 1);
    const gx = (h(i1, j) - h(i0, j)) / ((i1 - i0) * dx);
    const gz = (h(i, j1) - h(i, j0)) / ((j1 - j0) * dz);
    const l = Math.sqrt(gx * gx + 1 + gz * gz);
    out[k * 3] = -gx / l;
    out[k * 3 + 1] = 1 / l;
    out[k * 3 + 2] = -gz / l;
  };
}

/** Gives posts of a terrain tile's grid of n × n cells other heights, with the normals there; only these rows go to the graphics card again. */
export function setPostHeights(geometry: BufferGeometry, n: number, posts: readonly number[], heights: readonly number[]): void {
  const s = n + 1;
  const pos = geometry.getAttribute('position') as BufferAttribute;
  posts.forEach((k, i) => pos.setY(k, heights[i]!));
  const normals = geometry.getAttribute('normal') as BufferAttribute | undefined;
  if (normals) {
    const normal = postNormals(pos, n);
    // a post's height counts in the normals of its neighbours
    const near = new Set(posts.flatMap((k) => [k, k - s, k + s, ...(k % s ? [k - 1] : []), ...(k % s < n ? [k + 1] : [])]).filter((k) => k >= 0 && k < s * s));
    for (const k of near) normal(k, normals.array);
  }
  const from = Math.max(0, Math.min(...posts) - s);
  const to = Math.min(s * s, Math.max(...posts) + s + 1);
  for (const a of [pos, normals]) {
    a?.addUpdateRange(from * 3, (to - from) * 3);
    if (a) a.needsUpdate = true;
  }
}

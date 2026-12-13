/**
 * The look of the village roads: one lit, standard material for every road
 * chunk (MeshStandardMaterial, so it takes the scene's lights and shadows),
 * extended in its shader with
 *
 * - asphalt, gravel and earth from one procedural 512 px tiling texture made
 *   here at load time (no downloaded assets): asphalt grain with stones and
 *   fine cracks in red, pebbles in green, earth in blue, a smooth macro noise
 *   in alpha. Sampled in world x/z, so it never stretches in bends and runs
 *   on seamlessly through junctions and chunk edges; a second, turned sample
 *   at another scale and the macro noise hide the tiling (repairs, wear,
 *   colour drift).
 * - painted markings from the road coordinates of the package (u across,
 *   v along the road in metres; see `ROAD_STYLE_CODES`): centre, lane, edge
 *   and hard-shoulder lines, dashed or solid, slightly worn. They are
 *   box-filtered analytically per pixel, so they neither stretch in bends
 *   nor shimmer in the distance. Junction patches and caps have none.
 * - a soft, ragged edge: the road fades out over its shoulder (paved roads
 *   through a gravelly verge), so it blends into the aerial imagery.
 *
 * The material is transparent without depth writes; the package orders each
 * chunk's triangles (narrow to wide, then junctions, then bridges), so
 * overlapping roads never flicker. Road meshes of packages built before
 * v0.12 (no road coordinates) keep the plain unlit vertex colours.
 */
import {
  DataTexture,
  DoubleSide,
  LinearFilter,
  LinearMipmapLinearFilter,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NoColorSpace,
  RepeatWrapping,
  RGBAFormat,
  UnsignedByteType,
  type Material,
  type Mesh,
} from 'three';
import { ROAD_SHOULDERS, ROAD_STYLE_CODES } from '../../tools/village/types.ts';

/** Side of the road texture, px; RGBA8 with mipmaps is about 1.4 MB of GPU memory. */
export const ROAD_TEXTURE_SIZE = 512;

const hash = (x: number, y: number, seed: number): number => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const smooth = (t: number) => t * t * (3 - 2 * t);
const wrap = (i: number, n: number) => ((i % n) + n) % n;

/** Value noise on a lattice of `cells` × `cells` over the unit square, tiling. */
function noise(x: number, y: number, cells: number, seed: number): number {
  const fx = x * cells;
  const fy = y * cells;
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const tx = smooth(fx - ix);
  const ty = smooth(fy - iy);
  const v = (i: number, j: number) => hash(wrap(i, cells), wrap(j, cells), seed);
  const a = v(ix, iy) + (v(ix + 1, iy) - v(ix, iy)) * tx;
  const b = v(ix, iy + 1) + (v(ix + 1, iy + 1) - v(ix, iy + 1)) * tx;
  return a + (b - a) * ty;
}

function fbm(x: number, y: number, cells: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += noise(x, y, cells << o, seed + o * 17) * amp;
    norm += amp;
    amp *= 0.5;
  }
  return sum / norm;
}

/** Distances to the nearest and second-nearest feature point of a tiling cellular pattern, and the nearest cell's hash. */
function cellular(x: number, y: number, cells: number, seed: number): { f1: number; f2: number; id: number } {
  const fx = x * cells;
  const fy = y * cells;
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  let f1 = 9;
  let f2 = 9;
  let id = 0;
  for (let j = -1; j <= 1; j++)
    for (let i = -1; i <= 1; i++) {
      const cx = wrap(ix + i, cells);
      const cy = wrap(iy + j, cells);
      const px = ix + i + hash(cx, cy, seed);
      const py = iy + j + hash(cx, cy, seed + 1);
      const d = Math.hypot(px - fx, py - fy);
      if (d < f1) {
        f2 = f1;
        f1 = d;
        id = hash(cx, cy, seed + 2);
      } else if (d < f2) f2 = d;
    }
  return { f1, f2, id };
}

const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));

/** The road texture: R asphalt, G gravel, B earth (detail around 0.5), A macro noise; tiling in both directions. */
export function roadTextureData(size = ROAD_TEXTURE_SIZE): Uint8Array {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      // asphalt: fine grain, light and dark stones, a few meandering hairline cracks in some areas
      const h = hash(x, y, 7);
      let asphalt = 0.5 + 0.16 * (fbm(u, v, 64, 3, 1) - 0.5) + 0.12 * (noise(u, v, 256, 3) - 0.5);
      if (h > 0.94) asphalt += 0.25 * ((h - 0.94) / 0.06);
      else if (h < 0.05) asphalt -= 0.18;
      const crack = 1 - Math.min(1, Math.abs(fbm(u, v, 6, 3, 11) - 0.5) / 0.008);
      const crackArea = Math.max(0, (noise(u, v, 4, 13) - 0.55) / 0.45);
      asphalt -= 0.3 * crack * crackArea;
      // gravel: pebbles with dark gaps, each its own brightness
      const c = cellular(u, v, 40, 21);
      const pebble = Math.min(1, (c.f2 - c.f1) * 4);
      const gravel = 0.3 + 0.45 * pebble * (0.55 + 0.45 * c.id) + 0.08 * (noise(u, v, 128, 23) - 0.5);
      // earth: soft clods and a few small stones
      const s = cellular(u, v, 24, 31);
      let earth = 0.5 + 0.22 * (fbm(u, v, 16, 3, 33) - 0.5) + 0.08 * (noise(u, v, 128, 35) - 0.5);
      if (s.id > 0.75 && s.f1 < 0.22) earth += 0.18 * (1 - s.f1 / 0.22);
      const macro = fbm(u, v, 4, 4, 41);
      const o = (y * size + x) * 4;
      data[o] = byte(asphalt);
      data[o + 1] = byte(gravel);
      data[o + 2] = byte(earth);
      data[o + 3] = byte(0.5 + (macro - 0.5) * 1.6);
    }
  return data;
}

export function roadTexture(anisotropy = 1, size = ROAD_TEXTURE_SIZE): DataTexture {
  const tex = new DataTexture(roadTextureData(size), size, size, RGBAFormat, UnsignedByteType);
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = anisotropy;
  tex.colorSpace = NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

const S = ROAD_STYLE_CODES;
const f = (v: number) => v.toFixed(3);

const VERTEX_HEAD = /* glsl */ `
attribute vec2 vtRoadUv;
attribute vec2 vtRoadStyle;
varying vec2 vtUv;
varying vec2 vtStyle;
varying vec2 vtXZ;`;

const FRAGMENT_HEAD = /* glsl */ `
uniform sampler2D vtRoadTex;
varying vec2 vtUv;
varying vec2 vtStyle;
varying vec2 vtXZ;
// coverage of the band [a, b] by the pixel's footprint around x (box filter: no shimmer at a distance)
float vtBand(float x, float a, float b) {
  float w = max(fwidth(x), 1e-4);
  return clamp((min(x + 0.5 * w, b) - max(x - 0.5 * w, a)) / w, 0.0, 1.0);
}
float vtLine(float u, float centre, float width) { return vtBand(u, centre - 0.5 * width, centre + 0.5 * width); }
// integral of a dash pattern (on for 'on' m of every 'period' m)
float vtDashInt(float x, float period, float on) { return floor(x / period) * on + min(mod(x, period), on); }
float vtDash(float v, float period, float on) {
  float w = max(fwidth(v), 1e-4);
  return clamp((vtDashInt(v + 0.5 * w, period, on) - vtDashInt(v - 0.5 * w, period, on)) / w, 0.0, 1.0);
}
float vtPaint(float style, float u, float v, float hw) {
  float p = 0.0;
  float edge = hw - 0.25;
  if (style == ${f(S['centre-dashed'])} || style == ${f(S['centre-dashed-edges'])}) p = max(p, vtLine(u, 0.0, 0.12) * vtDash(v, 9.0, 3.0));
  if (style == ${f(S['centre-solid-edges'])}) p = max(p, vtLine(u, 0.0, 0.15));
  if (style == ${f(S['lanes-edges'])}) p = max(p, vtLine(u, 0.0, 0.12) * vtDash(v, 9.0, 3.0));
  if (style == ${f(S['centre-dashed-edges'])} || style == ${f(S['centre-solid-edges'])} || style == ${f(S['lanes-edges'])} || style == ${f(S.edges)})
    p = max(p, max(vtLine(u, edge, 0.15), vtLine(u, -edge, 0.15)));
  if (style == ${f(S.motorway)}) {
    // the carriageway's own left: edge line; two 3.75 m lanes; the hard shoulder on the right
    float left = hw - 0.6;
    p = max(p, vtLine(u, left, 0.2));
    p = max(p, vtLine(u, left - 3.75, 0.15) * vtDash(v, 18.0, 6.0));
    p = max(p, vtLine(u, left - 7.5, 0.25));
  }
  return p;
}`;

const FRAGMENT_BODY = /* glsl */ `
  {
    float hw = vtStyle.x;
    float code = floor(vtStyle.y + 0.5);
    float style = floor(code / 4.0 + 0.01);
    float surface = code - style * 4.0;
    float u = vtUv.x;
    float au = abs(u);
    vec2 wp = vtXZ;
    vec4 fine = texture2D(vtRoadTex, wp * 0.25);
    vec4 fine2 = texture2D(vtRoadTex, mat2(0.8, 0.6, -0.6, 0.8) * wp * 0.37 + 0.31);
    float macro = texture2D(vtRoadTex, wp * 0.027).a;
    float mid = texture2D(vtRoadTex, mat2(0.6, -0.8, 0.8, 0.6) * wp * 0.071 + 0.53).a;
    vec3 col;
    float shoulder;
    if (style == ${f(S['deck-side'])}) {
      col = vec3(0.30, 0.30, 0.29) * (0.85 + 0.3 * fine.b);
      shoulder = -1.0;
    } else if (surface < 0.5) {
      shoulder = ${f(ROAD_SHOULDERS.paved)};
      float grain = mix(fine.r, fine2.r, 0.35);
      col = vec3(0.145, 0.148, 0.155) * (0.78 + 0.44 * grain);
      // repairs: darker, newer asphalt in patches; worn, lighter areas elsewhere
      float repair = smoothstep(0.68, 0.70, mid * 0.7 + macro * 0.3);
      col = mix(col, vec3(0.095, 0.097, 0.1) * (0.9 + 0.2 * grain), repair * 0.85);
      col *= 1.0 + 0.12 * smoothstep(0.35, 0.15, mid);
      // wheel paths: polished bands in each lane, a darker strip between them
      float lane = hw >= 2.5 ? hw * 0.5 : 0.0;
      float d = abs(au - lane);
      if (style == ${f(S.motorway)}) d = min(abs(u - (hw - 0.6 - 1.875)), abs(u - (hw - 0.6 - 5.625)));
      float wheels = smoothstep(0.45, 0.2, abs(d - 0.8));
      col *= 1.0 + 0.07 * wheels - 0.05 * smoothstep(0.35, 0.0, d);
      // markings, slightly worn
      if (style != ${f(S.junction)}) {
        float paint = vtPaint(style, u, vtUv.y, hw);
        float wear = smoothstep(0.25, 0.65, fine2.r * 0.5 + mid * 0.5);
        paint *= mix(0.55, 0.95, wear) * smoothstep(0.3, 0.42, fine.r);
        col = mix(col, vec3(0.72, 0.72, 0.70), paint);
      }
      // the verge: grey-brown grit on the shoulder
      col = mix(col, vec3(0.24, 0.22, 0.18) * (0.75 + 0.5 * fine2.g), smoothstep(-0.1, 0.25, au - hw) * 0.8);
    } else if (surface < 1.5) {
      shoulder = ${f(ROAD_SHOULDERS.track)};
      col = vec3(0.42, 0.36, 0.25) * (0.62 + 0.7 * mix(fine.g, fine2.g, 0.3));
      // a grassy strip between the wheel tracks
      float strip = smoothstep(0.45, 0.2, au) * smoothstep(0.35, 0.6, mid);
      col = mix(col, vec3(0.14, 0.17, 0.07) * (0.8 + 0.4 * fine.b), strip * 0.6);
    } else {
      shoulder = ${f(ROAD_SHOULDERS.path)};
      col = vec3(0.30, 0.235, 0.15) * (0.7 + 0.6 * mix(fine.b, fine2.b, 0.3));
    }
    col *= 0.9 + 0.2 * macro;
    float alpha = 1.0;
    if (shoulder > 0.0) {
      // soft, ragged edge over the shoulder
      float ragged = (mid - 0.5) * 0.6 + (fine2.a - 0.5) * 0.3;
      alpha = 1.0 - smoothstep(-0.4 * shoulder, shoulder, au - hw + ragged * shoulder);
    }
    diffuseColor.rgb *= col;
    diffuseColor.a *= alpha;
  }`;

/** The two road materials: the textured one, and the plain one for packages without road coordinates. */
export interface RoadMaterials {
  textured: MeshStandardMaterial;
  plain: MeshBasicMaterial;
  dispose(): void;
}

export function createRoadMaterials(anisotropy = 1): RoadMaterials {
  const tex = roadTexture(anisotropy);
  // drawn just in front of the terrain in depth, so the ribbons never flicker with it
  const offset = { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 } as const;
  const textured = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0, side: DoubleSide, transparent: true, depthWrite: false, ...offset });
  textured.name = 'road';
  // one draw per chunk: three.js would draw a transparent double-sided material twice (back faces, then front)
  textured.forceSinglePass = true;
  textured.onBeforeCompile = (shader) => {
    shader.uniforms.vtRoadTex = { value: tex };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${VERTEX_HEAD}`)
      .replace('#include <project_vertex>', '#include <project_vertex>\n  vtUv = vtRoadUv;\n  vtStyle = vtRoadStyle;\n  vtXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>${FRAGMENT_HEAD}`).replace('#include <color_fragment>', `#include <color_fragment>${FRAGMENT_BODY}`);
  };
  textured.customProgramCacheKey = () => 'vt-road';
  const plain = new MeshBasicMaterial({ vertexColors: true, side: DoubleSide, ...offset });
  plain.name = 'road-plain';
  return {
    textured,
    plain,
    dispose() {
      tex.dispose();
      textured.dispose();
      plain.dispose();
    },
  };
}

/**
 * Gives a road chunk mesh its material: the textured one when its geometry
 * has the road coordinates (`TEXCOORD_0`/`TEXCOORD_1`, loaded as `uv`/`uv1`),
 * which are handed to the shader under their own names, and normals for the
 * lighting; otherwise the plain vertex colours. Returns whether it is textured.
 */
export function prepareRoadMesh(mesh: Mesh, materials: RoadMaterials): boolean {
  const g = mesh.geometry;
  const uv = g.getAttribute('uv');
  const style = g.getAttribute('uv1');
  (mesh.material as Material).dispose();
  if (!uv || !style) {
    mesh.material = materials.plain;
    return false;
  }
  g.setAttribute('vtRoadUv', uv);
  g.setAttribute('vtRoadStyle', style);
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  mesh.material = materials.textured;
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  return true;
}

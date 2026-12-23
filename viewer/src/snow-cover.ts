/**
 * Snow on what stands on the land (the setting "Xmas Edition"): the roofs in
 * every building look, the far boxes, parked cars, lamps, bridge rails and
 * the roof of the player's own house. The ground, the roads and the grass
 * have their own snow (ground-material.ts), and so do the trees (trees.ts).
 *
 * - **Where:** a step in the material's shader (`snowOn`), just before its
 *   light: snow lies on what faces up, by the slope of the surface. Walls and
 *   undersides face sideways or down and get none. No textures, no extra
 *   draws, and with the shared amount `vtSnow` at 0 one skipped branch.
 * - **Near and far:** close by the snow ends in ragged patches; with distance
 *   these fade into their mean, which the far boxes show too.
 * - **Rims** (`snowRims`, `RIM`): how far each point of a roof is from the
 *   outer edges, so that a strip of the roof's colour stays along the eaves and
 *   gables. A geometry without the attribute is covered to its edges; the
 *   distance 0 keeps a part free (the deck of a bridge).
 */
import { BufferAttribute, type BufferGeometry, type Material } from 'three';
import { SNOW_GLSL } from './ground-material.ts';

/** The attribute with a corner's distances to up to four outer edges, cm / 65535, the last one at half the scale: its values stay under one half, so the 1 that WebGL gives without the attribute stands out. */
export const RIM = 'vtRim';
/** An edge inside a roof: no rim along it. */
const NO_RIM = 65535;
const NO_RIM_W = 32767;
/** How wide the uncovered strip along a roof's outer edges is, m. */
const RIM_WIDTH = 0.2;

/** World up in view space, for `snowUp(normal)`: 1 faces up, 0 a wall, −1 an underside. */
export const SNOW_UP_GLSL = /* glsl */ `
float vtSnowUp(vec3 n) {
  return dot(n, viewMatrix[1].xyz);
}`;

const HEAD = /* glsl */ `
// (a material patched by lighting.ts has it already)
#ifndef VT_CLOUDS
uniform float vtSnow;
#endif
${SNOW_UP_GLSL}
float vtSnowHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
float vtSnowNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(vtSnowHash(i), vtSnowHash(i + vec2(1.0, 0.0)), f.x), mix(vtSnowHash(i + vec2(0.0, 1.0)), vtSnowHash(i + vec2(1.0, 1.0)), f.x), f.y);
}`;

const body = (rims: boolean): string => /* glsl */ `
  if (vtSnow > 0.0) {
    // (the shape's own normal, turned to the eye: the underside of a sheet faces down)
    float lie = smoothstep(0.35, 0.85, vtSnowUp(nonPerturbedNormal));
    if (lie > 0.0) {
      vec3 at = cameraPosition - (vec4(vViewPosition, 0.0) * viewMatrix).xyz;
      // (cells of 4 km, so the noise keeps its precision far from the origin)
      vec2 p = mod(at.xz, 4096.0);
      float n = 0.6 * vtSnowNoise(p * 0.9) + 0.4 * vtSnowNoise(p * 3.7 + 17.0);
      float k = smoothstep(40.0, 200.0, length(vViewPosition));
      lie = mix(smoothstep(0.38, 0.62, lie + (n - 0.5) * 0.7), smoothstep(0.2, 0.8, lie), k);
${rims ? `      lie *= vtSnowRim;\n` : ''}      lie *= 0.95 * vtSnow;
      diffuseColor.rgb = mix(diffuseColor.rgb, ${SNOW_GLSL} * (0.9 + 0.2 * mix(n, 0.5, k)), lie);
      // it lies smooth over tiles, and neither shines nor mirrors
      normal = normalize(mix(normal, nonPerturbedNormal, lie));
      totalEmissiveRadiance *= 1.0 - lie;
      specularStrength *= 1.0 - lie;
    }
  }
`;

// (derivatives outside the branch)
const RIM_BODY = /* glsl */ `
  float vtSnowRim = 1.0;
  {
    vec3 d = vtRimV.xyz * 655.35;
    float e = min(min(d.x, d.y), min(d.z, vtRimV.w * 655.35));
    float w = max(fwidth(e), 0.04);
    // (a strip thinner than a pixel counts by its share)
    vtSnowRim = max(clamp((e - ${RIM_WIDTH.toFixed(2)}) / w + 0.5, 0.0, 1.0), step(0.75, vtRimV.w));
  }
`;

/**
 * Lets snow lie on a built-in Lambert or Phong material. Call it before
 * lighting.ts patches the material, whose uniforms then drive it; a material
 * outside the world's own look gets the shared amount as `snow`
 * (`Graphics.snowOn`). `rims`: read the attribute `RIM`.
 */
export function snowOn(material: Material, opts: { rims?: boolean; snow?: { value: number } } = {}): void {
  const { rims = false, snow } = opts;
  const previous = material.onBeforeCompile;
  const previousKey = material.customProgramCacheKey;
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer);
    if (snow) shader.uniforms.vtSnow = snow;
    if (rims) shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\nattribute vec4 ${RIM};\nvarying vec4 vtRimV;`).replace('#include <begin_vertex>', `#include <begin_vertex>\n  vtRimV = ${RIM};`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${rims ? '\nvarying vec4 vtRimV;' : ''}${HEAD}`)
      .replace(/#include <lights_(lambert|phong)_fragment>/, (lights) => `${rims ? RIM_BODY : ''}${body(rims)}${lights}`);
  };
  material.customProgramCacheKey = () => `${previousKey.call(material)}|vt-snow${rims ? '-rims' : ''}`;
}

/** An `RIM` attribute of `count` corners, all `cm` from any edge. */
export function evenRims(count: number, cm = NO_RIM): BufferAttribute {
  const data = new Uint16Array(count * 4).fill(cm);
  for (let i = 3; i < data.length; i += 4) data[i] = Math.min(cm, NO_RIM_W);
  return new BufferAttribute(data, 4, true);
}

/** A hash of two integers. */
const mix = (a: number, b: number): number => {
  const h = Math.imul(a ^ (a >>> 15), 0x9e3779b1) + b;
  const g = Math.imul(h ^ (h >>> 13), 0x85ebca6b);
  return g ^ (g >>> 16);
};

/**
 * The `RIM` attribute of a tile's roofs: per corner the distance to each edge
 * of its triangle that no other triangle shares, so it is right at every
 * point between; and to those of the flat neighbours, so the strip goes on
 * across the edge between them (not into a third triangle at the same corner:
 * a small gap there). Undefined where triangles share corners (such a tile keeps
 * snow up to the edges).
 */
export function snowRims(g: BufferGeometry): BufferAttribute | undefined {
  const p = g.getAttribute('position').array;
  const corners = p.length / 3;
  if (corners % 3 || (g.index && g.index.count !== corners)) return undefined;
  // the corners by place, to the centimetre: equal places get one number (open addressing: a Map takes tens of milliseconds for a large tile)
  const slots = 2 ** Math.ceil(Math.log2(corners * 2 + 2));
  const mask = slots - 1;
  const table = new Int32Array(slots).fill(-1);
  const place = new Int32Array(corners);
  const q = new Int32Array(corners * 3);
  for (let i = 0; i < q.length; i++) q[i] = Math.round(p[i]! * 100);
  for (let c = 0; c < corners; c++) {
    const x = q[c * 3]!;
    const y = q[c * 3 + 1]!;
    const z = q[c * 3 + 2]!;
    let s = mix(mix(x, y), z) & mask;
    for (; table[s]! >= 0; s = (s + 1) & mask) {
      const o = table[s]! * 3;
      if (q[o] === x && q[o + 1] === y && q[o + 2] === z) break;
    }
    if (table[s]! < 0) table[s] = c;
    place[c] = table[s]!;
  }
  // the edges the same way, edge `c` from corner c to the next one of its triangle; and the same edge of another triangle (−1: an outer edge)
  table.fill(-1);
  const next = (c: number): number => (c % 3 === 2 ? c - 2 : c + 1);
  const twin = new Int32Array(corners).fill(-1);
  for (let c = 0; c < corners; c++) {
    const a = place[c]!;
    const b = place[next(c)]!;
    let s = mix(Math.min(a, b), Math.max(a, b)) & mask;
    for (; table[s]! >= 0; s = (s + 1) & mask) {
      const o = table[s]!;
      const oa = place[o]!;
      const ob = place[next(o)]!;
      if ((oa === a && ob === b) || (oa === b && ob === a)) break;
    }
    if (table[s]! < 0) table[s] = c;
    else {
      twin[c] = table[s]!;
      twin[table[s]!] = c;
    }
  }
  const rims = evenRims(corners);
  const out = rims.array;
  // the vector from corner a to corner b, and the cross product of two
  const to = (v: Float64Array, a: number, b: number): void => {
    for (let d = 0; d < 3; d++) v[d] = p[b * 3 + d]! - p[a * 3 + d]!;
  };
  const dot = (v: Float64Array, w: Float64Array): number => v[0]! * w[0]! + v[1]! * w[1]! + v[2]! * w[2]!;
  const cross = (v: Float64Array, w: Float64Array, out: Float64Array): void => {
    out[0] = v[1]! * w[2]! - v[2]! * w[1]!;
    out[1] = v[2]! * w[0]! - v[0]! * w[2]!;
    out[2] = v[0]! * w[1]! - v[1]! * w[0]!;
  };
  const [u, v, m, n, w] = Array.from({ length: 5 }, () => new Float64Array(3)) as [Float64Array, Float64Array, Float64Array, Float64Array, Float64Array];
  for (let a = 0; a < corners; a++) {
    if (twin[a]! >= 0) continue;
    const k = a % 3;
    const b = next(a);
    const c = next(b);
    to(u, a, b);
    to(v, a, c);
    cross(u, v, n);
    const length = Math.sqrt(dot(u, u));
    const area = Math.sqrt(dot(n, n));
    const height = length > 0 ? area / length : 0;
    out[a * 4 + k] = out[b * 4 + k] = 0;
    out[c * 4 + k] = Math.min(NO_RIM, Math.round(height * 100));
    if (!area) continue;
    // the triangles across the two other edges, where they lie in the same plane and the corner they share with this edge is no wide one
    for (const [e, corner, end] of [[b, b, a], [c, a, b]] as const) {
      const f = twin[e]!;
      if (f < 0) continue;
      const t0 = f - (f % 3);
      const far = next(next(f));
      to(v, t0, t0 + 1);
      to(w, t0, t0 + 2);
      cross(v, w, m);
      if (Math.abs(dot(m, n)) < 0.999 * area * Math.sqrt(dot(m, m))) continue;
      to(v, corner, end);
      to(w, corner, far);
      if (dot(v, w) < -0.87 * length * Math.sqrt(dot(w, w))) continue;
      // a free place: one of the inner edges', or the fourth
      let slot = 0;
      while (slot < 3 && (twin[t0 + slot]! < 0 || out[t0 * 4 + slot] !== NO_RIM || out[t0 * 4 + 4 + slot] !== NO_RIM)) slot++;
      if (slot === 3 && out[t0 * 4 + 3] !== NO_RIM_W) continue;
      // signed: only a triangle wholly on the inner side of the edge
      let inside = true;
      for (let q = 0; q < 3 && inside; q++) {
        to(v, a, t0 + q);
        cross(u, v, m);
        const d = dot(m, n) / (area * length);
        inside = d > -0.01;
        w[q] = Math.max(0, Math.round(d * 100));
      }
      if (inside) for (let q = 0; q < 3; q++) out[(t0 + q) * 4 + slot] = Math.min(slot === 3 ? NO_RIM_W : NO_RIM, w[q]!);
    }
  }
  return rims;
}

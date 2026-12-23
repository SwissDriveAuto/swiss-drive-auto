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

/** The attribute with the distances to the three edges of a triangle, cm / 65535; w 0 marks that it is there (WebGL gives 1 where it is not). */
export const RIM = 'vtRim';
/** An edge inside a roof: no rim along it. */
const NO_RIM = 65535;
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
    float e = min(d.x, min(d.y, d.z));
    float w = max(fwidth(e), 0.04);
    // (a strip thinner than a pixel counts by its share)
    vtSnowRim = max(clamp((e - ${RIM_WIDTH.toFixed(2)}) / w + 0.5, 0.0, 1.0), step(0.5, vtRimV.w));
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
  for (let i = 3; i < data.length; i += 4) data[i] = 0;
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
 * point between. Undefined where triangles share corners (such a tile keeps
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
  // the edges the same way, edge `c` from corner c to the next one of its triangle; and whether another triangle has it
  table.fill(-1);
  const next = (c: number): number => (c % 3 === 2 ? c - 2 : c + 1);
  const shared = new Uint8Array(corners);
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
    else shared[c] = shared[table[s]!] = 1;
  }
  const rims = evenRims(corners);
  const out = rims.array;
  for (let a = 0; a < corners; a++) {
    if (shared[a]) continue;
    const k = a % 3;
    const b = next(a);
    const c = next(b);
    const ux = p[b * 3]! - p[a * 3]!;
    const uy = p[b * 3 + 1]! - p[a * 3 + 1]!;
    const uz = p[b * 3 + 2]! - p[a * 3 + 2]!;
    const vx = p[c * 3]! - p[a * 3]!;
    const vy = p[c * 3 + 1]! - p[a * 3 + 1]!;
    const vz = p[c * 3 + 2]! - p[a * 3 + 2]!;
    const length = Math.sqrt(ux * ux + uy * uy + uz * uz);
    const height = length > 0 ? Math.sqrt((uy * vz - uz * vy) ** 2 + (uz * vx - ux * vz) ** 2 + (ux * vy - uy * vx) ** 2) / length : 0;
    out[a * 4 + k] = out[b * 4 + k] = 0;
    out[c * 4 + k] = Math.min(NO_RIM, Math.round(height * 100));
  }
  return rims;
}

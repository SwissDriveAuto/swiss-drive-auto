/**
 * The middle step of the game look's vegetation: far trees as camera-facing
 * cards (impostors) with a picture of a tree, from where the 3D trees end
 * (trees.ts) out to several kilometres, so forests keep a canopy silhouette
 * and texture from the air and at the horizon.
 *
 * - **Pictures of the near trees** (`setPictures`, tree-pictures.ts): taken by
 *   the game itself once the near trees have real leaves. These cards are so
 *   like the trees that they begin at `PICTURED` instead of far away.
 * - **Painted pictures** (`impostorAtlas`), without those and in winter: one RGBA atlas of 2 × 2 cells, the
 *   broadleaf and the conifer of trees.ts seen from the side and from above,
 *   ray-cast analytically from the same shapes (masses of leaves as bumps,
 *   layers of branches). Colour in one texture, the surface normal (in the card's frame)
 *   and a little occlusion in the other, so the cards are lit by the sun and
 *   the sky like the 3D trees and fade into the haze. Mipmaps keep each
 *   picture's coverage, so a tree of a few pixels does not dissolve.
 * - **Winter** (`ImpostorLayer.setBare`): pictures of their own, painted when
 *   first needed, with the bare broadleaf of bare-trees.ts. A twig is far
 *   thinner than a texel, so their alpha is the share the twigs cover, in
 *   every mip level, and is drawn as such instead of as a crisp edge.
 * - **Cards** (`ImpostorLayer`): per cell one instanced quad mesh (both
 *   species), the same trees (position, size, turn, tint, rank) as the 3D
 *   step plants, so a tree that changes step stays where it was. The card
 *   faces the camera; the side picture turns into the top picture as the
 *   view looks down. Density by distance continues the 3D step's curve
 *   (`treeDensity`), and the cards grow as they thin, so the canopy keeps
 *   its cover. They fade in over the last part of the 3D step (alpha to
 *   coverage, while the 3D trees dither out) and thin out to nothing at the
 *   step's outer radius.
 */
import {
  BufferAttribute,
  DataTexture,
  Group,
  InstancedBufferGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshLambertMaterial,
  NoColorSpace,
  RGBAFormat,
  UnsignedByteType,
  Vector3,
  type Material,
  type WebGLProgramParametersWithUniforms,
  type WebGLRenderer,
} from 'three';
import { BARE_ALPHA_GLSL, bareCrown, crownStrokes, paintStrokes, twigColour } from './bare-trees.ts';
import { SNOW_GLSL } from './ground-material.ts';
import { hash } from './procedural.ts';
import { SNOW_UP_GLSL } from './snow-cover.ts';
import { BAND, CROWN_LOBES, CellSet, DENSITY_GLSL, STRIDE, TWIG_SNOW, cellSphere, coniferTiers, countBelow, instanceAttributes, leafColour, needleColour, treeDensity, type Box2, type TreeBudget, type TreeCell, type TreeSource, type TreeUniforms, type TreeView } from './trees.ts';
import { patchPictureCards, type TreePictures } from './tree-pictures.ts';
import { still } from './still.ts';

/** Side of one picture of the atlas, px. */
export const IMPOSTOR_CELL = 128;

/** Card frames per species: side cards are square, `height` high from the ground; top cards cover the crown's disc around `crownY`. */
export const CARD = {
  broadleaf: { height: 13.6, crownY: 8.6, crownR: 5.6 },
  conifer: { height: 17.6, crownY: 7.5, crownR: 3.6 },
} as const;

/** Colours are stored × this in the 8-bit texture (they are dark linear values). */
const COLOUR_SCALE = 6;

interface Hit {
  depth: number;
  nx: number;
  ny: number;
  nz: number;
  colour: [number, number, number];
}

type Caster = (u: number, v: number) => Hit | undefined;

/** Sphere hit by a ray along -dir towards the viewer side: orthographic; (a, b) on the card, the sphere's centre in card coordinates (c0, c1) and depth c2. */
function sphereHit(a: number, b: number, c0: number, c1: number, c2: number, r: number): { depth: number; n: [number, number, number] } | undefined {
  const dx = a - c0;
  const dy = b - c1;
  const q = r * r - dx * dx - dy * dy;
  if (q <= 0) return undefined;
  const dz = Math.sqrt(q);
  return { depth: c2 + dz, n: [dx / r, dy / r, dz / r] };
}

interface Bump {
  x: number;
  y: number;
  z: number;
  r: number;
  shade: number;
}

/** The broadleaf crown as bumps over its masses of leaves (`CROWN_LOBES`, the shape of broadleafGeometry). */
function broadleafBumps(): Bump[] {
  const out: Bump[] = [];
  CROWN_LOBES.forEach(([x, y, z, r], l) => {
    // the inside of the mass, so there are no holes
    out.push({ x, y, z, r: r * 0.82, shade: 0.62 });
    for (let i = 0; i < 16; i++) {
      const u = 1 - (2 * (i + 0.5)) / 16;
      const t = i * 2.39996 + l;
      const s = Math.sqrt(1 - u * u);
      const k = r * (0.72 + 0.14 * hash(i, l, 901));
      out.push({ x: x + k * s * Math.cos(t), y: y + k * u, z: z + k * s * Math.sin(t), r: 0.5 + 0.35 * hash(i, l, 903), shade: 0.75 + 0.5 * hash(i, l, 905) });
    }
  });
  return out;
}

/** Ray cast of the broadleaf from the side (`top` false: viewer at +z, card y up) or from above (viewer at +y, card y to -z). */
function broadleafCaster(top: boolean): Caster {
  const bumps = broadleafBumps();
  return (a, b) => {
    let best: Hit | undefined;
    const consider = (c: Bump) => {
      const h = top ? sphereHit(a, b, c.x, -c.z, c.y, c.r) : sphereHit(a, b, c.x, c.y, c.z, c.r);
      if (!h || (best && h.depth <= best.depth)) return;
      // height in the crown (light at the top) as the 3D tree's vertex colours
      const y = top ? c.y + h.n[2] * c.r : b;
      best = { depth: h.depth, nx: h.n[0], ny: h.n[1], nz: h.n[2], colour: leafColour(y, c.shade) };
    };
    for (const c of bumps) consider(c);
    if (!best && !top && Math.abs(a) < 0.3 && b >= 0 && b < 6) best = { depth: -1, nx: a / 0.3, ny: 0, nz: Math.sqrt(Math.max(0, 1 - (a / 0.3) ** 2)), colour: [0.07, 0.045, 0.03] };
    return best;
  };
}

/** The conifer's layers of branches (radius, height, base). */
const TIERS = coniferTiers();

/** Ray cast of the conifer: its layers of branches, ragged at their tips. */
function coniferCaster(top: boolean): Caster {
  // branch whorls: the radius falls off within each whorl (wide at its foot) and varies around the stem
  const radiusAt = (r: number, h: number, y0: number, y: number, angle: number): number => {
    const base = r * (1 - (y - y0) / h);
    const whorl = (y - y0) / 1.1 + 0.37 * hash(Math.floor((angle / (Math.PI * 2)) * 9 + 9), Math.floor(y0), 911);
    return base * (0.8 + 0.2 * (1 - (whorl - Math.floor(whorl))));
  };
  return (a, b) => {
    let best: Hit | undefined;
    TIERS.forEach(([r, h, y0], i) => {
      let hit: Hit | undefined;
      if (!top) {
        // side: the visible point at height b, across a
        if (b < y0 || b > y0 + h) return;
        const R = radiusAt(r, h, y0, b, a >= 0 ? 0.3 : 3.4);
        if (Math.abs(a) >= R) return;
        const z = Math.sqrt(R * R - a * a);
        const g = new Vector3(a / R, r / h, z / R).normalize();
        hit = { depth: z, nx: g.x, ny: g.y, nz: g.z, colour: [0, 0, 0] };
      } else {
        // from above: the cone's surface at distance rho from the stem
        const rho = Math.hypot(a, b);
        const angle = Math.atan2(b, a) + i * 0.9;
        // the branch tips reach rho where the whorl's own radius (jagged by angle and height) equals it
        const jag = radiusAt(r, h, y0, y0 + h * (1 - rho / r), angle) / Math.max(rho, 1e-3);
        if (rho >= r * jag) return;
        const y = y0 + h * (1 - rho / (r * jag));
        const g = new Vector3(a / Math.max(rho, 1e-3), b / Math.max(rho, 1e-3), 0).setZ(r / h);
        g.normalize();
        hit = { depth: y, nx: g.x, ny: g.y, nz: g.z, colour: [0, 0, 0] };
      }
      if (best && hit.depth <= best.depth) return;
      const y = top ? hit.depth : b;
      const t = Math.min(1, Math.max(0, (y - y0) / h));
      const v = 0.85 + 0.3 * hash(Math.round(a * 4), Math.round(y * 4), 11);
      hit.colour = needleColour(1 - t, v);
      best = hit;
    });
    if (!best && !top && Math.abs(a) < 0.25 && b >= 0 && b < 4) best = { depth: -1, nx: a / 0.25, ny: 0, nz: Math.sqrt(Math.max(0, 1 - (a / 0.25) ** 2)), colour: [0.07, 0.045, 0.03] };
    return best;
  };
}

export interface ImpostorAtlas {
  size: number;
  /** Per mip level: colour × COLOUR_SCALE (linear) and coverage in alpha; normal (card frame, 0.5 + 0.5 n) and occlusion in alpha. */
  colour: Uint8Array[];
  normal: Uint8Array[];
}

/** Paints the bare broadleaf from the side or from above into one cell, whose first texel is (x0, y0). */
function paintBare(top: boolean, colour: Uint8Array, normal: Uint8Array, size: number, cell: number, x0: number, y0: number): void {
  const { height, crownR } = CARD.broadleaf;
  const strokes = crownStrokes(bareCrown(CROWN_LOBES), top);
  // the trunk, from the ground into the crown
  if (!top) strokes.push({ a: [0, 0, 0, 0.33], b: [0, 5.5, 0, 0.2], shade: 0.8, normal: [0, 0, 1] });
  const p = top ? paintStrokes(strokes, cell, 2 * crownR, -crownR, 8) : paintStrokes(strokes, cell, height, 0, 8);
  const byte = (v: number) => Math.min(255, Math.max(0, Math.round(v * 255)));
  for (let j = 0; j < cell; j++)
    for (let i = 0; i < cell; i++) {
      const k = j * cell + i;
      const o = ((y0 + j) * size + x0 + i) * 4;
      const covered = p.cover[k]! > 0;
      // the gaps carry the twigs' mean colour, so filtering keeps it
      const c = twigColour(covered ? p.shade[k]! : 1);
      colour.set([...c.map((v) => byte(v * COLOUR_SCALE)), byte(p.cover[k]!)], o);
      normal.set(covered ? [...[0, 1, 2].map((d) => byte(0.5 + 0.5 * p.normal[k * 3 + d]!)), 255] : [128, 128, 255, 255], o);
    }
}

/** Paints the four pictures: (0, 0) broadleaf side, (1, 0) conifer side, (0, 1) broadleaf from above, (1, 1) conifer from above; `bare`: the broadleaf without leaves. Rows run top-down. */
export function impostorAtlas(cell = IMPOSTOR_CELL, bare = false): ImpostorAtlas {
  const size = cell * 2;
  const colour = new Uint8Array(size * size * 4);
  const normal = new Uint8Array(size * size * 4);
  const cells: [number, number, Caster, (px: number, py: number) => [number, number], number][] = [
    [0, 0, broadleafCaster(false), (px, py) => [(px - 0.5) * CARD.broadleaf.height, (1 - py) * CARD.broadleaf.height], CARD.broadleaf.crownR],
    [1, 0, coniferCaster(false), (px, py) => [(px - 0.5) * CARD.conifer.height, (1 - py) * CARD.conifer.height], CARD.conifer.crownR],
    [0, 1, broadleafCaster(true), (px, py) => [(px - 0.5) * 2 * CARD.broadleaf.crownR, (0.5 - py) * 2 * CARD.broadleaf.crownR], CARD.broadleaf.crownR],
    [1, 1, coniferCaster(true), (px, py) => [(px - 0.5) * 2 * CARD.conifer.crownR, (0.5 - py) * 2 * CARD.conifer.crownR], CARD.conifer.crownR],
  ];
  const ss = 2; // supersampling per axis
  for (const [cx, cy, cast, frame] of cells) {
    if (bare && cx === 0) {
      paintBare(cy === 1, colour, normal, size, cell, 0, cy * cell);
      continue;
    }
    for (let j = 0; j < cell; j++)
      for (let i = 0; i < cell; i++) {
        let cov = 0;
        let cr = 0;
        let cg = 0;
        let cb = 0;
        let nx = 0;
        let ny = 0;
        let nz = 0;
        for (let sj = 0; sj < ss; sj++)
          for (let si = 0; si < ss; si++) {
            const [a, b] = frame((i + (si + 0.5) / ss) / cell, (j + (sj + 0.5) / ss) / cell);
            const h = cast(a, b);
            if (!h) continue;
            cov++;
            cr += h.colour[0];
            cg += h.colour[1];
            cb += h.colour[2];
            nx += h.nx;
            ny += h.ny;
            nz += h.nz;
          }
        const o = ((cy * cell + j) * size + cx * cell + i) * 4;
        if (!cov) {
          // transparent texels keep a neutral normal and the mean colour, so filtering does not darken edges
          colour.set([Math.round(0.03 * COLOUR_SCALE * 255), Math.round(0.06 * COLOUR_SCALE * 255), Math.round(0.02 * COLOUR_SCALE * 255), 0], o);
          normal.set([128, 128, 255, 255], o);
          continue;
        }
        const l = Math.hypot(nx, ny, nz) || 1;
        const facing = nz / cov;
        const byte = (v: number) => Math.min(255, Math.max(0, Math.round(v * 255)));
        colour[o] = byte((cr / cov) * COLOUR_SCALE);
        colour[o + 1] = byte((cg / cov) * COLOUR_SCALE);
        colour[o + 2] = byte((cb / cov) * COLOUR_SCALE);
        colour[o + 3] = byte(cov / (ss * ss));
        normal[o] = byte(0.5 + 0.5 * (nx / l));
        normal[o + 1] = byte(0.5 + 0.5 * (ny / l));
        normal[o + 2] = byte(0.5 + 0.5 * (nz / l));
        // a little occlusion where the surface turns away (between bumps)
        normal[o + 3] = byte(0.7 + 0.3 * Math.max(0, facing));
      }
  }
  return { size, colour: mips(colour, size, cell, bare ? [1] : [0, 1]), normal: mips(normal, size, cell, []) };
}

/** Mip levels of an atlas of 2 × 2 cells, box-filtered inside each cell; in the columns `keep`, alpha is scaled per cell so the share of texels over 0.5 stays that of level 0. */
function mips(level0: Uint8Array, size: number, cell: number, keep: readonly number[]): Uint8Array[] {
  const out = [level0];
  const target = keep.length ? cellCoverage(level0, size, cell) : [];
  let prev = level0;
  let s = size;
  while (s > 1) {
    const n = s >> 1;
    const next = new Uint8Array(n * n * 4);
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++)
        for (let k = 0; k < 4; k++) {
          const at = (x: number, y: number) => prev[(y * s + x) * 4 + k]!;
          next[(j * n + i) * 4 + k] = (at(2 * i, 2 * j) + at(2 * i + 1, 2 * j) + at(2 * i, 2 * j + 1) + at(2 * i + 1, 2 * j + 1) + 2) >> 2;
        }
    const c = cell >> (out.length);
    if (keep.length && c >= 1) keepCoverage(next, n, c, target, keep);
    out.push(next);
    prev = next;
    s = n;
  }
  return out;
}

function cellCoverage(data: Uint8Array, size: number, cell: number): number[] {
  const out: number[] = [];
  for (let cy = 0; cy < 2; cy++)
    for (let cx = 0; cx < 2; cx++) {
      let k = 0;
      for (let j = 0; j < cell; j++) for (let i = 0; i < cell; i++) if (data[((cy * cell + j) * size + cx * cell + i) * 4 + 3]! > 127) k++;
      out.push(k / (cell * cell));
    }
  return out;
}

function keepCoverage(data: Uint8Array, size: number, cell: number, target: number[], columns: readonly number[]): void {
  for (let cy = 0; cy < 2; cy++)
    for (const cx of columns) {
      const want = target[cy * 2 + cx]!;
      const alphas: number[] = [];
      for (let j = 0; j < cell; j++) for (let i = 0; i < cell; i++) alphas.push(data[((cy * cell + j) * size + cx * cell + i) * 4 + 3]!);
      const covered = (scale: number) => alphas.filter((a) => a * scale > 127).length / alphas.length;
      let lo = 0.5;
      let hi = 8;
      for (let it = 0; it < 14; it++) {
        const mid = (lo + hi) / 2;
        if (covered(mid) < want) lo = mid;
        else hi = mid;
      }
      const scale = hi;
      for (let j = 0; j < cell; j++)
        for (let i = 0; i < cell; i++) {
          const o = ((cy * cell + j) * size + cx * cell + i) * 4 + 3;
          data[o] = Math.min(255, Math.round(data[o]! * scale));
        }
    }
}

function atlasTexture(levels: Uint8Array[], size: number): DataTexture {
  const t = new DataTexture(levels[0], size, size, RGBAFormat, UnsignedByteType);
  t.mipmaps = levels.map((data, i) => ({ data, width: size >> i, height: size >> i })) as unknown as DataTexture['mipmaps'];
  t.generateMipmaps = false;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.colorSpace = NoColorSpace;
  t.flipY = false;
  t.needsUpdate = true;
  return t;
}

// ------------------------------------------------------------------ the layer

const VERTEX_HEAD = /* glsl */ `
attribute vec4 vtTree;
attribute vec3 vtTree2;
attribute vec2 vtCell;
varying vec2 vtUv;
varying float vtSpecies;
varying float vtTop;
varying float vtFade;
varying float vtTurnA;
varying vec3 vtTint;
${DENSITY_GLSL}`;

// a card facing the camera, at the tree's place and size: the side picture standing on the ground, turning into the crown seen from above as the view looks down
const VERTEX_BODY = /* glsl */ `
  {
    vtSpecies = vtTree.w < 0.0 ? 1.0 : 0.0;
    float vtK = abs(vtTree.w);
    float vtR = vtTree2.x / 6.28318530718;
    float vtD = max(distance(vtTree.xz, vtTreeEye.xz), 1.0);
    float vtDensity = vtTreeDensity(vtD);
    float vtGrow = clamp((vtDensity - vtTree2.y) / max(vtDensity * 0.2, 1e-4), 0.0, 1.0);
    vec3 vtAxes = vtTreeAxes(vtR) * (vtK * vtGrow * vtTreeScale(vtD) * mix(1.0, vtTree2.z, vtTreeLow));
    // card frames: side height, crown centre height, crown radius (CARD in tree-impostors.ts)
    vec3 vtFrame = vtSpecies > 0.5 ? vec3(${CARD.conifer.height.toFixed(2)}, ${CARD.conifer.crownY.toFixed(2)}, ${CARD.conifer.crownR.toFixed(2)}) : vec3(${CARD.broadleaf.height.toFixed(2)}, ${CARD.broadleaf.crownY.toFixed(2)}, ${CARD.broadleaf.crownR.toFixed(2)});
    vec3 vtBase = vtTree.xyz - vec3(0.0, 0.3, 0.0);
    vec3 vtToEye = normalize(cameraPosition - (vtBase + vec3(0.0, vtFrame.y * vtAxes.y, 0.0)));
    vtTop = smoothstep(0.5, 0.85, vtToEye.y);
    vec3 vtCentre = vtBase + vec3(0.0, mix(0.5 * vtFrame.x, vtFrame.y, vtTop) * vtAxes.y, 0.0);
    vec2 vtHalf = mix(vec2(0.5 * vtFrame.x * vtAxes.x, 0.5 * vtFrame.x * vtAxes.y), vec2(vtFrame.z * vtAxes.x), vtTop);
    vec3 vtRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 vtUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    transformed = vtCentre + vtRight * (position.x * 2.0 * vtHalf.x) + vtUp * (position.y * 2.0 * vtHalf.y);
    // half of the trees mirrored, for variety
    vtUv = vec2(fract(vtR * 17.0) < 0.5 ? position.x : -position.x, position.y) + 0.5;
    vtTurnA = vtTree2.x;
    #ifdef VT_BARE_TREES
      vtTint = vtSpecies < 0.5 ? vtBareTint(vtR) : vtTreeTint(vtR);
    #else
      vtTint = vtTreeTint(vtR);
    #endif
    // faded in where the 3D trees dither out, and with the cell (its new ranks only; out while it is replaced)
    vtFade = (1.0 - vtTreeSolid(vtD)) * (vtTree2.y < vtCell.y ? 1.0 : abs(vtCell.x));
  }`;

const FRAGMENT_HEAD = /* glsl */ `
uniform sampler2D vtAtlasC;
uniform sampler2D vtAtlasN;
varying vec2 vtUv;
varying float vtSpecies;
varying float vtTop;
varying float vtFade;
varying float vtTurnA;
varying vec3 vtTint;
vec2 vtTopUv;
vec4 vtNormalAo;${SNOW_UP_GLSL}`;

const MAP_BODY = /* glsl */ `
  {
    vec2 vtSideUv = vec2(vtSpecies * 0.5, 0.0) + vec2(vtUv.x, 1.0 - vtUv.y) * 0.5;
    float c = cos(vtTurnA);
    float s = sin(vtTurnA);
    vec2 p = vtUv - 0.5;
    p = vec2(c * p.x - s * p.y, s * p.x + c * p.y);
    vtTopUv = vec2(vtSpecies * 0.5, 0.5) + (vec2(p.x, -p.y) + 0.5) * 0.5;
    vec4 vtCt = texture2D(vtAtlasC, vtTopUv);
    #ifdef VT_BARE_TREES
      // the corners of the turned card lie outside its picture, in another tree's
      vtCt.a *= step(max(abs(p.x), abs(p.y)), 0.5);
    #endif
    vec4 vtC = mix(texture2D(vtAtlasC, vtSideUv), vtCt, vtTop);
    vec4 vtNs = texture2D(vtAtlasN, vtSideUv);
    vec4 vtNt = texture2D(vtAtlasN, vtTopUv);
    // the top picture's normal back into the card's frame (turned against the picture)
    vec2 nt = vtNt.xy * 2.0 - 1.0;
    nt = vec2(c * nt.x + s * nt.y, -s * nt.x + c * nt.y);
    vtNormalAo = mix(vec4(vtNs.xyz * 2.0 - 1.0, vtNs.w), vec4(nt, vtNt.z * 2.0 - 1.0, vtNt.w), vtTop);
    // crisp edges close up, soft (alpha to coverage) far away; faded in where the 3D trees dither out
    float a = vtC.a;
    float vtCrisp = clamp((a - 0.5) / max(fwidth(a), 1e-4) + 0.5, 0.0, 1.0);
    #ifdef VT_BARE_TREES
      // bare twigs: as much as they cover
      a = vtSpecies < 0.5 ? vtBareAlpha(a * vtFade, fract(vtTurnA * 7.7)) : vtCrisp * vtFade;
    #else
      a = vtCrisp * vtFade;
    #endif
    if (a < 0.02) discard;
    diffuseColor.rgb *= vtC.rgb * ${(1 / COLOUR_SCALE).toFixed(6)} * vtTint * vtNormalAo.w;
    if (vtSnow > 0.0) {
      // as on the 3D trees; read from the picture's colours and heights, which its smaller mip levels keep (the normals they do not)
      float lie;
      if (vtSpecies > 0.5) {
        // the needles are brightest at the rim of a layer of branches, where they show
        lie = 0.85 * (1.0 - smoothstep(0.054 + 0.014 * vtTop, 0.078 + 0.014 * vtTop, vtC.g * ${(1 / COLOUR_SCALE).toFixed(6)}));
      } else {
        #ifdef VT_BARE_TREES
          // twigs; not the trunk below the crown
          lie = 0.95 * ${TWIG_SNOW.toFixed(2)} * mix(smoothstep(0.3, 0.42, vtUv.y), 1.0, vtTop);
        #else
          // the crown as a whole faces up at its top
          float up = mix(clamp((vtUv.y * ${CARD.broadleaf.height.toFixed(1)} - 7.6) / 4.6, -1.0, 1.0), 0.35, vtTop);
          lie = 0.5 * smoothstep(0.1, 0.7, mix(up, vtSnowUp(normalize(vec3(vtNormalAo.xy, max(vtNormalAo.z, 0.05)))), 0.4));
        #endif
      }
      diffuseColor.rgb = mix(diffuseColor.rgb, ${SNOW_GLSL} * vtNormalAo.w, lie * vtSnow);
    }
    diffuseColor.a = a;
  }`;

// the surface of the picture lights the card (view space: the card faces the camera)
const NORMAL_BODY = /* glsl */ `
  normal = normalize(vec3(vtNormalAo.xy, max(vtNormalAo.z, 0.05)));`;

/** The cards of the far trees (see the top of this file). */
export class ImpostorLayer {
  readonly root = new Group();
  private readonly material: MeshLambertMaterial;
  private readonly quad: InstancedBufferGeometry;
  /** The pictures with and without leaves, each painted when first needed (about 0.2 s). */
  private readonly pictures: Partial<Record<'leafy' | 'bare', { colour: DataTexture; normal: DataTexture }>> = {};
  /** The broadleaf trees stand without leaves. */
  private bare = false;
  /** Those of the trees with real leaves (tree-pictures.ts); not this layer's to free. */
  private photographed: TreePictures | undefined;
  /** The pictures shown. */
  private readonly atlas: { vtAtlasC: { value: DataTexture | null }; vtAtlasN: { value: DataTexture | null } } = { vtAtlasC: { value: null }, vtAtlasN: { value: null } };
  private readonly cells: CellSet;
  private budget: TreeBudget | undefined;

  /** `uniforms`: the 3D trees' (eye and budget), shared; `fade`: the edge fade of lighting.ts. */
  constructor(uniforms: TreeUniforms, fade?: (m: Material) => void) {
    this.root.name = 'tree-cards';
    still(this.root);
    this.quad = new InstancedBufferGeometry();
    this.quad.setAttribute('position', new BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
    this.quad.setIndex([0, 1, 2, 0, 2, 3]);
    this.material = new MeshLambertMaterial({ color: 0xffffff, alphaToCoverage: true });
    this.material.name = 'tree-cards';
    this.material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms, renderer: WebGLRenderer) => {
      Object.assign(shader.uniforms, uniforms, this.atlas);
      if (this.likeNear) {
        patchPictureCards(shader, !!renderer.getContext().getContextAttributes()?.antialias);
        return;
      }
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>${VERTEX_HEAD}`)
        .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 0.0, 1.0);')
        .replace('#include <begin_vertex>', `#include <begin_vertex>${VERTEX_BODY}`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>${FRAGMENT_HEAD}`)
        .replace('#include <map_fragment>', `#include <map_fragment>${MAP_BODY}`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>${NORMAL_BODY}`);
      if (this.bare) {
        const msaa = renderer.getContext().getContextAttributes()?.antialias ? '#define VT_MSAA\n' : '';
        shader.vertexShader = `#define VT_BARE_TREES\n${shader.vertexShader}`;
        shader.fragmentShader = `${msaa}#define VT_BARE_TREES\n${shader.fragmentShader.replace('#include <common>', `#include <common>${BARE_ALPHA_GLSL}`)}`;
      }
    };
    this.material.customProgramCacheKey = () => (this.bare ? 'vt-tree-cards-bare' : this.likeNear ? 'vt-tree-cards-photo' : 'vt-tree-cards');
    fade?.(this.material);
    this.cells = new CellSet(
      'card',
      (cell) => this.buildCell(cell),
      (cell, near) => this.drawCell(cell, near),
      4,
    );
  }

  get count(): number {
    let n = 0;
    for (const c of this.cells.cells.values()) for (const m of c.meshes) if (m.visible) n += (m.geometry as InstancedBufferGeometry).instanceCount;
    return n;
  }

  /** Estimated GPU memory of the cards' instances and pictures, bytes. */
  get bytes(): number {
    return this.cells.bytes + Object.keys(this.pictures).length * 2 * IMPOSTOR_CELL * IMPOSTOR_CELL * 4 * 4 * (4 / 3);
  }

  /** Broadleaf trees without leaves (winter) or with them, at the next update; the cards themselves stay. */
  setBare(bare: boolean): void {
    if (bare === this.bare) return;
    this.bare = bare;
    this.change();
  }

  /** Shows the trees as they are close by (`takeTreePictures`), or the painted ones (undefined), at the next update. */
  setPictures(pictures: TreePictures | undefined): void {
    if (pictures === this.photographed) return;
    this.photographed = pictures;
    if (!this.bare) this.change();
  }

  /** The cards look like the near trees: they may stand close to the camera. */
  get likeNear(): boolean {
    return !!this.photographed && !this.bare;
  }

  private change(): void {
    this.atlas.vtAtlasC.value = this.atlas.vtAtlasN.value = null;
    this.material.needsUpdate = true;
  }

  /** The pictures of the season, painted at first use. */
  private showPictures(): void {
    if (this.likeNear) {
      this.atlas.vtAtlasC.value = this.photographed!.colour;
      this.atlas.vtAtlasN.value = this.photographed!.normal;
      return;
    }
    const look = this.bare ? 'bare' : 'leafy';
    let p = this.pictures[look];
    if (!p) {
      const atlas = impostorAtlas(IMPOSTOR_CELL, this.bare);
      p = this.pictures[look] = { colour: atlasTexture(atlas.colour, atlas.size), normal: atlasTexture(atlas.normal, atlas.size) };
    }
    this.atlas.vtAtlasC.value = p.colour;
    this.atlas.vtAtlasN.value = p.normal;
  }

  /** Plants, thins and drops the cells of the card step (after the 3D trees' update, which sets the shared uniforms); returns the time spent planting. */
  update(view: TreeView, b: TreeBudget, src: TreeSource, budgetMs = 2): number {
    if (b.solid !== this.budget?.solid) this.cells.refresh();
    this.budget = b;
    this.root.visible = b.impostors > 0;
    if (!b.impostors) {
      this.cells.clear();
      return 0;
    }
    if (!this.atlas.vtAtlasC.value) this.showPictures();
    const inner = b.solid * BAND;
    return this.cells.update(view, b.impostors, (near, far) => (far < inner || near >= b.impostors ? 0 : treeDensity(Math.max(near, inner), b)), src, budgetMs);
  }

  private buildCell(cell: TreeCell): Mesh[] {
    // both species in one list, sorted by rank; conifers carry a negative scale
    const a = cell.planted.broadleaf;
    const c = cell.planted.conifer;
    const n = (a.length + c.length) / STRIDE;
    if (!n) return [];
    const list = new Float32Array(n * STRIDE);
    let i = 0;
    let j = 0;
    for (let k = 0; k < n; k++) {
      const fromA = j >= c.length || (i < a.length && a[i + 5]! <= c[j + 5]!);
      list.set((fromA ? a : c).subarray(fromA ? i : j, (fromA ? i : j) + STRIDE), k * STRIDE);
      if (fromA) i += STRIDE;
      else {
        list[k * STRIDE + 3] = -list[k * STRIDE + 3]!;
        j += STRIDE;
      }
    }
    const geo = new InstancedBufferGeometry();
    geo.setAttribute('position', this.quad.getAttribute('position'));
    geo.setIndex(this.quad.index);
    instanceAttributes(geo, list);
    geo.boundingSphere = cellSphere(cell.box, [list], 4);
    const mesh = new Mesh(geo, this.material);
    mesh.name = `tree-cards/${cell.id}`;
    // (only the pictures of the near trees ask for shadows)
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.userData.list = list;
    this.root.add(mesh);
    return [mesh];
  }

  private drawCell(cell: TreeCell, near: number): void {
    const b = this.budget!;
    for (const mesh of cell.meshes) {
      const geo = mesh.geometry as InstancedBufferGeometry;
      geo.instanceCount = near >= b.impostors ? 0 : countBelow(mesh.userData.list as Float32Array, treeDensity(Math.max(near, b.solid * BAND), b));
      mesh.visible = geo.instanceCount > 0;
    }
  }

  /** Trees are still to come where the ground is there (`CellSet.planting`). */
  get planting(): boolean {
    return this.cells.planting;
  }

  /** Plants the cells over `box` (all without) again (the tree edits changed); see `CellSet.replant`. */
  replant(box?: Box2, where?: (x: number, z: number) => boolean): void {
    this.cells.replant(box, where);
  }

  clear(): void {
    this.cells.clear();
  }

  dispose(): void {
    this.clear();
    this.quad.dispose();
    this.material.dispose();
    for (const p of Object.values(this.pictures)) {
      p.colour.dispose();
      p.normal.dispose();
    }
  }
}

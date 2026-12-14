/**
 * The middle step of the game look's vegetation: far trees as camera-facing
 * cards (impostors) with a tree picture made in code, from where the 3D trees
 * end (trees.ts) out to several kilometres, so forests keep a canopy
 * silhouette and texture from the air and at the horizon.
 *
 * - **Pictures** (`impostorAtlas`): one RGBA atlas of 2 × 2 cells, the
 *   broadleaf and the conifer of trees.ts seen from the side and from above,
 *   ray-cast analytically from the same shapes (a crown of bumps, stacked
 *   cones). Colour in one texture, the surface normal (in the card's frame)
 *   and a little occlusion in the other, so the cards are lit by the sun and
 *   the sky like the 3D trees and fade into the haze. Mipmaps keep each
 *   picture's coverage, so a tree of a few pixels does not dissolve.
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
} from 'three';
import { hash } from './procedural.ts';
import { BAND, CellSet, DENSITY_GLSL, STRIDE, cellSphere, countBelow, instanceAttributes, treeDensity, type Box2, type TreeBudget, type TreeCell, type TreeSource, type TreeUniforms, type TreeView } from './trees.ts';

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

/** The broadleaf crown as bumps over an inner core (the shape of broadleafGeometry: about 4.3 × 4.0 m around 8.6 m). */
function broadleafBumps(): Bump[] {
  const out: Bump[] = [];
  for (let i = 0; out.length < 46 && i < 400; i++) {
    // points on the crown's surface, a little inside
    const u = hash(i, 1, 901) * 2 - 1;
    const t = hash(i, 2, 901) * Math.PI * 2;
    const s = Math.sqrt(1 - u * u);
    const k = 0.72 + 0.12 * hash(i, 3, 901);
    out.push({ x: 4.3 * k * s * Math.cos(t), y: 8.6 + 4.0 * k * u, z: 4.3 * k * s * Math.sin(t), r: 1.25 + 0.6 * hash(i, 4, 901), shade: 0.85 + 0.3 * hash(i, 5, 901) });
  }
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
      const tt = Math.min(1, Math.max(0, (y - 5) / 7.5));
      const v = c.shade;
      best = { depth: h.depth, nx: h.n[0], ny: h.n[1], nz: h.n[2], colour: [(0.028 + 0.034 * tt) * v, (0.055 + 0.06 * tt) * v, (0.016 + 0.016 * tt) * v] };
    };
    for (const c of bumps) consider(c);
    // the core: an ellipsoid inside the bumps, so there are no holes
    consider({ x: 0, y: 8.6, z: 0, r: 3.4, shade: 0.8 });
    if (!best && !top && Math.abs(a) < 0.3 && b >= 0 && b < 6) best = { depth: -1, nx: a / 0.3, ny: 0, nz: Math.sqrt(Math.max(0, 1 - (a / 0.3) ** 2)), colour: [0.07, 0.045, 0.03] };
    return best;
  };
}

/** The conifer's tiers (radius, height, base) as in coniferGeometry. */
const TIERS: [number, number, number][] = [
  [3.3, 7.5, 2.4],
  [2.6, 6.8, 6.4],
  [1.8, 6.6, 10.6],
];

/** Ray cast of the conifer: three stacked cones with drooping branch whorls. */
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
      hit.colour = [(0.014 + 0.02 * t) * v, (0.032 + 0.034 * t) * v, (0.022 + 0.018 * t) * v];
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

/** Paints the four pictures: (0, 0) broadleaf side, (1, 0) conifer side, (0, 1) broadleaf from above, (1, 1) conifer from above. Rows run top-down. */
export function impostorAtlas(cell = IMPOSTOR_CELL): ImpostorAtlas {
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
  return { size, colour: mips(colour, size, cell, true), normal: mips(normal, size, cell, false) };
}

/** Mip levels of an atlas of 2 × 2 cells, box-filtered inside each cell; with `coverage`, alpha is scaled per cell so the share of texels over 0.5 stays that of level 0. */
function mips(level0: Uint8Array, size: number, cell: number, coverage: boolean): Uint8Array[] {
  const out = [level0];
  const target = coverage ? cellCoverage(level0, size, cell) : [];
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
    if (coverage && c >= 1) keepCoverage(next, n, c, target);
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

function keepCoverage(data: Uint8Array, size: number, cell: number, target: number[]): void {
  for (let cy = 0; cy < 2; cy++)
    for (let cx = 0; cx < 2; cx++) {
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
attribute vec2 vtTree2;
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
    vec3 vtAxes = vtTreeAxes(vtR) * (vtK * vtGrow * vtTreeScale(vtD));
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
    vtTint = vtTreeTint(vtR);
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
vec4 vtNormalAo;`;

const MAP_BODY = /* glsl */ `
  {
    vec2 vtSideUv = vec2(vtSpecies * 0.5, 0.0) + vec2(vtUv.x, 1.0 - vtUv.y) * 0.5;
    float c = cos(vtTurnA);
    float s = sin(vtTurnA);
    vec2 p = vtUv - 0.5;
    p = vec2(c * p.x - s * p.y, s * p.x + c * p.y);
    vtTopUv = vec2(vtSpecies * 0.5, 0.5) + (vec2(p.x, -p.y) + 0.5) * 0.5;
    vec4 vtC = mix(texture2D(vtAtlasC, vtSideUv), texture2D(vtAtlasC, vtTopUv), vtTop);
    vec4 vtNs = texture2D(vtAtlasN, vtSideUv);
    vec4 vtNt = texture2D(vtAtlasN, vtTopUv);
    // the top picture's normal back into the card's frame (turned against the picture)
    vec2 nt = vtNt.xy * 2.0 - 1.0;
    nt = vec2(c * nt.x + s * nt.y, -s * nt.x + c * nt.y);
    vtNormalAo = mix(vec4(vtNs.xyz * 2.0 - 1.0, vtNs.w), vec4(nt, vtNt.z * 2.0 - 1.0, vtNt.w), vtTop);
    // crisp edges close up, soft (alpha to coverage) far away; faded in where the 3D trees dither out
    float a = vtC.a;
    a = clamp((a - 0.5) / max(fwidth(a), 1e-4) + 0.5, 0.0, 1.0) * vtFade;
    if (a < 0.02) discard;
    diffuseColor.rgb *= vtC.rgb * ${(1 / COLOUR_SCALE).toFixed(6)} * vtTint * vtNormalAo.w;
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
  /** The pictures, painted when the cards are first needed (about 0.2 s). */
  private readonly atlas: { vtAtlasC: { value: DataTexture | null }; vtAtlasN: { value: DataTexture | null } } = { vtAtlasC: { value: null }, vtAtlasN: { value: null } };
  private readonly cells: CellSet;
  private budget: TreeBudget | undefined;

  /** `uniforms`: the 3D trees' (eye and budget), shared; `fade`: the edge fade of lighting.ts. */
  constructor(uniforms: TreeUniforms, fade?: (m: Material) => void) {
    this.root.name = 'tree-cards';
    this.quad = new InstancedBufferGeometry();
    this.quad.setAttribute('position', new BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
    this.quad.setIndex([0, 1, 2, 0, 2, 3]);
    this.material = new MeshLambertMaterial({ color: 0xffffff, alphaToCoverage: true });
    this.material.name = 'tree-cards';
    this.material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
      Object.assign(shader.uniforms, uniforms, this.atlas);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>${VERTEX_HEAD}`)
        .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 0.0, 1.0);')
        .replace('#include <begin_vertex>', `#include <begin_vertex>${VERTEX_BODY}`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>${FRAGMENT_HEAD}`)
        .replace('#include <map_fragment>', `#include <map_fragment>${MAP_BODY}`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>${NORMAL_BODY}`);
    };
    this.material.customProgramCacheKey = () => 'vt-tree-cards';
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
    return this.cells.bytes + (this.atlas.vtAtlasC.value ? 2 * IMPOSTOR_CELL * IMPOSTOR_CELL * 4 * 4 * (4 / 3) : 0);
  }

  /** Plants, thins and drops the cells of the card step (after the 3D trees' update, which sets the shared uniforms); returns the time spent planting. */
  update(view: TreeView, b: TreeBudget, src: TreeSource, budgetMs = 2): number {
    this.budget = b;
    this.root.visible = b.impostors > 0;
    if (!b.impostors) {
      this.cells.clear();
      return 0;
    }
    if (!this.atlas.vtAtlasC.value) {
      const atlas = impostorAtlas();
      this.atlas.vtAtlasC.value = atlasTexture(atlas.colour, atlas.size);
      this.atlas.vtAtlasN.value = atlasTexture(atlas.normal, atlas.size);
    }
    const inner = b.radius * BAND;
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
    mesh.matrixAutoUpdate = false;
    mesh.userData.list = list;
    this.root.add(mesh);
    return [mesh];
  }

  private drawCell(cell: TreeCell, near: number): void {
    const b = this.budget!;
    for (const mesh of cell.meshes) {
      const geo = mesh.geometry as InstancedBufferGeometry;
      geo.instanceCount = near >= b.impostors ? 0 : countBelow(mesh.userData.list as Float32Array, treeDensity(Math.max(near, b.radius * BAND), b));
      mesh.visible = geo.instanceCount > 0;
    }
  }

  /** Plants the cells over `box` (all without) again (the tree edits changed). */
  replant(box?: Box2): void {
    this.cells.replant(box);
  }

  clear(): void {
    this.cells.clear();
  }

  dispose(): void {
    this.clear();
    this.quad.dispose();
    this.material.dispose();
    this.atlas.vtAtlasC.value?.dispose();
    this.atlas.vtAtlasN.value?.dispose();
  }
}

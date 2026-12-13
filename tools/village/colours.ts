/**
 * Colours of the swisstopo buildings, stored as vertex colours on their wall
 * and roof meshes (so the viewer's merged per-chunk meshes keep one draw call
 * each): the roof colour is sampled from SWISSIMAGE over the roof polygons
 * (median, slightly desaturated); the wall colour is a light plaster tone
 * picked deterministically per building and nudged a little towards the roof.
 * Walls get a gentle vertical gradient (darker at the foot) as a cheap
 * ambient-occlusion cue. No photographic textures (spec §3.1).
 */
import { srgbToLinear } from '../house/gltf.ts';
import type { Mesh } from '../house/mesh.ts';
import { sample, type Grid } from './raster.ts';
import type { Origin } from './terrain.ts';

export type Rgb = [number, number, number];

/** Light plaster tones (sRGB) the wall colours are picked from. */
export const PLASTER: readonly Rgb[] = [
  [236, 231, 219], // warm white
  [233, 225, 204], // cream
  [229, 219, 197], // light sand
  [232, 217, 191], // pale ochre
  [224, 221, 212], // light grey
  [234, 219, 208], // pale rose
  [226, 224, 207], // pale olive white
  [238, 228, 210], // ivory
];

/** Share of the roof colour mixed into the wall colour. */
const ROOF_TINT = 0.06;
/** How much of the roof colour's saturation is kept. */
const ROOF_SATURATION = 0.8;
/** Wall brightness at the foot of the building (1 at the top). */
const WALL_FOOT = 0.8;

export const toHex = (c: Rgb): string => `#${c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`;
export const fromHex = (hex: string): Rgb => {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/** 32-bit FNV-1a hash of a string. */
export function hash32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

const luma = (c: Rgb): number => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/**
 * A robust colour of a set of pixels (sRGB): per-channel median, after
 * dropping vegetation (green-dominant pixels, from trees over the roof or a
 * roof misplaced in the image) when it is not the majority; then slightly
 * desaturated. Undefined for no pixels.
 */
export function robustColour(pixels: readonly Rgb[]): Rgb | undefined {
  if (pixels.length === 0) return undefined;
  const plant = (p: Rgb) => p[1] > p[0] + 4 && p[1] > p[2] + 4;
  const notPlant = pixels.filter((p) => !plant(p));
  const use = notPlant.length >= pixels.length * 0.4 ? notPlant : pixels;
  const median = (k: 0 | 1 | 2): number => {
    const v = use.map((p) => p[k]).sort((a, b) => a - b);
    const m = v.length >> 1;
    return v.length % 2 ? v[m]! : (v[m - 1]! + v[m]!) / 2;
  };
  const c: Rgb = [median(0), median(1), median(2)];
  const l = luma(c);
  return mix([l, l, l], c, ROOF_SATURATION).map(Math.round) as Rgb;
}

/**
 * The pixels of `grid` whose centres lie in the roof triangles of `roofs`
 * (a world-frame mesh, seen from above), or the colour at the triangle
 * centres when the roof is smaller than a pixel or two.
 */
export function roofPixels(roofs: Mesh, origin: Origin, grid: Grid): Rgb[] {
  const P = roofs.positions;
  const out: Rgb[] = [];
  const centres: [number, number][] = [];
  for (let t = 0; t < roofs.indices.length; t += 3) {
    const v = [0, 1, 2].map((k) => {
      const i = roofs.indices[t + k]! * 3;
      return [P[i]! + origin.e0, origin.n0 - P[i + 2]!] as [number, number];
    });
    const [a, b, c] = v as [[number, number], [number, number], [number, number]];
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    if (Math.abs(area) < 1e-9) continue; // a vertical roof face
    centres.push([(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3]);
    const minCol = Math.max(0, Math.floor((Math.min(a[0], b[0], c[0]) - grid.minE) / grid.res));
    const maxCol = Math.min(grid.width - 1, Math.floor((Math.max(a[0], b[0], c[0]) - grid.minE) / grid.res));
    const minRow = Math.max(0, Math.floor((grid.maxN - Math.max(a[1], b[1], c[1])) / grid.res));
    const maxRow = Math.min(grid.height - 1, Math.floor((grid.maxN - Math.min(a[1], b[1], c[1])) / grid.res));
    for (let row = minRow; row <= maxRow; row++) {
      const n = grid.maxN - (row + 0.5) * grid.res;
      for (let col = minCol; col <= maxCol; col++) {
        const e = grid.minE + (col + 0.5) * grid.res;
        // barycentric sign test
        const w0 = (b[0] - e) * (c[1] - n) - (c[0] - e) * (b[1] - n);
        const w1 = (c[0] - e) * (a[1] - n) - (a[0] - e) * (c[1] - n);
        const w2 = (a[0] - e) * (b[1] - n) - (b[0] - e) * (a[1] - n);
        if ((w0 >= 0 && w1 >= 0 && w2 >= 0) || (w0 <= 0 && w1 <= 0 && w2 <= 0)) {
          const o = (row * grid.width + col) * grid.bands;
          out.push([grid.data[o]!, grid.data[o + 1]!, grid.data[o + 2]!]);
        }
      }
    }
  }
  if (out.length < 4) for (const [e, n] of centres) out.push([sample(grid, e, n, 0), sample(grid, e, n, 1), sample(grid, e, n, 2)]);
  return out;
}

/** The plaster colour of a building (sRGB), the same for the same id every time, nudged towards its roof colour. */
export function wallColour(id: string, roof?: Rgb): Rgb {
  const h = hash32(id);
  const base = PLASTER[h % PLASTER.length]!;
  // ±3 % brightness from other bits of the hash
  const k = 0.97 + (((h >>> 8) & 255) / 255) * 0.06;
  const c = base.map((v) => v * k) as Rgb;
  return (roof ? mix(c, roof, ROOF_TINT) : c).map(Math.round) as Rgb;
}

const linear = (c: Rgb): Rgb => c.map((v) => srgbToLinear(v / 255)) as Rgb;

/**
 * Fills the vertex colours of a building's meshes: the roof in its colour,
 * the walls in theirs with a vertical gradient from WALL_FOOT at the lowest
 * wall vertex to full brightness at the highest.
 */
export function paintBuilding(walls: Mesh | undefined, roofs: Mesh | undefined, wall: Rgb, roof: Rgb): void {
  if (roofs) {
    const c = linear(roof);
    roofs.colors = [];
    for (let i = 0; i < roofs.positions.length; i += 3) roofs.colors.push(...c);
  }
  if (walls) {
    const c = linear(wall);
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 1; i < walls.positions.length; i += 3) {
      lo = Math.min(lo, walls.positions[i]!);
      hi = Math.max(hi, walls.positions[i]!);
    }
    walls.colors = [];
    for (let i = 1; i < walls.positions.length; i += 3) {
      const t = hi > lo ? (walls.positions[i]! - lo) / (hi - lo) : 1;
      const f = WALL_FOOT + (1 - WALL_FOOT) * t;
      walls.colors.push(c[0] * f, c[1] * f, c[2] * f);
    }
  }
}

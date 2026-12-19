/**
 * Procedural facades of the world package's buildings (spec §12, v0.17): the
 * per-building style, chosen at build time from simple cues and packed into a
 * vertex attribute, and the constants the viewer's facade shader shares with
 * the build (palettes, how much of a wall is window), so the far boxes' tone
 * matches the average look of the detailed facades. Browser-safe (no Node
 * imports): the viewer generates its shader constants from this module.
 *
 * Per wall vertex the build writes two int16 vec4 attributes in units of
 * FACADE_UNIT metres (facades.ts):
 * - `_FACADE` = (u along the wall from its left end, v above the building's
 *   lowest wall point, the ground line's height above that point at u, the
 *   wall's length L);
 * - `_FACADE_SHAPE` = (eave height E, ridge position Ur along the wall, ridge
 *   height R, style code). The top edge of the wall is modelled as rising
 *   linearly from E at both ends to R at Ur (a rectangle when R = E, a gable,
 *   or a mono-pitch when Ur is at an end). L = 0 marks a wall without facade
 *   (too small, sloped, or not a plain wall).
 */

export type Rgb = [number, number, number];

/** Metres per unit of the int16 facade attributes (2 cm: ±655 m). */
export const FACADE_UNIT = 0.02;

/**
 * The wall materials, in the order of their code (3 bits). `block` (an
 * apartment block with loggias) and `town` (a town house: tall windows, string
 * courses, no shutters) are only used where the source names them
 * (`FACADE` in citygml.ts).
 */
export const FACADE_MATERIALS = ['plaster', 'stone', 'wood', 'industrial', 'modern', 'shed', 'block', 'town'] as const;
export type FacadeMaterial = (typeof FACADE_MATERIALS)[number];
export const materialCode = (m: FacadeMaterial): number => FACADE_MATERIALS.indexOf(m);

/** Wall colours (sRGB) of the materials that do not use the building's plaster colour, picked by the building's seed. */
export const FACADE_PALETTES: Readonly<Record<Exclude<FacadeMaterial, 'plaster' | 'block' | 'town'>, readonly Rgb[]>> = {
  stone: [
    [146, 140, 130],
    [128, 122, 113],
    [156, 146, 128],
    [118, 116, 110],
  ],
  wood: [
    [96, 68, 46],
    [112, 80, 52],
    [80, 60, 44],
    [108, 98, 86],
  ],
  industrial: [
    [204, 204, 200],
    [178, 186, 192],
    [212, 205, 188],
    [152, 156, 158],
  ],
  modern: [
    [236, 236, 231],
    [218, 217, 211],
    [188, 186, 180],
    [228, 224, 214],
  ],
  shed: [
    [104, 78, 54],
    [126, 98, 70],
    [214, 208, 194],
    [168, 164, 156],
  ],
};

/** Window shutter colours (sRGB), picked by the seed. */
export const SHUTTER_COLOURS: readonly Rgb[] = [
  [62, 96, 68],
  [44, 72, 56],
  [104, 72, 46],
  [142, 142, 136],
  [118, 52, 42],
  [78, 98, 114],
];

/** The average colour of a window (glass, frame and reflection) seen from afar (sRGB). */
export const WINDOW_AVERAGE: Rgb = [70, 78, 86];

/** The share of the wall that is window, per material, as the shader draws it on average (for the distance fade and the far boxes). */
export const WINDOW_SHARE: Readonly<Record<FacadeMaterial, number>> = { plaster: 0.14, stone: 0.06, wood: 0.05, industrial: 0.1, modern: 0.24, shed: 0, block: 0.24, town: 0.17 };

/** Darkening of the roof colour by the roof pattern on average (joints and shading). */
export const ROOF_PATTERN_AVERAGE = 0.93;

/** Storey height of the code (4 bits): 2.5 m + code × 0.07 m. */
export const storeyHeight = (code: number): number => 2.5 + code * 0.07;

/** Height of the ground floor's floor above the building's lowest wall point, m; the ground floor is STOREY_EXTRA taller than the rest. */
export const FLOOR0 = 0.3;
export const STOREY_EXTRA = 0.3;

/** The storey code for a building whose walls reach `eave` m above its lowest point: as many storeys of about 2.9 m as fit. */
export function storeyCode(eave: number): number {
  const avail = Math.max(0, eave - FLOOR0 - STOREY_EXTRA);
  const n = Math.max(1, Math.round(avail / 2.9));
  const h = avail / n;
  return Math.max(0, Math.min(15, Math.round((h - 2.5) / 0.07)));
}

/** Packs a style: material (3 bits), storey code (4 bits), seed (8 bits): fits an int16. */
export const packStyle = (material: number, storey: number, seed: number): number => (material & 7) | ((storey & 15) << 3) | ((seed & 255) << 7);
export const unpackStyle = (code: number): { material: number; storey: number; seed: number } => ({ material: code & 7, storey: (code >> 3) & 15, seed: (code >> 7) & 255 });

/** What the style of a building is chosen from. */
export interface StyleCues {
  /** Plan area of its smallest enclosing rectangle, m². */
  area: number;
  /** Typical eave height above its lowest wall point, m. */
  eave: number;
  /** Share of its roof area that is flat (slope under about 8°). */
  flatRoof: number;
  /** Height of its lowest wall point above sea level, m. */
  altitude: number;
  /** The roof colour sampled from the imagery (sRGB), if any. */
  roof?: Rgb | undefined;
}

/**
 * The wall material of a building from its cues and a random number `r` in
 * [0, 1) (from its id, so a building always gets the same): sheds for tiny
 * buildings, halls for large low or flat-roofed ones, modern plaster for flat
 * roofs, stone and wood more often for small buildings higher up (and stone
 * under grey roofs), plaster otherwise.
 */
export function chooseMaterial(c: StyleCues, r: number): FacadeMaterial {
  if (c.area < 22 || c.eave < 2.3) return 'shed';
  if (c.area > 500) {
    if (c.eave > 13) return 'modern';
    if (c.flatRoof > 0.5 || c.area > 1200 || c.eave < 9) return 'industrial';
    return 'plaster';
  }
  if (c.flatRoof > 0.6) return r < 0.8 ? 'modern' : 'plaster';
  const small = c.area < 170 && c.eave < 8.5;
  if (!small) return 'plaster';
  const roof = c.roof;
  const grey = roof ? Math.max(...roof) - Math.min(...roof) < 22 && roof[0] + roof[1] + roof[2] < 3 * 150 : false;
  let stone = c.altitude > 1300 ? 0.35 : c.altitude > 700 ? 0.3 : 0.1;
  let wood = c.altitude > 1300 ? 0.5 : c.altitude > 900 ? 0.25 : 0.04;
  if (grey) stone += 0.2;
  if (c.area > 110) {
    stone *= 0.6;
    wood *= 0.6;
  }
  if (r < stone) return 'stone';
  if (r < stone + wood) return 'wood';
  return 'plaster';
}

const toLinear = (v: number): number => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const toSrgb = (c: number): number => 255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

/** The base wall colour of a style (sRGB): the building's own colour for plaster, blocks and town houses, else the material's palette by seed. */
export function baseColour(material: FacadeMaterial, seed: number, plaster: Rgb): Rgb {
  if (material === 'plaster' || material === 'block' || material === 'town') return plaster;
  const p = FACADE_PALETTES[material];
  return p[seed % p.length]!;
}

/** The average tone of a facade from afar (sRGB): its base colour mixed with the windows' share, in linear light as the shader does. */
export function facadeTone(material: FacadeMaterial, seed: number, plaster: Rgb): Rgb {
  const base = baseColour(material, seed, plaster);
  const k = WINDOW_SHARE[material];
  return base.map((v, i) => Math.round(toSrgb(toLinear(v) * (1 - k) + toLinear(WINDOW_AVERAGE[i]!) * k))) as Rgb;
}

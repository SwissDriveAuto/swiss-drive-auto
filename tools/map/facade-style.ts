/**
 * Procedural facades of the world package's buildings (`tools/map/README.md`
 * "Layout", Facades): the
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
 * - Optional `_FACADE_LOOK` (int16 vec2) = (storey count × 2 plus one
 *   when there is a source wall colour, representative storey height in FACADE_UNIT).
 *
 * A wall of a church or chapel has its length negated: L < 0 (one unit where a
 * house has 0). Its material is plaster or stone, and it has no storeys: the
 * storey code says what the wall is (CHURCH_WALL). The viewers of before the
 * churches draw a wall with L < 0 plain, without windows and doors.
 *
 * A wall of a representative building (a palace, a town hall) has a negative
 * length too, and a storey code from GRAND_CODE on, which is its own scale of
 * taller storeys (`grandStoreyCode`).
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

/**
 * More wall colours of modern blocks (sRGB): the viewer paints a building of `modern[i]` in one of `MODERN_COLOURS[i]`, by
 * its seed. The build and the far boxes know only the palette above, so each row is about as light as its colour there.
 */
export const MODERN_COLOURS: readonly (readonly [Rgb, Rgb, Rgb])[] = [
  [FACADE_PALETTES.modern[0]!, [234, 221, 190], [212, 222, 228]],
  [FACADE_PALETTES.modern[1]!, [222, 202, 178], [200, 208, 191]],
  [FACADE_PALETTES.modern[2]!, [192, 168, 154], [162, 171, 177]],
  [FACADE_PALETTES.modern[3]!, [225, 207, 198], [208, 196, 166]],
];

/**
 * The second colour of high halls (sRGB): their lower part, or a stripe. The viewer picks it by the seed; the far boxes
 * keep the colour of the palette above.
 */
export const HALL_ACCENTS: readonly Rgb[] = [
  [112, 122, 132],
  [122, 128, 132],
  [128, 134, 124],
  [148, 114, 100],
  [104, 108, 112],
  [140, 122, 96],
];
/** A hall is high from this eave height on, m above its lowest wall point. */
export const HALL_HIGH = 9;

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

/** The same share of a church's walls: a few tall windows, and much wall on its tower. */
export const CHURCH_WINDOW_SHARE = 0.07;

/** The storey code of a church's walls: a wall of the church itself, of its tower, and of its tower with a clock. */
export const CHURCH_WALL = { plain: 0, tower: 1, clock: 2 } as const;

/** The clock on a wall of a church tower: its radius as a share of the wall's length, at least and at most, m; and the wall left above it up to the eaves and at least below it, m. */
export const CLOCK = { share: 0.29, least: 0.5, most: 1.4, above: 0.45, below: 0.4 } as const;
export const clockRadius = (length: number): number => Math.min(CLOCK.most, Math.max(CLOCK.least, CLOCK.share * length));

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

/** The storey codes of representative buildings start here (those below, with a negative length, are CHURCH_WALL): 3.2 m + (code − GRAND_CODE) × 0.2 m, up to 5.6 m. */
export const GRAND_CODE = 3;
export const GRAND_STOREY = { least: 3.2, step: 0.2 } as const;
export const grandStoreyHeight = (code: number): number => GRAND_STOREY.least + (code - GRAND_CODE) * GRAND_STOREY.step;
/** The storey code of a representative building with `storeys` storeys below its eaves, m above its floor. */
export function grandStoreyCode(eave: number, storeys: number): number {
  const h = (eave - FLOOR0 - STOREY_EXTRA) / Math.max(1, storeys);
  return Math.max(GRAND_CODE, Math.min(15, GRAND_CODE + Math.floor((h - GRAND_STOREY.least) / GRAND_STOREY.step + 1e-6)));
}

/** No storey of a representative building is lower than this, m: fewer storeys are drawn instead. */
export const GRAND_ROW_LEAST = 2.5;

/** The optional facade details, with room for a source wall colour and a representative building's exact storey count. */
export function facadeDetails(eave: number, grand = 0, wallColour = false): [number, number] {
  const room = eave - FLOOR0 - STOREY_EXTRA;
  // (a height and a storey count from two sources may not fit together: the height counts)
  const rows = grand >= 0.5 ? Math.min(16383, Math.round(grand), Math.max(1, Math.floor(room / GRAND_ROW_LEAST + 1e-6))) : 0;
  const height = rows ? Math.max(1, Math.floor(room / (rows * FACADE_UNIT) + 1e-6)) : 0;
  return [rows * 2 + Number(wallColour), height];
}

/** Packs a style: material (3 bits), storey code (4 bits), seed (8 bits): fits an int16. */
export const packStyle = (material: number, storey: number, seed: number): number => (material & 7) | ((storey & 15) << 3) | ((seed & 255) << 7);
export const unpackStyle = (code: number): { material: number; storey: number; seed: number } => ({ material: code & 7, storey: (code >> 3) & 15, seed: (code >> 7) & 255 });

/**
 * The windows of a material by its smallest sizes, m: width, height, and sill above the storey's floor (the shader makes
 * them wider and higher by the building's seed; facade-material.ts). Halls have one band under the eaves instead of
 * rows; town houses with `TOWN_TALL` m of eaves have higher windows, and some have shops on the ground floor.
 */
export const WINDOW_SIZES = {
  plaster: { width: 1, height: 1.35, sill: 0.9 },
  stone: { width: 0.6, height: 0.8, sill: 1 },
  wood: { width: 0.8, height: 0.95, sill: 1 },
  modern: { width: 1.6, height: 1.7, sill: 0.5 },
  block: { width: 1.45, height: 1.4, sill: 0.9 },
  town: { width: 0.95, height: 1.4, sill: 0.85 },
  townTall: { width: 0.95, height: 1.75, sill: 0.75 },
  shop: { height: 2.1, sill: 0.45 },
  /** `eave`: only above it; `below`: from the eaves down to the band. */
  hall: { width: 1.4, height: 1.3, eave: 4.5, below: 1.1 },
} as const;
export const TOWN_TALL = 5.5;
/** Those of a representative building: the smallest width, m, and the height, at most `most` m, and the sill as shares of its storeys. */
export const GRAND_WINDOW = { width: 1.15, height: 0.56, most: 2.7, sill: 0.2 } as const;
/** Ground floor windows sit this much higher above their floor. */
export const GROUND_SILL = 0.15;
/** Around a window, m: wall left above it up to the eaves or the gable, and below it down to the ground. */
export const WINDOW_CLEAR = 0.3;
/** From a facade's end to its first window, m, at least; and beyond the window's own edge. */
export const WINDOW_MARGIN = { least: 0.5, beyond: 0.3 } as const;

/**
 * Whether a facade has room for a window of a home, as the shader lays them out: `length`, `eave` and `ridge` of the
 * facade and the lowest ground line, m above the building's base. A negative length, as in the data, is that of a church,
 * which has none, or of a representative building. (Which windows the seed then leaves out or lights only the shader knows.)
 */
export function roomForWindows(code: number, length: number, eave: number, ridge: number, ground: number, details?: readonly [number, number]): boolean {
  const { material, storey, seed } = unpackStyle(code);
  const name = FACADE_MATERIALS[material]!;
  const grand = length < 0 && storey >= GRAND_CODE;
  // churches, sheds, and the barns among the wooden houses
  if ((length < 0 && !grand) || name === 'shed' || (name === 'wood' && seed % 4 === 0)) return false;
  length = Math.abs(length);
  const rows = grand && details ? Math.floor(details[0] / 2) : 0;
  const high = grand ? rows && details ? details[1] * FACADE_UNIT : grandStoreyHeight(storey) : storeyHeight(storey);
  const tall = name === 'town' && eave > TOWN_TALL && !grand;
  const size = grand ? { width: GRAND_WINDOW.width, height: Math.min(GRAND_WINDOW.height * high, GRAND_WINDOW.most), sill: GRAND_WINDOW.sill * high } : name === 'industrial' ? WINDOW_SIZES.hall : tall ? WINDOW_SIZES.townTall : WINDOW_SIZES[name];
  const margin = Math.max(WINDOW_MARGIN.least, size.width / 2 + WINDOW_MARGIN.beyond);
  if (length - 2 * margin < size.width) return false;
  const fits = (bottom: number, height: number): boolean => {
    const top = bottom + height + WINDOW_CLEAR;
    // in a gable the wall narrows towards the ridge
    return bottom >= ground + WINDOW_CLEAR && (top <= eave || (ridge > eave && (length * (ridge - top)) / (ridge - eave) >= size.width));
  };
  if ('below' in size) return eave > size.eave && fits(eave - size.below - size.height, size.height);
  if (tall && fits(FLOOR0 + WINDOW_SIZES.shop.sill, WINDOW_SIZES.shop.height)) return true;
  for (let floor = FLOOR0, k = 0; floor < Math.max(eave, ridge) && (!rows || k < rows); k++) {
    if (fits(floor + size.sill + (k ? 0 : GROUND_SILL), size.height)) return true;
    floor += high + (k ? 0 : STOREY_EXTRA);
  }
  return false;
}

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

/** The wall material of a church from its height above sea level, m, and a random number in [0, 1). */
export const churchMaterial = (altitude: number, r: number): FacadeMaterial => (r < (altitude > 700 ? 0.25 : 0.12) ? 'stone' : 'plaster');

/** The average tone of a facade from afar (sRGB): its base colour mixed with the share `k` of the windows, in linear light as the shader does. */
export function facadeTone(material: FacadeMaterial, seed: number, plaster: Rgb, k = WINDOW_SHARE[material], wallColour = false): Rgb {
  const base = wallColour ? plaster : baseColour(material, seed, plaster);
  return base.map((v, i) => Math.round(toSrgb(toLinear(v) * (1 - k) + toLinear(WINDOW_AVERAGE[i]!) * k))) as Rgb;
}

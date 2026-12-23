/**
 * The light looks: one set of values per weather (and later per time of day)
 * for the sky, the sun, the fill light, the haze, the clouds and what mirrors
 * them. Data only; `lighting.ts` shows a look and can change it at any time.
 * A new look is a new entry of `LIGHT_LOOKS`: no shader holds a colour of the
 * sky or the sun of its own.
 *
 * Colours written as hexadecimal numbers are sRGB display values, those
 * written as three numbers are linear light unless noted.
 */

type Triple = readonly [r: number, g: number, b: number];

/** The flat look of low and lowest quality: one sky colour, a hemisphere and a weak directional light. */
interface FlatLight {
  /** The sky, also the colour of the fog. */
  sky: number;
  hemiSky: number;
  hemiGround: number;
  hemi: number;
  sun: number;
  /** The fog begins and is complete at most this far away, m (Infinity: the map area alone decides). */
  fogNear: number;
  fogFar: number;
}

/** The atmospheric look of medium and high quality. */
interface Atmosphere {
  zenith: number;
  /** The horizon, also the colour of the haze. */
  horizon: number;
  sunColour: number;
  sun: number;
  /** How bright the sky and the haze glow around the sun, × the sunny day's. */
  sunGlow: number;
  /** How much of the sun's disc shows, 0 … 1. */
  sunDisc: number;
  /** Direct sunlight: it throws shadows, also those the walls' shader draws in windows and doors. */
  shadows: boolean;
  hemiSky: number;
  hemiGround: number;
  hemi: number;
  /** Inside the house the hemisphere becomes this one, so rooms the sun does not reach stay readable. */
  indoorSky: number;
  indoorGround: number;
  indoor: number;
  /** The haze is at least this dense, per metre (0: the map package and the height above the ground alone decide). */
  minFogDensity: number;
  /** The drifting clouds where the sun comes through, and in their thick middle (display values, 0 … 1). */
  cloudLit: Triple;
  cloudThick: Triple;
}

export interface LightLook {
  flat: FlatLight;
  atmosphere: Atmosphere;
  /** The sky as window panes and car paint mirror it: near the horizon, overhead, and its clouds. */
  mirror: { low: Triple; high: Triple; cloud: Triple };
  /** The sky as water mirrors it, and the sun's glints on the waves. */
  water: { low: Triple; high: Triple; sun: Triple };
  /** Falling snow: its display colour and how opaque a flake is. */
  flakes?: { colour: number; opacity: number };
}

export type LightLookName = 'sunny' | 'snowing';

export const LIGHT_LOOKS: Readonly<Record<LightLookName, LightLook>> = {
  sunny: {
    flat: { sky: 0xbfd6ea, hemiSky: 0xffffff, hemiGround: 0xc9c1b2, hemi: 2.4, sun: 1.0, fogNear: Infinity, fogFar: Infinity },
    atmosphere: {
      zenith: 0x4d86d2,
      horizon: 0xcbdae7,
      sunColour: 0xfff1df,
      sun: 3.5,
      sunGlow: 1,
      sunDisc: 1,
      shadows: true,
      hemiSky: 0xc6d6e8,
      hemiGround: 0xb9ad96,
      hemi: 1.6,
      indoorSky: 0xffffff,
      indoorGround: 0xc9c1b2,
      indoor: 2.6,
      minFogDensity: 0,
      cloudLit: [1.0, 0.995, 0.98],
      cloudThick: [0.74, 0.79, 0.86],
    },
    mirror: { low: [0.56, 0.69, 0.8], high: [0.12, 0.29, 0.66], cloud: [0.86, 0.88, 0.91] },
    water: { low: [0.58, 0.7, 0.8], high: [0.11, 0.27, 0.62], sun: [1.0, 0.9, 0.74] },
  },
  snowing: {
    flat: { sky: 0xc2c8ce, hemiSky: 0xf4f7fb, hemiGround: 0xb4b4b2, hemi: 2.5, sun: 0.25, fogNear: 120, fogFar: 3200 },
    atmosphere: {
      zenith: 0x9fa7b0,
      horizon: 0xc2c8ce,
      sunColour: 0xf2f4f7,
      sun: 0.35,
      sunGlow: 0,
      sunDisc: 0,
      shadows: false,
      hemiSky: 0xe3e8ee,
      hemiGround: 0xa3a19c,
      hemi: 2.5,
      indoorSky: 0xf7f9fc,
      indoorGround: 0xc4bfb5,
      indoor: 2.5,
      minFogDensity: 6e-4,
      cloudLit: [0.725, 0.753, 0.78],
      cloudThick: [0.585, 0.615, 0.65],
    },
    mirror: { low: [0.5, 0.54, 0.58], high: [0.33, 0.37, 0.42], cloud: [0.42, 0.46, 0.51] },
    water: { low: [0.5, 0.54, 0.58], high: [0.33, 0.37, 0.42], sun: [0, 0, 0] },
    flakes: { colour: 0xfafcff, opacity: 0.9 },
  },
};

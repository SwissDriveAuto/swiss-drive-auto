/**
 * The light looks: one set of values per weather for the sky, the sun, the
 * fill light, the haze, the clouds and what mirrors them. Data only;
 * `lighting.ts` shows a look and can change it at any time. A new weather is a
 * new entry of `LIGHT_LOOKS`: no shader holds a colour of the sky or the sun
 * of its own.
 *
 * The night is not a weather but a step over any of them (`nightOf`): the
 * same sky, clouds, haze and flakes in the light of the moon, by one small set
 * of factors (`NIGHT`). So a weather has its night without values of its own.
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
  /** The sun (the moon) stands there: its bearing and height above the horizon, degrees. */
  sunAzimuth: number;
  sunElevation: number;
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
  /** The sky as window panes and car paint mirror it: near the horizon, overhead, and its clouds; and how bright the houses, trees and ground in the mirror are, × the day's. */
  mirror: { low: Triple; high: Triple; cloud: Triple; land: Triple };
  /** The sky as water mirrors it, and the sun's glints on the waves. */
  water: { low: Triple; high: Triple; sun: Triple };
  /** Falling snow: its display colour and how opaque a flake is. */
  flakes?: { colour: number; opacity: number };
  /** By night only: what gives light of its own, and how dark that is which takes none. */
  night?: Night;
}

/** What the night adds to a look. Light on a surface is given as what its colour is multiplied by (linear). */
export interface Night {
  /** The light on what is drawn unlit by day: the aerial imagery, roads without a look, portals, the edge of the map. */
  unlit: Triple;
  /** How much of the stars and the moon shows, 0 … 1. */
  stars: number;
  /** The headlights' colour, × their pattern (headlights.ts). */
  headlights: Triple;
  /** The rear lights' colour, × their pattern. */
  tail: Triple;
  /** The street lamps' colour, × their pattern (lamp-light.ts), and that of the windows (town-lights.ts, facade-material.ts). */
  street: Triple;
  windows: Triple;
  /** The rooms' lamps, while the camera is inside the house. */
  rooms: Triple;
  /** The tunnels' lamps, on the vehicle in one (on the road: lighting.ts). */
  tunnels: Triple;
  /** What must be found at night: a race's ramps and pads, the ghost. */
  marks: Triple;
}

export type LightLookName = 'sunny' | 'evening' | 'snowing';

/** The look that the settings ask for: falling snow has a closed sky, and the evening's sun is gone by night. */
export const lookOf = (o: { snowing: boolean; evening: boolean; night: boolean }): [LightLookName, night: boolean] => [o.snowing ? 'snowing' : o.evening && !o.night ? 'evening' : 'sunny', o.night];

/**
 * The sun: bearing and height above the horizon, degrees. Read from the
 * aerial imagery (top-down views, north up): tree and building shadows point
 * north-west (bearing about 310°), about as long as the objects are high or
 * a little shorter, i.e. a summer late-morning sun in the south-east.
 */
const SUN = { sunAzimuth: 130, sunElevation: 48 } as const;

export const LIGHT_LOOKS: Readonly<Record<LightLookName, LightLook>> = {
  sunny: {
    flat: { sky: 0xbfd6ea, hemiSky: 0xffffff, hemiGround: 0xc9c1b2, hemi: 2.4, sun: 1.0, fogNear: Infinity, fogFar: Infinity },
    atmosphere: {
      zenith: 0x2f73cf,
      horizon: 0xc4d9ec,
      sunColour: 0xffecd0,
      sun: 4.6,
      ...SUN,
      sunGlow: 1,
      sunDisc: 1,
      shadows: true,
      // (less light from the sky than from the sun: the shadows give the streets their depth)
      hemiSky: 0xb4cdf0,
      hemiGround: 0xb39f80,
      hemi: 1.3,
      indoorSky: 0xffffff,
      indoorGround: 0xc9c1b2,
      indoor: 2.6,
      minFogDensity: 0,
      cloudLit: [1.0, 0.995, 0.98],
      cloudThick: [0.74, 0.79, 0.86],
    },
    mirror: { low: [0.56, 0.69, 0.8], high: [0.09, 0.26, 0.66], cloud: [0.86, 0.88, 0.91], land: [1, 1, 1] },
    water: { low: [0.55, 0.69, 0.82], high: [0.07, 0.24, 0.62], sun: [1.2, 1.05, 0.8] },
  },
  // the hour before the sun sets: it stands low in the south-west, the sky goes from blue to rose, and the shadows are long and violet
  evening: {
    flat: { sky: 0xe9bfa6, hemiSky: 0xffeadb, hemiGround: 0xc9ab92, hemi: 2.1, sun: 1.2, fogNear: Infinity, fogFar: Infinity },
    atmosphere: {
      zenith: 0x4467b8,
      horizon: 0xffbd98,
      sunColour: 0xffae74,
      sun: 4.8,
      sunAzimuth: 238,
      sunElevation: 17,
      sunGlow: 0.95,
      sunDisc: 1,
      shadows: true,
      hemiSky: 0xc4bce0,
      hemiGround: 0xc79a80,
      hemi: 1.85,
      indoorSky: 0xfff0e4,
      indoorGround: 0xc9b39e,
      indoor: 2.6,
      minFogDensity: 1.6e-4,
      cloudLit: [1.0, 0.8, 0.7],
      cloudThick: [0.74, 0.54, 0.66],
    },
    mirror: { low: [0.92, 0.58, 0.38], high: [0.14, 0.21, 0.46], cloud: [0.95, 0.6, 0.46], land: [0.8, 0.66, 0.6] },
    water: { low: [0.9, 0.55, 0.38], high: [0.11, 0.17, 0.38], sun: [1.6, 0.95, 0.45] },
  },
  snowing: {
    flat: { sky: 0xc2c8ce, hemiSky: 0xf4f7fb, hemiGround: 0xb4b4b2, hemi: 2.5, sun: 0.25, fogNear: 120, fogFar: 3200 },
    atmosphere: {
      zenith: 0x9fa7b0,
      horizon: 0xc2c8ce,
      sunColour: 0xf2f4f7,
      sun: 0.35,
      ...SUN,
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
    mirror: { low: [0.5, 0.54, 0.58], high: [0.33, 0.37, 0.42], cloud: [0.42, 0.46, 0.51], land: [1, 1, 1] },
    water: { low: [0.5, 0.54, 0.58], high: [0.33, 0.37, 0.42], sun: [0, 0, 0] },
    flakes: { colour: 0xfafcff, opacity: 0.9 },
  },
};

/** The night over any weather: factors on its values, and the lights of the night. */
const NIGHT = {
  /** × the display colours of the sky, the haze, the clouds and the flakes. */
  sky: [0.085, 0.108, 0.17],
  /** × the display colours of the sun and of the light from the sky and the ground. */
  moonlight: [0.76, 0.86, 1],
  /** × the strengths of the lights. */
  sun: 0.17,
  fill: 0.18,
  /** The same for the flat light, which has no tone mapping to deepen the dark. */
  flat: 0.06,
  /** × how opaque a flake is: outside the headlights it is a dark speck. */
  flakes: 0.55,
  /** × the glow around the sun. */
  glow: 0.3,
  /** × the linear colours that panes, paint and water mirror. */
  mirror: [0.012, 0.018, 0.034],
  /** The moon stands on the sun's bearing, so its shadows fall where those in the aerial imagery lie, but low enough to be seen while driving. */
  elevation: 27,
  lights: { unlit: [0.085, 0.1, 0.13], headlights: [1, 0.94, 0.82], tail: [0.42, 0.018, 0.012], street: [1.25, 0.8, 0.4], windows: [1, 0.68, 0.36], rooms: [0.62, 0.5, 0.36], tunnels: [0.52, 0.49, 0.42], marks: [0.7, 0.7, 0.7] },
} as const;

const times = (a: Triple, b: Triple): Triple => [a[0] * b[0], a[1] * b[1], a[2] * b[2]];

/** A hexadecimal display colour × `by`. */
const tint = (hex: number, by: Triple): number => [16, 8, 0].reduce((out, shift, i) => out + (Math.min(255, Math.round(((hex >> shift) & 255) * by[i]!)) << shift), 0);

/** A weather by night. */
function nightOf(day: LightLook): LightLook {
  const { sky, moonlight, mirror } = NIGHT;
  const { flat, atmosphere: a } = day;
  const hemiSky = tint(a.hemiSky, moonlight);
  const hemiGround = tint(a.hemiGround, moonlight);
  const hemi = a.hemi * NIGHT.fill;
  return {
    flat: { ...flat, sky: tint(flat.sky, sky), hemiSky: tint(flat.hemiSky, moonlight), hemiGround: tint(flat.hemiGround, moonlight), hemi: flat.hemi * NIGHT.flat, sun: flat.sun * NIGHT.flat },
    atmosphere: {
      ...a,
      zenith: tint(a.zenith, sky),
      horizon: tint(a.horizon, sky),
      sunColour: tint(a.sunColour, moonlight),
      sun: a.sun * NIGHT.sun,
      sunElevation: NIGHT.elevation,
      sunGlow: a.sunGlow * NIGHT.glow,
      hemiSky,
      hemiGround,
      hemi,
      // the rooms have lamps: the land outside the window stays dark
      indoorSky: hemiSky,
      indoorGround: hemiGround,
      indoor: hemi,
      cloudLit: times(a.cloudLit, sky),
      cloudThick: times(a.cloudThick, sky),
    },
    mirror: { low: times(day.mirror.low, mirror), high: times(day.mirror.high, mirror), cloud: times(day.mirror.cloud, mirror), land: mirror },
    water: { low: times(day.water.low, mirror), high: times(day.water.high, mirror), sun: times(day.water.sun, moonlight).map((v) => v * NIGHT.sun) as unknown as Triple },
    ...(day.flakes ? { flakes: { colour: tint(day.flakes.colour, sky), opacity: day.flakes.opacity * NIGHT.flakes } } : {}),
    night: { ...NIGHT.lights, stars: a.sunDisc },
  };
}

const NIGHTS = Object.fromEntries(Object.entries(LIGHT_LOOKS).map(([name, look]) => [name, nightOf(look)])) as Record<LightLookName, LightLook>;

/** The look of a weather, by day or by night (always the same object for the same choice). */
export const lightLook = (weather: LightLookName, night: boolean): LightLook => (night ? NIGHTS : LIGHT_LOOKS)[weather];

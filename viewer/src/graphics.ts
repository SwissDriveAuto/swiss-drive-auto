/**
 * Graphics quality levels and the pure maths behind the lighting (no
 * rendering here; `lighting.ts` applies it): the sun direction from an
 * azimuth and an elevation, and how far the sun's shadows reach from the
 * camera. Tested in graphics.test.ts.
 *
 * - **lowest**: as low, with the shortest draw distances and the fewest
 *   trees (streaming and tree budgets in world-package.ts and trees.ts), for
 *   old integrated graphics.
 * - **low**: the old look. Hemisphere and one directional light, no
 *   shadows, no tone mapping, a flat sky colour, the aerial image unlit.
 *   Forced in a WebXR session (the Quest 2 budget: no real-time shadows).
 * - **medium**: a sun with two cascaded shadow maps of 1024² each (three.js
 *   `SunLight`), a gradient sky with a sun glow, haze fog and an edge fade,
 *   a film curve as tone mapping (film-tone.ts), and photographs of real
 *   surfaces close up (photo-surfaces.ts).
 * - **high**: as medium, with 2048² cascades reaching further and softer
 *   shadow edges.
 */

export type Quality = 'lowest' | 'low' | 'medium' | 'high';

export const QUALITIES: readonly Quality[] = ['lowest', 'low', 'medium', 'high'];

export const DEFAULT_QUALITY: Quality = 'high';

/** The `parkedCars` choices; how many each keeps is in obstacles.ts. */
export const PARKED_CARS_CHOICES = ['many', 'few', 'none'] as const;

/** A screen whose short side is below this, CSS px, is a phone's: tablets begin at 600 (Android draws the line there too). */
export const SMALL_SCREEN = 600;

/** What decides the quality of a first start: the primary pointer and the screen (not the window). */
export interface DeviceScreen {
  /** `(pointer: coarse)`: the primary pointer is a finger. */
  coarsePointer: boolean;
  /** `screen.width` and `screen.height`, CSS px; which is the shorter one depends on how the device is held. */
  width: number;
  height: number;
}

/**
 * The quality while the player has not chosen one: a small touch screen (a phone) starts on the lowest, all others
 * (also a touch desktop, a tablet or a small desktop window) on `DEFAULT_QUALITY`.
 */
export function deviceQuality({ coarsePointer, width, height }: DeviceScreen): Quality {
  return coarsePointer && Math.min(width, height) < SMALL_SCREEN ? 'lowest' : DEFAULT_QUALITY;
}

/** How far the lowest level shows the terrain, m: the streamer loads none beyond, and its fog ends just inside. */
export const LOWEST_VIEW = 12000;

/** The quality named by a URL value (`?quality=low`), case and spaces ignored; `fallback` when it names none. */
export function parseQuality(value: string | null | undefined, fallback: Quality = DEFAULT_QUALITY): Quality {
  const v = (value ?? '').trim().toLowerCase();
  return (QUALITIES as readonly string[]).includes(v) ? (v as Quality) : fallback;
}

/** The next level in the cycle lowest → low → medium → high → lowest. */
export function nextQuality(q: Quality): Quality {
  return QUALITIES[(QUALITIES.indexOf(q) + 1) % QUALITIES.length]!;
}

/**
 * A detail level: how much of one kind of object is drawn (grass, trees, …). It is named like the quality levels, so a
 * kind keeps one table by `Quality`; `off` draws none.
 */
export type Detail = Quality | 'off';

/**
 * The choices of a detail option, by the index that is saved: 0 "as the quality level" (the default), then the levels,
 * then off. A kind that cannot be switched off ends its range one before `DETAIL_OFF`.
 */
export const DETAIL_CHOICES = ['quality', ...QUALITIES, 'off'] as const;
export const DETAIL_OFF = DETAIL_CHOICES.length - 1;

const rank = (d: Detail): number => (d === 'off' ? -1 : QUALITIES.indexOf(d));

/**
 * The level one kind draws: the chosen one, or with "as the quality level" the quality shown, or what `byQuality` gives
 * for it (a kind that has none at some qualities). A WebXR session keeps its forced quality: no level above what the
 * quality gives there.
 */
export function detailLevel(choice: number, quality: Quality, xr = false, byQuality: Partial<Record<Quality, Detail>> = {}): Detail {
  const asQuality = byQuality[quality] ?? quality;
  const chosen = DETAIL_CHOICES[choice] ?? 'quality';
  if (chosen === 'quality') return asQuality;
  return xr && rank(chosen) > rank(asQuality) ? asQuality : chosen;
}

export interface QualitySettings {
  /** Real-time sun shadows. */
  shadows: boolean;
  /** Shadow map size per cascade, texels (two cascades side by side). */
  shadowMapSize: number;
  /** Shadow filter radius, texels. */
  shadowRadius: number;
  /** How far the shadows reach from a camera near the ground, m. */
  shadowNear: number;
  /** The most they reach when flying high, m. */
  shadowFar: number;
  /** Atmospheric look: gradient sky with the sun, haze fog, edge fade, tone mapping, lit terrain shadows. */
  atmosphere: boolean;
  /** Streets, walls and roofs with the grain of real ones (photo-surfaces.ts). */
  surfaces: boolean;
}

export const QUALITY_SETTINGS: Record<Quality, QualitySettings> = {
  lowest: { shadows: false, shadowMapSize: 0, shadowRadius: 0, shadowNear: 0, shadowFar: 0, atmosphere: false, surfaces: false },
  low: { shadows: false, shadowMapSize: 0, shadowRadius: 0, shadowNear: 0, shadowFar: 0, atmosphere: false, surfaces: false },
  medium: { shadows: true, shadowMapSize: 1024, shadowRadius: 1.5, shadowNear: 200, shadowFar: 1200, atmosphere: true, surfaces: true },
  high: { shadows: true, shadowMapSize: 2048, shadowRadius: 2, shadowNear: 320, shadowFar: 2000, atmosphere: true, surfaces: true },
};

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/**
 * Unit vector from the ground towards the sun in the world frame (x east,
 * y up, z south; `tools/map/README.md` "Frame"). `azimuthDeg` is the compass bearing of the sun
 * (0 north, 90 east, 180 south), `elevationDeg` its height above the horizon.
 */
export function sunDirection(azimuthDeg: number, elevationDeg: number): Vec3 {
  const az = (azimuthDeg * Math.PI) / 180;
  const el = (elevationDeg * Math.PI) / 180;
  const h = Math.cos(el);
  return { x: h * Math.sin(az), y: Math.sin(el), z: -h * Math.cos(az) };
}

/** Steps per doubling of the shadow distance: the distance changes in these steps only, so the cascades stay put (no shimmer) while the height changes a little. */
const DISTANCE_STEPS_PER_DOUBLING = 4;

/**
 * How far the sun's shadows reach from the camera, m. Near the ground (on
 * foot, driving, low flight) it is `s.shadowNear`; higher up it grows with
 * the height above the ground (four times the height, so the ground in view
 * from a fly-over is covered) up to `s.shadowFar`, in steps of a quarter
 * doubling, so small height changes keep the cascades and their texel grid
 * where they are. 0 when the level has no shadows.
 */
export function shadowDistance(s: QualitySettings, heightAboveGround: number): number {
  if (!s.shadows) return 0;
  const wanted = Math.max(s.shadowNear, 4 * Math.max(0, heightAboveGround));
  if (wanted <= s.shadowNear) return s.shadowNear;
  const steps = Math.ceil(DISTANCE_STEPS_PER_DOUBLING * Math.log2(wanted / s.shadowNear));
  return Math.min(s.shadowFar, s.shadowNear * 2 ** (steps / DISTANCE_STEPS_PER_DOUBLING));
}

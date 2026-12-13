/**
 * Graphics quality levels and the pure maths behind the lighting (no
 * rendering here; `lighting.ts` applies it): the sun direction from an
 * azimuth and an elevation, and how far the sun's shadows reach from the
 * camera. Tested in graphics.test.ts.
 *
 * - **low**: the old look. Hemisphere and one directional light, no
 *   shadows, no tone mapping, a flat sky colour, the aerial image unlit.
 *   Forced in a WebXR session (the Quest 2 budget, spec §4).
 * - **medium**: a sun with two cascaded shadow maps of 1024² each (three.js
 *   `SunLight`), a gradient sky with a sun glow, haze fog and an edge fade,
 *   neutral tone mapping.
 * - **high**: as medium, with 2048² cascades reaching further and softer
 *   shadow edges.
 */

export type Quality = 'low' | 'medium' | 'high';

export const QUALITIES: readonly Quality[] = ['low', 'medium', 'high'];

export const DEFAULT_QUALITY: Quality = 'high';

/** The quality named by a URL value (`?quality=low`), case and spaces ignored; `fallback` when it names none. */
export function parseQuality(value: string | null | undefined, fallback: Quality = DEFAULT_QUALITY): Quality {
  const v = (value ?? '').trim().toLowerCase();
  return (QUALITIES as readonly string[]).includes(v) ? (v as Quality) : fallback;
}

/** The next level in the cycle low → medium → high → low. */
export function nextQuality(q: Quality): Quality {
  return QUALITIES[(QUALITIES.indexOf(q) + 1) % QUALITIES.length]!;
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
}

export const QUALITY_SETTINGS: Record<Quality, QualitySettings> = {
  low: { shadows: false, shadowMapSize: 0, shadowRadius: 0, shadowNear: 0, shadowFar: 0, atmosphere: false },
  medium: { shadows: true, shadowMapSize: 1024, shadowRadius: 1.5, shadowNear: 200, shadowFar: 1200, atmosphere: true },
  high: { shadows: true, shadowMapSize: 2048, shadowRadius: 2, shadowNear: 320, shadowFar: 2000, atmosphere: true },
};

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/**
 * Unit vector from the ground towards the sun in the world frame (x east,
 * y up, z south; spec §4.1). `azimuthDeg` is the compass bearing of the sun
 * (0 north, 90 east, 180 south), `elevationDeg` its height above the horizon.
 */
export function sunDirection(azimuthDeg: number, elevationDeg: number): Vec3 {
  const az = (azimuthDeg * Math.PI) / 180;
  const el = (elevationDeg * Math.PI) / 180;
  const h = Math.cos(el);
  return { x: h * Math.sin(az), y: Math.sin(el), z: -h * Math.cos(az) };
}

/**
 * Compass bearing (degrees, 0 north, clockwise) in which the shadows of the
 * sun at `azimuthDeg` point, and the length of the shadow of a 1 m pole at
 * `elevationDeg`, m. Used to compare with the shadows in the aerial imagery.
 */
export function shadowOf(azimuthDeg: number, elevationDeg: number): { bearingDeg: number; length: number } {
  return { bearingDeg: (((azimuthDeg + 180) % 360) + 360) % 360, length: 1 / Math.tan((elevationDeg * Math.PI) / 180) };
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

/**
 * Fraction (0…1) by which a point at world (x, z) fades into the horizon
 * haze near the edge of the village square of half-size `half` around
 * (cx, cz): 0 more than `width` inside the edge, 1 at the edge and beyond.
 * The same smoothstep runs in the shaders (lighting.ts).
 */
export function edgeFade(x: number, z: number, cx: number, cz: number, half: number, width: number): number {
  if (width <= 0) return 0;
  const d = Math.max(Math.abs(x - cx), Math.abs(z - cz));
  const t = Math.min(1, Math.max(0, (d - (half - width)) / width));
  return t * t * (3 - 2 * t);
}

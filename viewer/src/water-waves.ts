/**
 * The small waves on rivers and lakes: a square of water that repeats, made here once (128 px, about 15 ms). Each spot
 * holds the slope of the surface in two directions and the square of that slope. A card that looks at the square from
 * afar takes the mean of many spots: the slopes then cancel out, but the squares do not, and their difference says how
 * rough the water is that is too far away to see its waves. The shader (ground-material.ts) blurs the mirrored picture
 * and the glints of the sun by it.
 */
import { byte, hash } from './procedural.ts';

export const WAVE_SIZE = 128;
/** The slopes in the square go up to this many times their mean size; steeper ones are cut. */
export const WAVE_PEAK = 3.2;
const WAVES = 30;

/** RGBA: the slope to the east and to the south (0.5: level), the height, and the square of the slope (1: both slopes at their most). */
export function waveSlopes(size = WAVE_SIZE): Uint8Array {
  const dx = new Float32Array(size * size);
  const dy = new Float32Array(size * size);
  const height = new Float32Array(size * size);
  for (let w = 0; w < WAVES; w++) {
    // whole numbers of crests along both sides, so that the square repeats; most waves run with the wind (to the east)
    const crests = 1.6 * 14 ** ((w + hash(w, 1, 5)) / WAVES);
    const way = (hash(w, 2, 5) + hash(w, 3, 5) + hash(w, 4, 5) - 1.5) * 1.5;
    const [kx, ky] = [Math.round(crests * Math.cos(way)), Math.round(crests * Math.sin(way))];
    if (!kx && !ky) continue;
    const long = Math.hypot(kx, ky);
    const start = hash(w, 6, 5) * 2 * Math.PI;
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const at = ((x * kx + y * ky) / size) * 2 * Math.PI + start;
        // narrow crests, wide troughs
        const lift = Math.exp(Math.sin(at) - 1);
        const slope = Math.cos(at) * lift;
        const i = y * size + x;
        dx[i]! += (slope * kx) / long;
        dy[i]! += (slope * ky) / long;
        height[i]! += lift / long;
      }
  }
  let squares = 0;
  let [low, high] = [Infinity, -Infinity];
  for (let i = 0; i < dx.length; i++) {
    squares += dx[i]! ** 2 + dy[i]! ** 2;
    low = Math.min(low, height[i]!);
    high = Math.max(high, height[i]!);
  }
  const most = WAVE_PEAK * Math.sqrt(squares / dx.length);
  const out = new Uint8Array(size * size * 4);
  for (let i = 0; i < dx.length; i++) {
    const [x, y] = [Math.max(-1, Math.min(1, dx[i]! / most)), Math.max(-1, Math.min(1, dy[i]! / most))];
    out.set([byte(0.5 + 0.5 * x), byte(0.5 + 0.5 * y), byte((height[i]! - low) / (high - low)), byte((x * x + y * y) / 2)], i * 4);
  }
  return out;
}

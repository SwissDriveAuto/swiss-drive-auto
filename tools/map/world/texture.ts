/**
 * The aerial image of a world tile: the imagery mosaic resampled to a square
 * texture, with an artificial ground where there is no imagery (outside the
 * downloaded data, e.g. across the border): a neutral grey-beige with a
 * darker 100 m grid and fainter 10 m lines, plainly not a photo. The pattern
 * depends on LV95 position only, so it continues across tiles and levels.
 */
import type { Rect } from '../../lib/geometry.ts';
import type { Grid } from '../raster.ts';

/** The artificial ground colour (sRGB) and its grid line darkening. */
export const EMPTY_GROUND = { base: [150, 148, 138] as const, major: 0.78, minor: 0.92 };

/** Colour of the artificial ground at LV95 (e, n) for a pixel of `px` m (lines thinner than a pixel fade instead of aliasing). */
export function emptyGround(e: number, n: number, px: number): [number, number, number] {
  const line = (period: number, width: number): number => {
    const w = Math.max(width, px);
    const de = Math.abs(((e % period) + period) % period);
    const dn = Math.abs(((n % period) + period) % period);
    const d = Math.min(de, period - de, dn, period - dn);
    return d < w / 2 ? Math.min(1, width / px) : 0;
  };
  const major = line(100, 1.5);
  const minor = px < 2 ? line(10, 0.3) : 0;
  const k = 1 - (1 - EMPTY_GROUND.major) * major - (1 - EMPTY_GROUND.minor) * minor * (1 - major);
  return [EMPTY_GROUND.base[0] * k, EMPTY_GROUND.base[1] * k, EMPTY_GROUND.base[2] * k];
}

/**
 * RGBA pixels of `rect` at `size` × `size` (north up), bilinear from a
 * four-band mosaic grid (alpha = data), the artificial ground where there is
 * no data. Returns the pixels and the share of them without data.
 */
export function tileImage(grid: Grid, rect: Rect, size: number): { rgba: Uint8Array; empty: number } {
  const out = new Uint8Array(size * size * 4);
  const pw = (rect.maxE - rect.minE) / size;
  const ph = (rect.maxN - rect.minN) / size;
  const d = grid.data;
  const w = grid.width;
  let empty = 0;
  for (let row = 0; row < size; row++) {
    const n = rect.maxN - (row + 0.5) * ph;
    const fy = Math.min(Math.max((grid.maxN - n) / grid.res - 0.5, 0), grid.height - 1);
    const y0 = Math.floor(fy);
    const y1 = Math.min(y0 + 1, grid.height - 1);
    const ty = fy - y0;
    for (let col = 0; col < size; col++) {
      const e = rect.minE + (col + 0.5) * pw;
      const fx = Math.min(Math.max((e - grid.minE) / grid.res - 0.5, 0), w - 1);
      const x0 = Math.floor(fx);
      const x1 = Math.min(x0 + 1, w - 1);
      const tx = fx - x0;
      const o = (row * size + col) * 4;
      const i00 = (y0 * w + x0) * 4;
      const i10 = (y0 * w + x1) * 4;
      const i01 = (y1 * w + x0) * 4;
      const i11 = (y1 * w + x1) * 4;
      const w00 = (1 - tx) * (1 - ty) * d[i00 + 3]!;
      const w10 = tx * (1 - ty) * d[i10 + 3]!;
      const w01 = (1 - tx) * ty * d[i01 + 3]!;
      const w11 = tx * ty * d[i11 + 3]!;
      const ws = w00 + w10 + w01 + w11;
      // coverage of the pixel by data, 0…1
      const a = ws / 255;
      if (a < 1e-3) {
        const c = emptyGround(e, n, pw);
        out[o] = c[0];
        out[o + 1] = c[1];
        out[o + 2] = c[2];
        empty++;
      } else {
        for (let b = 0; b < 3; b++) out[o + b] = (d[i00 + b]! * w00 + d[i10 + b]! * w10 + d[i01 + b]! * w01 + d[i11 + b]! * w11) / ws;
        if (a < 0.999) {
          // the edge of the data: blend into the artificial ground
          const c = emptyGround(e, n, pw);
          for (let b = 0; b < 3; b++) out[o + b] = out[o + b]! * a + c[b]! * (1 - a);
        }
      }
      out[o + 3] = 255;
    }
  }
  return { rgba: out, empty: empty / (size * size) };
}

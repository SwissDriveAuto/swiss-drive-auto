/**
 * Aerial image of a chunk: SWISSIMAGE resampled to a square texture that
 * covers the chunk exactly (north up), encoded as JPEG.
 */
import jpeg from 'jpeg-js';
import type { Rect } from '../lib/geometry.ts';
import { sample, type Grid } from './raster.ts';

/** RGBA pixels of `rect` at `size` × `size`, bilinear from `grid` (which should be at most about twice as fine). */
export function resampleRgb(grid: Grid, rect: Rect, size: number): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  const pw = (rect.maxE - rect.minE) / size;
  const ph = (rect.maxN - rect.minN) / size;
  for (let row = 0; row < size; row++) {
    const n = rect.maxN - (row + 0.5) * ph;
    for (let col = 0; col < size; col++) {
      const e = rect.minE + (col + 0.5) * pw;
      const o = (row * size + col) * 4;
      out[o] = sample(grid, e, n, 0);
      out[o + 1] = sample(grid, e, n, 1);
      out[o + 2] = sample(grid, e, n, 2);
      out[o + 3] = 255;
    }
  }
  return out;
}

export function encodeJpeg(rgba: Uint8Array, size: number, quality = 82): Uint8Array {
  return new Uint8Array(jpeg.encode({ data: rgba, width: size, height: size }, quality).data);
}

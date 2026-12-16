/**
 * Heights where there is no terrain data (outside the downloaded area, e.g.
 * across the border): one coarse height field over the whole grid, its holes
 * filled smoothly from the data around them (a pyramid: averaged down until
 * nothing is missing, then filled back up and smoothed). Every tile at every
 * level samples the same field, so the artificial ground has no seams.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { sample, type Grid } from '../raster.ts';

/** Fills the NaN cells of a w × h field in place; returns how many were filled. */
export function fillHoles(data: Float32Array, w: number, h: number): number {
  let holes = 0;
  for (const v of data) if (Number.isNaN(v)) holes++;
  if (holes === 0 || holes === data.length) {
    if (holes === data.length) data.fill(0);
    return holes === data.length ? holes : 0;
  }
  // average down (2 × 2, valid cells only) until no hole is left
  const pyramid: { d: Float32Array; w: number; h: number }[] = [{ d: data, w, h }];
  for (;;) {
    const top = pyramid[pyramid.length - 1]!;
    if (!top.d.some(Number.isNaN) || (top.w === 1 && top.h === 1)) break;
    const nw = Math.max(1, Math.ceil(top.w / 2));
    const nh = Math.max(1, Math.ceil(top.h / 2));
    const d = new Float32Array(nw * nh);
    for (let y = 0; y < nh; y++)
      for (let x = 0; x < nw; x++) {
        let s = 0;
        let n = 0;
        for (let dy = 0; dy < 2; dy++)
          for (let dx = 0; dx < 2; dx++) {
            const xx = 2 * x + dx;
            const yy = 2 * y + dy;
            if (xx >= top.w || yy >= top.h) continue;
            const v = top.d[yy * top.w + xx]!;
            if (!Number.isNaN(v)) {
              s += v;
              n++;
            }
          }
        d[y * nw + x] = n ? s / n : Number.NaN;
      }
    pyramid.push({ d, w: nw, h: nh });
  }
  // fill each level's holes from the coarser one (bilinear), then smooth the filled cells a little
  for (let k = pyramid.length - 2; k >= 0; k--) {
    const fine = pyramid[k]!;
    const coarse = pyramid[k + 1]!;
    const filled: number[] = [];
    for (let y = 0; y < fine.h; y++)
      for (let x = 0; x < fine.w; x++) {
        const i = y * fine.w + x;
        if (!Number.isNaN(fine.d[i]!)) continue;
        const cx = Math.min(Math.max((x + 0.5) / 2 - 0.5, 0), coarse.w - 1);
        const cy = Math.min(Math.max((y + 0.5) / 2 - 0.5, 0), coarse.h - 1);
        const x0 = Math.floor(cx);
        const y0 = Math.floor(cy);
        const x1 = Math.min(x0 + 1, coarse.w - 1);
        const y1 = Math.min(y0 + 1, coarse.h - 1);
        const tx = cx - x0;
        const ty = cy - y0;
        const c = coarse.d;
        fine.d[i] = (c[y0 * coarse.w + x0]! * (1 - tx) + c[y0 * coarse.w + x1]! * tx) * (1 - ty) + (c[y1 * coarse.w + x0]! * (1 - tx) + c[y1 * coarse.w + x1]! * tx) * ty;
        filled.push(i);
      }
    for (let pass = 0; pass < 4; pass++)
      for (const i of filled) {
        const x = i % fine.w;
        const y = (i - x) / fine.w;
        let s = 0;
        let n = 0;
        for (const [dx, dy] of [
          [-1, 0],
          [1, 0],
          [0, -1],
          [0, 1],
        ] as const) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= fine.w || yy >= fine.h) continue;
          s += fine.d[yy * fine.w + xx]!;
          n++;
        }
        if (n) fine.d[i] = s / n;
      }
  }
  return holes;
}

/** A filled height field as a Grid (one band, no NaN). */
export type FillField = Grid & { data: Float32Array };

export async function writeFill(file: string, f: FillField): Promise<void> {
  const head = JSON.stringify({ minE: f.minE, maxN: f.maxN, res: f.res, width: f.width, height: f.height });
  const headBytes = new TextEncoder().encode(head);
  const out = new Uint8Array(4 + headBytes.byteLength + f.data.byteLength + 4);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, headBytes.byteLength, true);
  out.set(headBytes, 4);
  const at = Math.ceil((4 + headBytes.byteLength) / 4) * 4;
  const buf = new Uint8Array(at + f.data.byteLength);
  buf.set(out.subarray(0, 4 + headBytes.byteLength));
  buf.set(new Uint8Array(f.data.buffer, f.data.byteOffset, f.data.byteLength), at);
  await writeFile(file, buf);
}

export async function readFill(file: string): Promise<FillField> {
  const buf = await readFile(file);
  const len = buf.readUInt32LE(0);
  const head = JSON.parse(buf.subarray(4, 4 + len).toString('utf8')) as Omit<FillField, 'data' | 'bands'>;
  const at = Math.ceil((4 + len) / 4) * 4;
  const data = new Float32Array(buf.buffer.slice(buf.byteOffset + at, buf.byteOffset + at + head.width * head.height * 4));
  return { ...head, bands: 1, data };
}

/** Replaces the NaN heights of `grid` by the fill field; returns how many there were. */
export function applyFill(grid: Grid, fill: FillField | undefined): number {
  const d = grid.data as Float32Array;
  let n = 0;
  for (let row = 0; row < grid.height; row++)
    for (let col = 0; col < grid.width; col++) {
      const i = row * grid.width + col;
      if (!Number.isNaN(d[i]!)) continue;
      n++;
      d[i] = fill ? sample(fill, grid.minE + (col + 0.5) * grid.res, grid.maxN - (row + 0.5) * grid.res) : 0;
    }
  return n;
}

/**
 * Procedural texture helpers (no downloaded assets): tiling value noise,
 * fractal noise and a cellular pattern on the unit square, and a tiling
 * RGBA texture with mipmaps from such data. Used for the road texture
 * (road-material.ts) and the ground detail of the game look (ground-material.ts).
 */
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RepeatWrapping, RGBAFormat, UnsignedByteType } from 'three';

/** A hash of an integer lattice point to 0…1. */
export const hash = (x: number, y: number, seed: number): number => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
export const smooth = (t: number) => t * t * (3 - 2 * t);
export const wrap = (i: number, n: number) => ((i % n) + n) % n;

/** Value noise on a lattice of `cells` × `cells` over the unit square, tiling. */
export function noise(x: number, y: number, cells: number, seed: number): number {
  const fx = x * cells;
  const fy = y * cells;
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const tx = smooth(fx - ix);
  const ty = smooth(fy - iy);
  const v = (i: number, j: number) => hash(wrap(i, cells), wrap(j, cells), seed);
  const a = v(ix, iy) + (v(ix + 1, iy) - v(ix, iy)) * tx;
  const b = v(ix, iy + 1) + (v(ix + 1, iy + 1) - v(ix, iy + 1)) * tx;
  return a + (b - a) * ty;
}

export function fbm(x: number, y: number, cells: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += noise(x, y, cells << o, seed + o * 17) * amp;
    norm += amp;
    amp *= 0.5;
  }
  return sum / norm;
}

/** Distances to the nearest and second-nearest feature point of a tiling cellular pattern (`cells` along x, `rows` along y), and the nearest cell's hash. */
export function cellular(x: number, y: number, cells: number, seed: number, rows = cells): { f1: number; f2: number; id: number } {
  const fx = x * cells;
  const fy = y * rows;
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  let f1 = 9;
  let f2 = 9;
  let id = 0;
  for (let j = -1; j <= 1; j++)
    for (let i = -1; i <= 1; i++) {
      const cx = wrap(ix + i, cells);
      const cy = wrap(iy + j, rows);
      const px = ix + i + hash(cx, cy, seed);
      const py = iy + j + hash(cx, cy, seed + 1);
      const d = Math.hypot(px - fx, py - fy);
      if (d < f1) {
        f2 = f1;
        f1 = d;
        id = hash(cx, cy, seed + 2);
      } else if (d < f2) f2 = d;
    }
  return { f1, f2, id };
}

export const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));

/** A tiling RGBA8 texture with mipmaps and anisotropic filtering (data, not colour: no colour-space conversion). */
export function tilingTexture(data: Uint8Array, size: number, anisotropy = 1): DataTexture {
  const tex = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = anisotropy;
  tex.colorSpace = NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

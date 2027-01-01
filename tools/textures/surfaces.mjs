/**
 * Makes viewer/public/textures/<name>.jpg: what streets, pavements, lawns, walls and roofs are made of close up, from
 * photographs of Poly Haven (CC0; authors and links in CREDITS.md). Download four maps of each (`diff`, `nor_gl`, `ao`
 * and `rough`, 1k, JPG) to one folder first, for example
 *
 *   https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/asphalt_pit_lane/asphalt_pit_lane_diff_1k.jpg
 *
 *   node tools/textures/surfaces.mjs <folder> [name …]
 *
 * The game gives each surface its colour (viewer/src/photo-surfaces.ts), so a file holds only what the photograph adds:
 * four grey pictures of 512 px side by side in one of 1024 px,
 *
 *   how bright it is (0.5: as the mean)  |  its slope along u
 *   its slope along v                    |  its tint, warm above 0.5 (or its roughness)
 *
 * Grey pictures keep the slopes free of the colour compression of JPEG. Broad light and dark patches are evened out,
 * so that the tiles do not show from afar.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import jpeg from 'jpeg-js';

/** `even`: how much of the broad patches goes; `shade`: how much the light between the stones counts; `fourth`: what the last picture holds; `quality`: of the JPEG. */
export const SURFACES = {
  asphalt: { id: 'asphalt_pit_lane', even: 0.6, shade: 0.8, fourth: 'rough', quality: 76 },
  slabs: { id: 'concrete_pavement_02', even: 0.2, shade: 0.8, fourth: 'tint', quality: 80 },
  setts: { id: 'cobblestone_floor_04', even: 0.3, shade: 0.7, fourth: 'tint', quality: 78 },
  gravel: { id: 'gravel_ground_01', even: 0.7, shade: 0.8, fourth: 'tint', quality: 74 },
  grass: { id: 'leafy_grass', even: 0.8, shade: 0.7, fourth: 'tint', quality: 74 },
  plaster: { id: 'painted_plaster_wall', even: 0.35, shade: 0.5, fourth: 'tint', quality: 82 },
  tiles: { id: 'clay_roof_tiles_03', even: 0.3, shade: 0.6, fourth: 'tint', quality: 80 },
  pantiles: { id: 'roof_09', even: 0.5, shade: 0.6, fourth: 'tint', quality: 80 },
  brick: { id: 'brick_wall_006', even: 0.3, shade: 0.7, fourth: 'tint', quality: 78 },
  stains: { id: 'concrete_wall_003', even: 0.1, shade: 0.5, fourth: 'tint', quality: 82 },
};

const SIDE = 512;
const wrap = (i) => ((i % SIDE) + SIDE) % SIDE;
const linear = Float32Array.from({ length: 256 }, (_, v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));

/** One map, brought to 512 px by averaging, as `channels` planes of numbers that `value` makes from the bytes. */
function read(file, channels, value) {
  const { width, height, data } = jpeg.decode(readFileSync(file), { useTArray: true });
  const step = width / SIDE;
  if (width !== height || !Number.isInteger(step)) throw new Error(`${file}: ${width} × ${height} px, not a square with a multiple of ${SIDE}`);
  const planes = Array.from({ length: channels }, () => new Float32Array(SIDE * SIDE));
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const to = Math.floor(y / step) * SIDE + Math.floor(x / step);
      const from = (y * width + x) * 4;
      for (let c = 0; c < channels; c++) planes[c][to] += value(data[from + c]) / (step * step);
    }
  return planes;
}

const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;

/** The broad patches: a box blur of `r` px each way, three times (about a bell curve), over the edges. */
function broad(plane, r) {
  let from = plane;
  for (let pass = 0; pass < 3; pass++)
    for (const [along, across] of [[1, SIDE], [SIDE, 1]]) {
      const to = new Float32Array(from.length);
      for (let line = 0; line < SIDE; line++) {
        const at = (i) => from[line * across + wrap(i) * along];
        let sum = 0;
        for (let i = -r; i <= r; i++) sum += at(i);
        for (let i = 0; i < SIDE; i++) {
          to[line * across + i * along] = sum / (2 * r + 1);
          sum += at(i + r + 1) - at(i - r);
        }
      }
      from = to;
    }
  return from;
}

/** The four planes of a surface, each 0 … 1. */
export function planesOf(folder, { id, even, shade, fourth }) {
  const map = (name) => join(folder, `${id}_${name}_1k.jpg`);
  const [r, g, b] = read(map('diff'), 3, (v) => linear[v]);
  const [ao] = read(map('ao'), 1, (v) => v / 255);
  // (the maps hold the slopes for v up; ours goes down the picture)
  const [nx, ny, nz] = read(map('nor_gl'), 3, (v) => v / 127.5 - 1);
  const light = r.map((_, i) => (0.2126 * r[i] + 0.7152 * g[i] + 0.0722 * b[i]) * ao[i] ** shade);
  const patches = broad(light, 40);
  const all = mean(light);
  const flat = light.map((v, i) => v / (all * (patches[i] / all) ** even));
  const level = mean(flat);
  const slope = (n, sign) => {
    const s = n.map((v, i) => (sign * v) / Math.max(nz[i], 0.35));
    // (a photographed surface can lean as a whole; what is steeper than 45° is cut off, more on one side than on the other)
    let lean = 0;
    for (let i = 0; i < 8; i++) lean += mean(s.map((v) => Math.max(-1, Math.min(1, v - lean))));
    return s.map((v) => 0.5 + 0.5 * (v - lean));
  };
  let last;
  if (fourth === 'rough') last = read(map('rough'), 1, (v) => v / 255)[0];
  else {
    const warm = r.map((_, i) => Math.log((r[i] + 0.01) / (b[i] + 0.01)));
    const middle = mean(warm);
    const spread = Math.sqrt(mean(warm.map((v) => (v - middle) ** 2)));
    last = warm.map((v) => 0.5 + (0.2 * (v - middle)) / spread);
  }
  return [flat.map((v) => (0.5 * v) / level), slope(nx, 1), slope(ny, -1), last];
}

/** Four planes as one grey picture, two by two. */
export function pictureOf(planes) {
  const data = Buffer.alloc(4 * SIDE * SIDE * 4, 255);
  planes.forEach((plane, k) => {
    for (let y = 0; y < SIDE; y++)
      for (let x = 0; x < SIDE; x++) {
        const o = ((y + (k >> 1) * SIDE) * 2 * SIDE + x + (k & 1) * SIDE) * 4;
        data[o] = data[o + 1] = data[o + 2] = Math.max(0, Math.min(255, Math.round(plane[y * SIDE + x] * 255)));
      }
  });
  return { width: 2 * SIDE, height: 2 * SIDE, data };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [folder, ...names] = process.argv.slice(2);
  if (!folder) throw new Error('usage: node tools/textures/surfaces.mjs <folder with the downloads> [name …]');
  const to = fileURLToPath(new URL('../../viewer/public/textures/', import.meta.url));
  mkdirSync(to, { recursive: true });
  for (const [name, surface] of Object.entries(SURFACES)) {
    if (names.length && !names.includes(name)) continue;
    const { data } = jpeg.encode(pictureOf(planesOf(folder, surface)), surface.quality);
    writeFileSync(join(to, `${name}.jpg`), data);
    console.log(`${name}.jpg  ${Math.round(data.length / 1024)} kB  from ${surface.id}`);
  }
}

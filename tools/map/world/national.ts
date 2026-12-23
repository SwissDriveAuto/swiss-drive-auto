/**
 * The national base of a world package (spec v0.22): the coarse levels of the
 * quadtree over the whole country around a canton, with heights from the
 * national height model DHM25 (25 m matrix model, swisstopo free geodata),
 * the land cover of swissTLM3D, and the motorways and main roads.
 *
 * - DHM25 is published as one zipped ESRI ASCII grid in LV03. It is converted
 *   once into a cache file of 16-bit decimetres in LV95 (LV03 + 2'000'000 /
 *   1'000'000 m; the difference to the exact transformation is about a metre,
 *   far below the 25 m cells), which jobs read by windows.
 * - Where swissALTI3D is on disk it wins; around it a correction field (the
 *   difference between the two, spread outwards and faded to nothing over
 *   CORRECTION_FADE m) bends DHM25 onto it, so there is no wall at the edge
 *   of the detailed data.
 * - The country is Switzerland and Liechtenstein (`tlm_landesgebiet` of
 *   swissBOUNDARIES3D), as 1 km cells.
 */
import { open, readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { boundingRect, type MultiPolygon, type Rect } from '../../lib/geometry.ts';
import { parseGpkg } from '../geopackage.ts';
import type { Grid } from '../raster.ts';
import { firstZipEntryStream } from '../zip.ts';

/** Levels of the national base: 16 km roots, 8 km and 4 km tiles (post spacing 64, 32 and 16 m). */
export const NATIONAL_LEVELS = 3;
/** The coarse terrain of these levels and finer (post spacing up to 16 m) is fitted under the national roads. */
export const NATIONAL_FIT_SPACING = 16;
/** DHM25 cell size, m. */
export const DHM25_RES = 25;
/** Over this distance from the detailed heights the correction fades to nothing, m. */
export const CORRECTION_FADE = 400;
/** Cell size of the correction field, m. */
export const CORRECTION_RES = 32;
/** No data in the cache file. */
const NODATA = 0xffff;

/** The DHM25 cache file's grid (LV95, cell centres at minE + (i + 0.5) · res). */
export interface Dhm25Head {
  minE: number;
  maxN: number;
  res: number;
  width: number;
  height: number;
}

const HEAD_BYTES = 256;

/**
 * Converts the zipped DHM25 ASCII grid into the cache file: a 256-byte JSON
 * header, then row-major (north first) uint16 heights in decimetres, 0xffff
 * where there is no data. Written atomically. Returns the header and counts.
 */
export async function convertDhm25(zipFile: string, out: string): Promise<Dhm25Head & { valid: number }> {
  const stream = await firstZipEntryStream(zipFile);
  const header: Record<string, number> = {};
  let data: Uint16Array | undefined;
  let head: Dhm25Head | undefined;
  let nodata = -9999;
  let i = 0;
  let valid = 0;
  // a small parser over the bytes: the header lines, then numbers separated by blanks
  let headerLines = 0;
  let line = '';
  let num = 0;
  let frac = 0;
  let scale = 0;
  let neg = false;
  let digits = false;
  const push = () => {
    if (!digits) return;
    const v = (neg ? -1 : 1) * (num + (scale ? frac / scale : 0));
    if (i < data!.length) {
      if (v === nodata || v < -100) data![i] = NODATA;
      else {
        data![i] = Math.max(0, Math.min(NODATA - 1, Math.round(v * 10)));
        valid++;
      }
    }
    i++;
    num = 0;
    frac = 0;
    scale = 0;
    neg = false;
    digits = false;
  };
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    let k = 0;
    while (!data && k < chunk.length) {
      const c = chunk[k++]!;
      if (c !== 10) {
        line += String.fromCharCode(c);
        continue;
      }
      const [name, value] = line.trim().split(/\s+/);
      line = '';
      if (!name) continue;
      header[name.toLowerCase()] = Number(value);
      headerLines++;
      if (headerLines === 6) {
        const res = header.cellsize!;
        const width = header.ncols!;
        const height = header.nrows!;
        nodata = header.nodata_value ?? -9999;
        // LV03 to LV95 by the false-origin shift; the corner (not the centre) of the lower-left cell
        head = { minE: header.xllcorner! + 2_000_000, maxN: header.yllcorner! + 1_000_000 + height * res, res, width, height };
        data = new Uint16Array(width * height);
      }
    }
    for (; k < chunk.length; k++) {
      const c = chunk[k]!;
      if (c >= 48 && c <= 57) {
        digits = true;
        if (scale) {
          frac = frac * 10 + (c - 48);
          scale *= 10;
        } else num = num * 10 + (c - 48);
      } else if (c === 46) scale = 1;
      else if (c === 45) neg = true;
      else push();
    }
  }
  push();
  if (!data || !head) throw new Error(`${zipFile}: not an ESRI ASCII grid`);
  if (i !== data.length) throw new Error(`${zipFile}: ${i} values for a ${head.width} × ${head.height} grid`);
  const json = Buffer.alloc(HEAD_BYTES, 32);
  json.write(JSON.stringify(head));
  await mkdir(path.dirname(out), { recursive: true });
  const tmp = `${out}.${process.pid}.tmp`;
  const fh = await open(tmp, 'w');
  try {
    await fh.write(json, 0, HEAD_BYTES, 0);
    await fh.write(new Uint8Array(data.buffer), 0, data.byteLength, HEAD_BYTES);
  } finally {
    await fh.close();
  }
  await rename(tmp, out);
  return { ...head, valid };
}

async function readHead(file: string): Promise<Dhm25Head> {
  const fh = await open(file, 'r');
  try {
    const b = Buffer.alloc(HEAD_BYTES);
    await fh.read(b, 0, HEAD_BYTES, 0);
    return JSON.parse(b.toString('utf8').trim()) as Dhm25Head;
  } finally {
    await fh.close();
  }
}

/** The whole DHM25 cache in memory (about 280 MB; for jobs that sample it everywhere). */
export async function loadDhm25(file: string): Promise<{ head: Dhm25Head; data: Uint16Array }> {
  const buf = await readFile(file);
  const head = JSON.parse(buf.subarray(0, HEAD_BYTES).toString('utf8').trim()) as Dhm25Head;
  const data = new Uint16Array(buf.buffer.slice(buf.byteOffset + HEAD_BYTES, buf.byteOffset + HEAD_BYTES + head.width * head.height * 2));
  return { head, data };
}

/** Bilinear height of the DHM25 at (e, n), NaN outside its data (a missing neighbour is left out of the weights). */
export function dhmSample(d: { head: Dhm25Head; data: Uint16Array }, e: number, n: number): number {
  const h = d.head;
  const fx = (e - h.minE) / h.res - 0.5;
  const fy = (h.maxN - n) / h.res - 0.5;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  let s = 0;
  let w = 0;
  for (let dy = 0; dy < 2; dy++)
    for (let dx = 0; dx < 2; dx++) {
      const x = x0 + dx;
      const y = y0 + dy;
      if (x < 0 || y < 0 || x >= h.width || y >= h.height) continue;
      const v = d.data[y * h.width + x]!;
      if (v === NODATA) continue;
      const k = (dx ? tx : 1 - tx) * (dy ? ty : 1 - ty);
      s += (v / 10) * k;
      w += k;
    }
  return w > 1e-9 ? s / w : Number.NaN;
}

/**
 * Reads the DHM25 cells over `rect` (plus a cell) from the cache file as a
 * height grid (NaN without data), averaged down by whole cells to about
 * `res` m when that is coarser than 50 m, so coarse tiles do not alias.
 */
export async function readDhm25(file: string, rect: Rect, res: number): Promise<Grid> {
  const h = await readHead(file);
  const x0 = Math.max(0, Math.floor((rect.minE - h.minE) / h.res) - 1);
  const x1 = Math.min(h.width, Math.ceil((rect.maxE - h.minE) / h.res) + 1);
  const y0 = Math.max(0, Math.floor((h.maxN - rect.maxN) / h.res) - 1);
  const y1 = Math.min(h.height, Math.ceil((h.maxN - rect.minN) / h.res) + 1);
  const w = Math.max(0, x1 - x0);
  const hh = Math.max(0, y1 - y0);
  const data = new Float32Array(Math.max(1, w * hh)).fill(Number.NaN);
  if (w > 0 && hh > 0) {
    const fh = await open(file, 'r');
    try {
      const row = Buffer.alloc(w * 2);
      for (let y = 0; y < hh; y++) {
        await fh.read(row, 0, w * 2, HEAD_BYTES + ((y0 + y) * h.width + x0) * 2);
        for (let x = 0; x < w; x++) {
          const v = row.readUInt16LE(x * 2);
          if (v !== NODATA) data[y * w + x] = v / 10;
        }
      }
    } finally {
      await fh.close();
    }
  }
  let grid: Grid = { minE: h.minE + x0 * h.res, maxN: h.maxN - y0 * h.res, res: h.res, width: Math.max(1, w), height: Math.max(1, hh), bands: 1, data };
  const k = Math.floor(res / h.res);
  if (k >= 2) grid = boxDown(grid, k);
  return grid;
}

/** Averages a height grid down by k × k cells (NaN cells left out). */
function boxDown(g: Grid, k: number): Grid {
  const w = Math.ceil(g.width / k);
  const h = Math.ceil(g.height / k);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let s = 0;
      let n = 0;
      for (let j = y * k; j < Math.min(g.height, y * k + k); j++)
        for (let i = x * k; i < Math.min(g.width, x * k + k); i++) {
          const v = g.data[j * g.width + i]!;
          if (Number.isNaN(v)) continue;
          s += v;
          n++;
        }
      out[y * w + x] = n ? s / n : Number.NaN;
    }
  return { minE: g.minE, maxN: g.maxN, res: g.res * k, width: w, height: h, bands: 1, data: out };
}

/** Switzerland and Liechtenstein from swissBOUNDARIES3D (`tlm_landesgebiet`), LV95. */
export function nationOutline(gpkg: string): MultiPolygon {
  const db = new DatabaseSync(gpkg, { readOnly: true });
  try {
    const rows = db.prepare("SELECT geom FROM tlm_landesgebiet WHERE icc IN ('CH', 'LI')").all() as { geom: Uint8Array }[];
    const polygon: MultiPolygon = rows.flatMap((r) => parseGpkg(r.geom).polygons);
    if (!polygon.length) throw new Error(`no country outline in ${gpkg}`);
    return polygon;
  } finally {
    db.close();
  }
}

/** The most edges in a piece of the border line (`borderLines`). */
const BORDER_PIECE = 256;

/**
 * The outer border of a country outline as lines (flat E, N): its rings
 * without the edges that two of its polygons share (Switzerland and
 * Liechtenstein: swisstopo maps both, so the data does not change there).
 * The lines are cut into pieces at points that depend on the outline only:
 * neighbouring blocks simplify the same pieces and so draw the same line,
 * and a block takes only the pieces near it.
 */
export function borderLines(outline: MultiPolygon): number[][] {
  const edgeKey = (a: readonly number[], b: readonly number[]): string => {
    const [p, q] = [`${a[0]},${a[1]}`, `${b[0]},${b[1]}`];
    return p < q ? `${p} ${q}` : `${q} ${p}`;
  };
  const rings = outline.flat();
  const count = new Map<string, number>();
  for (const ring of rings)
    for (let i = 0; i + 1 < ring.length; i++) {
      const key = edgeKey(ring[i]!, ring[i + 1]!);
      count.set(key, (count.get(key) ?? 0) + 1);
    }
  const out: number[][] = [];
  for (const ring of rings) {
    let line: number[] | undefined;
    for (let i = 0; i + 1 < ring.length; i++) {
      const [a, b] = [ring[i]!, ring[i + 1]!];
      if (count.get(edgeKey(a, b))! > 1) {
        line = undefined;
        continue;
      }
      if (!line || line.length > BORDER_PIECE * 2) out.push((line = [a[0], a[1]]));
      line.push(b[0], b[1]);
    }
  }
  return out;
}

/**
 * The 1 km cells (keys "e,n" in km of their south-west corner, as region.ts)
 * that a polygon meets: the cells its edges pass through and those whose
 * centre is inside. Fast for a country (a scan line per row of cells).
 */
export function polygonCells(mp: MultiPolygon): string[] {
  const r = boundingRect(mp);
  const out = new Set<string>();
  const rings = mp.flat();
  // the cells along every edge (sampled finer than a cell)
  for (const ring of rings)
    for (let i = 0; i + 1 < ring.length; i++) {
      const [ae, an] = ring[i]!;
      const [be, bn] = ring[i + 1]!;
      const steps = Math.max(1, Math.ceil(Math.hypot(be - ae, bn - an) / 250));
      for (let s = 0; s <= steps; s++) out.add(`${Math.floor((ae + ((be - ae) * s) / steps) / 1000)},${Math.floor((an + ((bn - an) * s) / steps) / 1000)}`);
    }
  // the cells whose centre is inside (even-odd over all rings, so holes stay out)
  for (let n = Math.floor(r.minN / 1000); n < Math.ceil(r.maxN / 1000); n++) {
    const y = n * 1000 + 500;
    const xs: number[] = [];
    for (const ring of rings)
      for (let i = 0; i + 1 < ring.length; i++) {
        const [ae, an] = ring[i]!;
        const [be, bn] = ring[i + 1]!;
        if (an <= y !== bn <= y) xs.push(ae + ((y - an) / (bn - an)) * (be - ae));
      }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2)
      for (let e = Math.ceil((xs[k]! - 500) / 1000); (e * 1000 + 500) < xs[k + 1]!; e++) out.add(`${e},${n}`);
  }
  return [...out];
}

/** The country's 1 km cells, cached next to the boundaries (the outline is large). */
export async function nationCells(gpkg: string, cache: string): Promise<{ cells: string[]; rect: Rect }> {
  const file = path.join(cache, 'nation-cells.json');
  try {
    const c = JSON.parse(await readFile(file, 'utf8')) as { source: string; cells: string[]; rect: Rect };
    if (c.source === path.basename(gpkg)) return c;
  } catch {
    // not yet
  }
  const outline = nationOutline(gpkg);
  const res = { source: path.basename(gpkg), cells: polygonCells(outline), rect: boundingRect(outline) };
  await mkdir(cache, { recursive: true });
  await writeFile(`${file}.tmp`, JSON.stringify(res));
  await rename(`${file}.tmp`, file);
  return res;
}

/**
 * Chamfer distance (m) from every cell of a w × h grid of `res` m to the
 * nearest cell where `has` is true (0 there; Infinity when there is none).
 */
export function distanceField(has: Uint8Array, w: number, h: number, res: number): Float32Array {
  const d = new Float32Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = has[i] ? 0 : Infinity;
  const a = res;
  const b = res * Math.SQRT2;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let v = d[i]!;
      if (x > 0) v = Math.min(v, d[i - 1]! + a);
      if (y > 0) {
        v = Math.min(v, d[i - w]! + a);
        if (x > 0) v = Math.min(v, d[i - w - 1]! + b);
        if (x + 1 < w) v = Math.min(v, d[i - w + 1]! + b);
      }
      d[i] = v;
    }
  for (let y = h - 1; y >= 0; y--)
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      let v = d[i]!;
      if (x + 1 < w) v = Math.min(v, d[i + 1]! + a);
      if (y + 1 < h) {
        v = Math.min(v, d[i + w]! + a);
        if (x + 1 < w) v = Math.min(v, d[i + w + 1]! + b);
        if (x > 0) v = Math.min(v, d[i + w - 1]! + b);
      }
      d[i] = v;
    }
  return d;
}

/** Weight of the correction at distance d from the detailed heights: 1 at the edge, smoothly 0 at CORRECTION_FADE. */
export function correctionWeight(d: number): number {
  const t = Math.min(1, Math.max(0, d / CORRECTION_FADE));
  return 1 - t * t * (3 - 2 * t);
}

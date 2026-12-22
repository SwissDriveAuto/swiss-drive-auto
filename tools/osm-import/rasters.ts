/**
 * The free global rasters, read over the network window by window (they are
 * cloud-optimised GeoTIFFs, so only the part around the area is fetched):
 * Copernicus DEM GLO-30 heights, Sentinel-2 true-colour imagery and the tree
 * cover of ESA WorldCover.
 */
import { fromUrl, type GeoTIFF, type GeoTIFFImage } from 'geotiff';
import type { BboxWgs84, Rect } from '../lib/geometry.ts';
import type { Converter } from '../lib/crs.ts';
import { utmOfEpsg, wgs84ToLocal, type LocalFrame } from '../lib/tmerc.ts';
import { inRing } from './features.ts';

/** A north-up raster: pixel (col, row) has its centre at x0 + (col + ½) · dx, y0 − (row + ½) · dy. */
export interface Raster {
  x0: number;
  y0: number;
  dx: number;
  dy: number;
  width: number;
  height: number;
  bands: number;
  data: Float32Array | Uint8Array;
}

/** Catmull–Rom weights of the four samples round a position. */
const cubic = (t: number): [number, number, number, number] => [-t / 2 + t * t - (t * t * t) / 2, 1 - 2.5 * t * t + 1.5 * t * t * t, t / 2 + 2 * t * t - 1.5 * t * t * t, (-t * t + t * t * t) / 2];

export function sampleRaster(r: Raster, x: number, y: number, band = 0, smooth = false): number {
  const fx = (x - r.x0) / r.dx - 0.5;
  const fy = (r.y0 - y) / r.dy - 0.5;
  const cx = Math.floor(fx);
  const cy = Math.floor(fy);
  const at = (c: number, w: number): number => r.data[(Math.min(r.height - 1, Math.max(0, w)) * r.width + Math.min(r.width - 1, Math.max(0, c))) * r.bands + band]!;
  const [tx, ty] = [fx - cx, fy - cy];
  if (!smooth) return (at(cx, cy) * (1 - tx) + at(cx + 1, cy) * tx) * (1 - ty) + (at(cx, cy + 1) * (1 - tx) + at(cx + 1, cy + 1) * tx) * ty;
  const wx = cubic(tx);
  const wy = cubic(ty);
  let v = 0;
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) v += wx[i]! * wy[j]! * at(cx - 1 + i, cy - 1 + j);
  return v;
}

/** Parts each edge of a rectangle is cut into to find its box in degrees; even, so the middle is one of the points. */
const BBOX_STEPS = 16;

/** The box in degrees round a rectangle of the grid. */
export function frameBbox(grid: Converter, r: Rect, pad = 0): BboxWgs84 {
  // points along the edges too: a parallel is not straight in the grid, so a wide box reaches farthest between its corners
  const along = (min: number, max: number): number[] => Array.from({ length: BBOX_STEPS + 1 }, (_, i) => min - pad + ((max - min + 2 * pad) * i) / BBOX_STEPS);
  const [es, ns] = [along(r.minE, r.maxE), along(r.minN, r.maxN)];
  const pts = [...es.flatMap((e) => [ns[0]!, ns.at(-1)!].map((n) => grid.toWgs84({ e, n }))), ...ns.flatMap((n) => [es[0]!, es.at(-1)!].map((e) => grid.toWgs84({ e, n })))];
  return [Math.min(...pts.map((p) => p.lon)), Math.min(...pts.map((p) => p.lat)), Math.max(...pts.map((p) => p.lon)), Math.max(...pts.map((p) => p.lat))];
}

/** The part of an image that covers [x0, y0, x1, y1] in its own coordinates, or undefined when they do not meet. */
async function readWindow(image: GeoTIFFImage, box: readonly [number, number, number, number]): Promise<Raster | undefined> {
  const [ox, oy] = image.getOrigin() as [number, number];
  const [rx, ry] = image.getResolution().map(Math.abs) as [number, number];
  const c0 = Math.max(0, Math.floor((box[0] - ox) / rx));
  const c1 = Math.min(image.getWidth(), Math.ceil((box[2] - ox) / rx));
  const r0 = Math.max(0, Math.floor((oy - box[3]) / ry));
  const r1 = Math.min(image.getHeight(), Math.ceil((oy - box[1]) / ry));
  if (c1 <= c0 || r1 <= r0) return undefined;
  const data = (await image.readRasters({ window: [c0, r0, c1, r1], interleave: true })) as unknown as Float32Array | Uint8Array;
  return { x0: ox + c0 * rx, y0: oy - r0 * ry, dx: rx, dy: ry, width: c1 - c0, height: r1 - r0, bands: image.getSamplesPerPixel(), data };
}

/** Times a network read is tried again after its connection drops, and the wait before the first retry, ms (doubled each time). */
const RETRIES = 3;
const RETRY_WAIT = 2000;

/**
 * Runs a network read, again when its connection drops (fetch fails with a
 * reset or a timeout, not with an answer of the server): a server under
 * load now and then resets one of the many range requests of a large read.
 * A connection can also drop while the body comes, after the answer began.
 */
/** Whether a read failed because its connection dropped: before the answer (`fetch failed`) or in its body (`terminated`). */
const dropped = (err: unknown): boolean => err instanceof TypeError && (err.message === 'fetch failed' || err.message === 'terminated');

export async function retrying<T>(read: () => Promise<T>, wait = RETRY_WAIT): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await read();
    } catch (err) {
      if (attempt === RETRIES || !dropped(err)) throw err;
      await new Promise((resolve) => setTimeout(resolve, wait * 2 ** attempt));
    }
  }
}

const two = (v: number, width: number): string => String(Math.abs(v)).padStart(width, '0');

/** The height model over a box in degrees, joined from its 1° tiles (sea without a tile: height 0). */
export async function copernicusHeights(bbox: BboxWgs84): Promise<Raster> {
  const parts: Raster[] = [];
  for (let lat = Math.floor(bbox[1]); lat <= Math.floor(bbox[3]); lat++)
    for (let lon = Math.floor(bbox[0]); lon <= Math.floor(bbox[2]); lon++) {
      const name = `Copernicus_DSM_COG_10_${lat < 0 ? 'S' : 'N'}${two(lat, 2)}_00_${lon < 0 ? 'W' : 'E'}${two(lon, 3)}_00_DEM`;
      const url = `https://copernicus-dem-30m.s3.amazonaws.com/${name}/${name}.tif`;
      // a degree of open sea has no tile: the bucket answers that the file is missing
      const head = await retrying(() => fetch(url, { method: 'HEAD' }));
      if (head.status === 404 || head.status === 403) continue;
      if (!head.ok) throw new Error(`Copernicus DEM ${name}: HTTP ${head.status}`);
      const part = await retrying(async () => readWindow(await (await fromUrl(url)).getImage(), bbox));
      if (part) parts.push(part);
    }
  if (!parts.length) throw new Error('no Copernicus heights cover the area');
  return mosaic(parts, bbox);
}

/**
 * Rasters in degrees joined over a box, on the grid of the finest of them:
 * north of 50° the tiles have fewer columns per degree, and a box across
 * such a line gets parts of different widths. Where no part lies (the sea), 0.
 */
export function mosaic(parts: readonly Raster[], bbox: BboxWgs84): Raster {
  const fine = parts.reduce((a, b) => (b.dx < a.dx ? b : a));
  const { dx, dy } = fine;
  // the finest part's pixels keep their places, so its heights are copied as they are
  const x0 = fine.x0 - Math.ceil((fine.x0 - bbox[0]) / dx - 1e-9) * dx;
  const y0 = fine.y0 + Math.ceil((bbox[3] - fine.y0) / dy - 1e-9) * dy;
  const width = Math.ceil((bbox[2] - x0) / dx - 1e-9);
  const height = Math.ceil((y0 - bbox[1]) / dy - 1e-9);
  const data = new Float32Array(width * height);
  for (const p of parts) {
    const [east, south] = [p.x0 + p.width * p.dx, p.y0 - p.height * p.dy];
    for (let row = 0; row < height; row++) {
      const y = y0 - (row + 0.5) * dy;
      if (y > p.y0 || y < south) continue;
      for (let col = 0; col < width; col++) {
        const x = x0 + (col + 0.5) * dx;
        if (x >= p.x0 && x <= east) data[row * width + col] = sampleRaster(p, x, y);
      }
    }
  }
  return { x0, y0, dx, dy, width, height, bands: 1, data };
}

/** Half the side of the window the bare ground is looked for in, pixels. */
const GROUND_REACH = 3;
/** The share of a window's pixels taken to lie on the ground or lower. */
const GROUND_SHARE = 0.2;

/**
 * The ground under a surface model. The 30 m heights include roofs and tree
 * tops; where the surface is covered (`covered`, 0–1 per pixel) the height
 * becomes that of the lower pixels around it, seen from the window's own
 * slope so hillsides stay. The result is smoothed, more where it is covered.
 */
export function bareGround(r: Raster, covered: (col: number, row: number) => number): Raster {
  const { width, height } = r;
  const at = (a: Float32Array | Uint8Array, c: number, w: number): number => a[Math.min(height - 1, Math.max(0, w)) * width + Math.min(width - 1, Math.max(0, c))]!;
  const out = new Float32Array(width * height);
  const share = new Float32Array(width * height);
  const k = GROUND_REACH;
  const sxx = ((2 * k + 1) * k * (k + 1) * (2 * k + 1)) / 3;
  for (let row = 0; row < height; row++)
    for (let col = 0; col < width; col++) {
      const i = row * width + col;
      const h = r.data[i]!;
      const w = (share[i] = Math.min(1, Math.max(0, covered(col, row))));
      if (w === 0) {
        out[i] = h;
        continue;
      }
      let sx = 0;
      let sy = 0;
      for (let y = -k; y <= k; y++)
        for (let x = -k; x <= k; x++) {
          const v = at(r.data, col + x, row + y) - h;
          sx += x * v;
          sy += y * v;
        }
      const flat: number[] = [];
      for (let y = -k; y <= k; y++) for (let x = -k; x <= k; x++) flat.push(at(r.data, col + x, row + y) - (sx * x + sy * y) / sxx);
      flat.sort((a, b) => a - b);
      out[i] = h * (1 - w) + flat[Math.floor(flat.length * GROUND_SHARE)]! * w;
    }
  const smooth = new Float32Array(width * height);
  for (let row = 0; row < height; row++)
    for (let col = 0; col < width; col++) {
      const sigma = 0.7 + share[row * width + col]! * 0.9;
      let s = 0;
      let n = 0;
      for (let y = -3; y <= 3; y++)
        for (let x = -3; x <= 3; x++) {
          const g = Math.exp(-(x * x + y * y) / (2 * sigma * sigma));
          s += g * at(out, col + x, row + y);
          n += g;
        }
      smooth[row * width + col] = s / n;
    }
  return { ...r, data: smooth };
}

export interface Scene {
  url: string;
  date: string;
  id: string;
}

/**
 * A scene of the catalogue: `tile` is its square of the Sentinel-2 grid
 * (MGRS), `cloud` its cloud cover in %, `footprint` the outer rings (degrees)
 * of the part that holds data.
 */
export interface SceneItem extends Scene {
  tile: string;
  cloud: number;
  footprint: [number, number][][];
}

const CATALOGUE = 'https://earth-search.aws.element84.com/v1/search';
/** Pages of the catalogue read at most (100 scenes each). */
const CATALOGUE_PAGES = 100;

/** The scenes of the box between two times that are nearly free of clouds, from the Earth Search catalogue. */
export async function searchScenes(bbox: BboxWgs84, from: string, to: string): Promise<SceneItem[]> {
  interface Item {
    id: string;
    geometry: { type: 'Polygon'; coordinates: [number, number][][] } | { type: 'MultiPolygon'; coordinates: [number, number][][][] };
    properties: { datetime: string; 'eo:cloud_cover': number; 'mgrs:utm_zone'?: number; 'mgrs:latitude_band'?: string; 'mgrs:grid_square'?: string };
    assets: { visual?: { href: string } };
  }
  const items: SceneItem[] = [];
  let body: unknown = { collections: ['sentinel-2-l2a'], bbox, datetime: `${from}/${to}`, query: { 'eo:cloud_cover': { lt: 5 } }, limit: 100 };
  for (let page = 0; body; page++) {
    if (page === CATALOGUE_PAGES) throw new Error(`the Sentinel-2 catalogue holds more than ${CATALOGUE_PAGES * 100} scenes over the area: name the scenes with --imagery`);
    const request = JSON.stringify(body);
    const json = await retrying(async () => {
      const res = await fetch(CATALOGUE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: request });
      if (!res.ok) throw new Error(`Sentinel-2 catalogue: HTTP ${res.status}`);
      return (await res.json()) as { features: Item[]; links?: { rel: string; body?: unknown }[] };
    });
    for (const i of json.features) {
      if (!i.assets.visual) continue;
      const p = i.properties;
      const tile = p['mgrs:utm_zone'] !== undefined ? `${p['mgrs:utm_zone']}${p['mgrs:latitude_band'] ?? ''}${p['mgrs:grid_square'] ?? ''}` : (i.id.split('_')[1] ?? i.id);
      const footprint = i.geometry.type === 'Polygon' ? [i.geometry.coordinates[0]!] : i.geometry.coordinates.map((poly) => poly[0]!);
      items.push({ id: i.id, url: i.assets.visual.href, date: p.datetime, tile, cloud: p['eo:cloud_cover'], footprint });
    }
    body = json.features.length ? json.links?.find((l) => l.rel === 'next')?.body : undefined;
  }
  return items;
}

/** Spacing of the points that the scenes' cover of a box is checked at, degrees of latitude (about 100 m): a gap between scenes narrower than that is filled with a mean colour. */
const COVER_STEP = 0.0009;

/**
 * The scenes to take the imagery of a box from, the first preferred where
 * they overlap. The least cloudy summer scene whose data covers the whole box
 * when there is one. Else the scenes of one day, so their colours meet without
 * a seam: the day whose scenes cover the most of the box, then the clearest;
 * and where they leave a part uncovered, the clearest scenes of other days
 * that cover the most of what is left. Empty when no summer scene lies there.
 */
export function pickScenes(items: readonly SceneItem[], bbox: BboxWgs84): Scene[] {
  // the summer months: May to September in the north, November to March in the south
  const summer = bbox[1] + bbox[3] >= 0 ? (m: number) => m >= 5 && m <= 9 : (m: number) => m >= 11 || m <= 3;
  const usable = items.filter((i) => summer(Number(i.date.slice(5, 7)))).sort((a, b) => a.cloud - b.cloud);
  const points: [number, number][] = [];
  // a degree of longitude is shorter than one of latitude by the cosine of the latitude
  const across = Math.max(1, Math.ceil(((bbox[2] - bbox[0]) * Math.cos((((bbox[1] + bbox[3]) / 2) * Math.PI) / 180)) / COVER_STEP));
  const up = Math.max(1, Math.ceil((bbox[3] - bbox[1]) / COVER_STEP));
  for (let y = 0; y <= up; y++) for (let x = 0; x <= across; x++) points.push([bbox[0] + ((bbox[2] - bbox[0]) * x) / across, bbox[1] + ((bbox[3] - bbox[1]) * y) / up]);
  // per scene, the points of the box its data covers
  const covers = new Map(usable.map((i) => [i, points.map((p) => i.footprint.some((ring) => inRing(p, ring)))]));
  const scene = ({ url, date, id }: SceneItem): Scene => ({ url, date, id });
  const whole = usable.find((i) => covers.get(i)!.every(Boolean));
  if (whole) return [scene(whole)];
  // the scenes of a list that add to the cover, each the one that adds the most (then the clearest), and the points left
  const greedy = (list: readonly SceneItem[], left: boolean[]): SceneItem[] => {
    const chosen: SceneItem[] = [];
    for (;;) {
      let best: { i: SceneItem; gain: number } | undefined;
      for (const i of list) {
        const gain = covers.get(i)!.reduce((n, c, k) => n + (c && left[k] ? 1 : 0), 0);
        if (gain > (best?.gain ?? 0)) best = { i, gain };
      }
      if (!best) return chosen;
      chosen.push(best.i);
      covers.get(best.i)!.forEach((c, k) => c && (left[k] = false));
    }
  };
  const days = new Map<string, SceneItem[]>();
  for (const i of usable) days.set(i.date.slice(0, 10), [...(days.get(i.date.slice(0, 10)) ?? []), i]);
  let first: { chosen: SceneItem[]; left: boolean[]; cloud: number } | undefined;
  for (const list of days.values()) {
    const left = points.map(() => true);
    const chosen = greedy(list, left);
    const cloud = Math.max(...chosen.map((i) => i.cloud));
    const better = !first || left.filter(Boolean).length < first.left.filter(Boolean).length || (left.filter(Boolean).length === first.left.filter(Boolean).length && cloud < first.cloud);
    if (chosen.length && better) first = { chosen, left, cloud };
  }
  if (!first) return [];
  return [...first.chosen, ...greedy(usable, first.left)].map(scene);
}

/** Sentinel-2's true-colour image is dark; this curve brings it near the look of an aerial photo. */
const TONE = Uint8Array.from({ length: 256 }, (_, v) => Math.round(255 * (v / 255) ** 0.72));

/** A colour (sRGB) and the index of the scene it comes from. */
export type SceneColour = [number, number, number, number];

/** Half the side of the block round a black pixel of a true-colour scene that decides whether it is empty, pixels. */
const EMPTY_REACH = 2;

/**
 * Whether a raster has data all round a point (the four pixels its value is
 * taken from): not beyond its edge, and none of them empty. A true-colour
 * scene marks its empty pixels 0 in every band, but a pixel in deep shadow
 * can be black too: a black pixel is empty only where most of the block
 * round it is black (the empty parts of a scene are kilometres wide, at the
 * edge of the satellite's pass).
 */
export function hasData(r: Raster, x: number, y: number): boolean {
  const cx = Math.floor((x - r.x0) / r.dx - 0.5);
  const cy = Math.floor((r.y0 - y) / r.dy - 0.5);
  if (cx < 0 || cy < 0 || cx + 1 >= r.width || cy + 1 >= r.height) return false;
  const black = (c: number, w: number): boolean => {
    for (let k = 0; k < r.bands; k++) if (r.data[(w * r.width + c) * r.bands + k]) return false;
    return true;
  };
  // most of the block round it black: so also the pixels along the edge of an empty part
  const empty = (c: number, w: number): boolean => {
    let [dark, all] = [0, 0];
    for (let j = Math.max(0, w - EMPTY_REACH); j <= Math.min(r.height - 1, w + EMPTY_REACH); j++)
      for (let i = Math.max(0, c - EMPTY_REACH); i <= Math.min(r.width - 1, c + EMPTY_REACH); i++) {
        all++;
        if (black(i, j)) dark++;
      }
    return dark * 2 > all;
  };
  for (const [c, w] of [[cx, cy], [cx + 1, cy], [cx, cy + 1], [cx + 1, cy + 1]] as const) if (black(c, w) && empty(c, w)) return false;
  return true;
}

/**
 * True-colour scenes round a rectangle of the frame, joined into one colour
 * lookup there: each point takes the first scene with data under it (its
 * index in `urls`), and none where no scene has (undefined). A scene may lie
 * in any UTM zone; one that does not reach the rectangle is left out.
 */
export async function sentinelColours(urls: readonly string[], grid: Converter, rect: Rect): Promise<(e: number, n: number) => SceneColour | undefined> {
  const b = frameBbox(grid, rect, 100);
  const parts: { raster: Raster; utm: LocalFrame; index: number }[] = [];
  for (const [index, url] of urls.entries()) {
    const { raster, utm } = await retrying(async () => {
      const image = await (await fromUrl(url)).getImage();
      const code = Number((image.getGeoKeys() as Record<string, unknown>).ProjectedCSTypeGeoKey);
      const utm = utmOfEpsg(code);
      if (!utm) throw new Error(`${url}: expected a UTM zone, found EPSG:${code}`);
      const corners = [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]].map(([lon, lat]) => wgs84ToLocal(utm, { lon: lon!, lat: lat! }));
      return { utm, raster: await readWindow(image, [Math.min(...corners.map((c) => c.e)) - 50, Math.min(...corners.map((c) => c.n)) - 50, Math.max(...corners.map((c) => c.e)) + 50, Math.max(...corners.map((c) => c.n)) + 50]) };
    });
    if (raster) parts.push({ raster, utm, index });
  }
  if (!parts.length) throw new Error('no Sentinel-2 scene reaches the area');
  return (e, n) => {
    const g = grid.toWgs84({ e, n });
    for (const { raster, utm, index } of parts) {
      const p = wgs84ToLocal(utm, g);
      if (!hasData(raster, p.e, p.n)) continue;
      const [r, gr, bl] = [0, 1, 2].map((k) => TONE[Math.min(255, Math.max(0, Math.round(sampleRaster(raster, p.e, p.n, k))))]!);
      return [r!, gr!, bl!, index];
    }
    return undefined;
  };
}

/**
 * The pixels (RGB, row by row from the north-west) of a square image from a
 * joined colour lookup; the scenes they come from, the most used first; the
 * number of pixels no scene covers, which take the mean colour of the others.
 * Undefined when no scene covers any.
 */
export function imageCell(colour: (e: number, n: number) => SceneColour | undefined, minE: number, maxN: number, gsd: number, size: number): { data: Uint8Array; scenes: number[]; empty: number; covered: number; mean: number[] } | undefined {
  const data = new Uint8Array(size * size * 3);
  const have = new Uint8Array(size * size);
  const sum = [0, 0, 0];
  const uses = new Map<number, number>();
  let covered = 0;
  for (let r = 0; r < size; r++)
    for (let c = 0; c < size; c++) {
      const v = colour(minE + (c + 0.5) * gsd, maxN - (r + 0.5) * gsd);
      if (!v) continue;
      const i = r * size + c;
      data.set(v.slice(0, 3), i * 3);
      for (let k = 0; k < 3; k++) sum[k]! += v[k]!;
      have[i] = 1;
      covered++;
      uses.set(v[3], (uses.get(v[3]) ?? 0) + 1);
    }
  if (!covered) return undefined;
  const mean = sum.map((s) => Math.round(s / covered));
  for (let i = 0; i < size * size; i++) if (!have[i]) data.set(mean, i * 3);
  return { data, scenes: [...uses].sort((a, b) => b[1] - a[1]).map(([i]) => i), empty: size * size - covered, covered, mean };
}

/** The classes of ESA WorldCover for trees and for built-up ground. */
export const TREES = 10;
export const BUILT_UP = 50;

/** The land cover at a point of the grid, a class of ESA WorldCover 2021 (10 m pixels, 3° tiles); 0 without data. */
export async function landCover(grid: Converter, rect: Rect): Promise<(e: number, n: number) => number> {
  const bbox = frameBbox(grid, rect, 100);
  const parts: Raster[] = [];
  for (let lat = Math.floor(bbox[1] / 3) * 3; lat <= bbox[3]; lat += 3)
    for (let lon = Math.floor(bbox[0] / 3) * 3; lon <= bbox[2]; lon += 3) {
      const name = `ESA_WorldCover_10m_2021_v200_${lat < 0 ? 'S' : 'N'}${two(lat, 2)}${lon < 0 ? 'W' : 'E'}${two(lon, 3)}_Map.tif`;
      const part = await retrying(async () => readWindow(await (await fromUrl(`https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/${name}`)).getImage(), bbox));
      if (part) parts.push(part);
    }
  return (e, n) => {
    const p = grid.toWgs84({ e, n });
    for (const r of parts) {
      const c = Math.floor((p.lon - r.x0) / r.dx);
      const w = Math.floor((r.y0 - p.lat) / r.dy);
      if (c >= 0 && w >= 0 && c < r.width && w < r.height) return r.data[w * r.width + c]!;
    }
    return 0;
  };
}

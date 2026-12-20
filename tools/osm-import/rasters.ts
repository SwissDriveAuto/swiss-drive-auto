/**
 * The free global rasters, read over the network window by window (they are
 * cloud-optimised GeoTIFFs, so only the part around the area is fetched):
 * Copernicus DEM GLO-30 heights, Sentinel-2 true-colour imagery and the tree
 * cover of ESA WorldCover.
 */
import { fromUrl, type GeoTIFF, type GeoTIFFImage } from 'geotiff';
import type { BboxWgs84, Rect } from '../lib/geometry.ts';
import { localToWgs84, utmOfEpsg, wgs84ToLocal, type LocalFrame } from '../lib/tmerc.ts';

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

/** The box in degrees round a rectangle of the frame. */
export function frameBbox(f: LocalFrame, r: Rect, pad = 0): BboxWgs84 {
  const pts = [r.minE - pad, (r.minE + r.maxE) / 2, r.maxE + pad].flatMap((e) => [r.minN - pad, r.maxN + pad].map((n) => localToWgs84(f, { e, n })));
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

const two = (v: number, width: number): string => String(Math.abs(v)).padStart(width, '0');

/** The height model over a box in degrees, joined from its 1° tiles (sea without a tile: height 0). */
export async function copernicusHeights(bbox: BboxWgs84): Promise<Raster> {
  const parts: Raster[] = [];
  for (let lat = Math.floor(bbox[1]); lat <= Math.floor(bbox[3]); lat++)
    for (let lon = Math.floor(bbox[0]); lon <= Math.floor(bbox[2]); lon++) {
      const name = `Copernicus_DSM_COG_10_${lat < 0 ? 'S' : 'N'}${two(lat, 2)}_00_${lon < 0 ? 'W' : 'E'}${two(lon, 3)}_00_DEM`;
      const url = `https://copernicus-dem-30m.s3.amazonaws.com/${name}/${name}.tif`;
      // a degree of open sea has no tile: the bucket answers that the file is missing
      const head = await fetch(url, { method: 'HEAD' });
      if (head.status === 404 || head.status === 403) continue;
      if (!head.ok) throw new Error(`Copernicus DEM ${name}: HTTP ${head.status}`);
      const part = await readWindow(await (await fromUrl(url)).getImage(), bbox);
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

/** The least cloudy Sentinel-2 scene of the summer months that covers the box, from the Earth Search catalogue. */
export async function findScene(bbox: BboxWgs84, from: string, to: string): Promise<Scene> {
  const res = await fetch('https://earth-search.aws.element84.com/v1/search', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ collections: ['sentinel-2-l2a'], bbox, datetime: `${from}/${to}`, query: { 'eo:cloud_cover': { lt: 5 }, 's2:nodata_pixel_percentage': { lt: 1 } }, limit: 100 }),
  });
  if (!res.ok) throw new Error(`Sentinel-2 catalogue: HTTP ${res.status}`);
  interface Item {
    id: string;
    bbox: BboxWgs84;
    properties: { datetime: string; 'eo:cloud_cover': number };
    assets: { visual?: { href: string } };
  }
  const { features } = (await res.json()) as { features: Item[] };
  const month = (i: Item): number => Number(i.properties.datetime.slice(5, 7));
  // the summer months: May to September in the north, November to March in the south
  const summer = bbox[1] + bbox[3] >= 0 ? (m: number) => m >= 5 && m <= 9 : (m: number) => m >= 11 || m <= 3;
  const usable = features.filter((i) => i.assets.visual && i.bbox[0] <= bbox[0] && i.bbox[1] <= bbox[1] && i.bbox[2] >= bbox[2] && i.bbox[3] >= bbox[3] && summer(month(i)));
  const best = usable.sort((a, b) => a.properties['eo:cloud_cover'] - b.properties['eo:cloud_cover'])[0];
  if (!best) throw new Error('no cloudless Sentinel-2 scene covers the whole area in one tile; name one with --imagery <url of its TCI.tif>');
  return { url: best.assets.visual!.href, date: best.properties.datetime, id: best.id };
}

/** Sentinel-2's true-colour image is dark; this curve brings it near the look of an aerial photo. */
const TONE = Uint8Array.from({ length: 256 }, (_, v) => Math.round(255 * (v / 255) ** 0.72));

/** A true-colour scene round a rectangle of the frame, as a colour lookup there. */
export async function sentinelColours(url: string, f: LocalFrame, rect: Rect): Promise<(e: number, n: number) => [number, number, number]> {
  const image = await (await fromUrl(url)).getImage();
  const code = Number((image.getGeoKeys() as Record<string, unknown>).ProjectedCSTypeGeoKey);
  const utm = utmOfEpsg(code);
  if (!utm) throw new Error(`${url}: expected a UTM zone, found EPSG:${code}`);
  const b = frameBbox(f, rect, 100);
  const corners = [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]].map(([lon, lat]) => wgs84ToLocal(utm, { lon: lon!, lat: lat! }));
  const want = [Math.min(...corners.map((c) => c.e)), Math.min(...corners.map((c) => c.n)), Math.max(...corners.map((c) => c.e)), Math.max(...corners.map((c) => c.n))] as const;
  const raster = await readWindow(image, [want[0] - 50, want[1] - 50, want[2] + 50, want[3] + 50]);
  // a scene that covers only part of the area would have its edge stretched over the rest
  if (!raster || raster.x0 > want[0] || raster.y0 < want[3] || raster.x0 + raster.width * raster.dx < want[2] || raster.y0 - raster.height * raster.dy > want[1]) throw new Error(`${url} does not cover the whole area: name a scene that does with --imagery`);
  return (e, n) => {
    const p = wgs84ToLocal(utm, localToWgs84(f, { e, n }));
    return [0, 1, 2].map((k) => TONE[Math.min(255, Math.max(0, Math.round(sampleRaster(raster, p.e, p.n, k))))]!) as [number, number, number];
  };
}

/** The class of ESA WorldCover that is tree cover. */
const TREES = 10;

/** Whether trees cover a point of the frame, from ESA WorldCover 2021 (10 m pixels, 3° tiles). */
export async function treeCover(f: LocalFrame, rect: Rect): Promise<(e: number, n: number) => boolean> {
  const bbox = frameBbox(f, rect, 100);
  const parts: Raster[] = [];
  for (let lat = Math.floor(bbox[1] / 3) * 3; lat <= bbox[3]; lat += 3)
    for (let lon = Math.floor(bbox[0] / 3) * 3; lon <= bbox[2]; lon += 3) {
      const name = `ESA_WorldCover_10m_2021_v200_${lat < 0 ? 'S' : 'N'}${two(lat, 2)}${lon < 0 ? 'W' : 'E'}${two(lon, 3)}_Map.tif`;
      const part = await readWindow(await (await fromUrl(`https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/${name}`)).getImage(), bbox);
      if (part) parts.push(part);
    }
  return (e, n) => {
    const p = localToWgs84(f, { e, n });
    for (const r of parts) {
      const c = Math.floor((p.lon - r.x0) / r.dx);
      const w = Math.floor((r.y0 - p.lat) / r.dy);
      if (c >= 0 && w >= 0 && c < r.width && w < r.height) return r.data[w * r.width + c] === TREES;
    }
    return false;
  };
}

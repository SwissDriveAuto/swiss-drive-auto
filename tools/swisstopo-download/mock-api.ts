/**
 * A fake swisstopo STAC API and geo.admin.ch canton lookup for tests.
 * Everything here is fictional: a 3 × 2 km square "canton" XX and tiles around it.
 */
import { createHash } from 'node:crypto';
import { crc32, deflateRawSync } from 'node:zlib';
import { NATIONAL_HEIGHTS } from './profiles.ts';
import { lv95ToWgs84 } from '../lib/lv95.ts';
import type { FetchFn } from '../lib/http.ts';
import type { StacAsset, StacItem } from './stac.ts';

export const ROOT = 'https://stac.test/v1';
export const CANTON_API = 'https://geoadmin.test/find';
export const FILES = 'https://files.test';

/** Canton XX: E 2500000..2503000, N 1100000..1102000. */
export const CANTON_RING: [number, number][] = [
  [2500000, 1100000],
  [2503000, 1100000],
  [2503000, 1102000],
  [2500000, 1102000],
  [2500000, 1100000],
];

export function body(href: string): Buffer {
  return Buffer.from(`content of ${href}\n`.repeat(50));
}

export const multihash = (buf: Buffer) => `1220${createHash('sha256').update(buf).digest('hex').toUpperCase()}`;

function asset(collection: string, item: string, name: string, extra: Partial<StacAsset> = {}): [string, StacAsset] {
  const href = `${FILES}/${collection}/${item}/${name}`;
  return [name, { href, 'file:checksum': multihash(body(href)), ...extra }];
}

function kmBbox(e: number, n: number): StacItem['bbox'] {
  const a = lv95ToWgs84({ e: e * 1000, n: n * 1000 });
  const b = lv95ToWgs84({ e: e * 1000 + 1000, n: n * 1000 + 1000 });
  return [a.lon, a.lat, b.lon, b.lat];
}

const SWITZERLAND: StacItem['bbox'] = [5.9, 45.8, 10.5, 47.8];

function rasterItems(collection: string, prefix: string, years: number[], tiles: [number, number][], gsds: number[]): StacItem[] {
  const out: StacItem[] = [];
  for (const year of years)
    for (const [e, n] of tiles) {
      const id = `${prefix}_${year}_${e}-${n}`;
      out.push({
        id,
        bbox: kmBbox(e, n),
        properties: { datetime: `${year}-01-01T00:00:00Z` },
        assets: Object.fromEntries(gsds.map((g) => asset(collection, id, `${id}_${g}_2056.tif`, { gsd: g }))),
      });
    }
  return out;
}

function nationalItem(collection: string, prefix: string, version: string, suffixes: string[]): StacItem {
  const id = `${prefix}_${version}`;
  return {
    id,
    bbox: SWITZERLAND,
    properties: { datetime: `${version.length === 4 ? `${version}-01` : version}-01T00:00:00Z` },
    assets: Object.fromEntries(suffixes.map((s) => asset(collection, id, `${id}_2056_5728${s}`))),
  };
}

/** Inside the canton: 2500..2502 × 1100..1101 (6 tiles). Outside: 2510-1100 and the edge neighbour 2503-1100. */
const TILES: [number, number][] = [
  [2500, 1100], [2501, 1100], [2502, 1100],
  [2500, 1101], [2501, 1101], [2502, 1101],
  [2503, 1100], [2510, 1100],
];

export const COLLECTIONS: Record<string, StacItem[]> = {
  'ch.swisstopo.swissalti3d': [
    ...rasterItems('ch.swisstopo.swissalti3d', 'swissalti3d', [2019], TILES, [0.5, 2]),
    ...rasterItems('ch.swisstopo.swissalti3d', 'swissalti3d', [2022], TILES.slice(0, 3), [0.5, 2]),
  ],
  'ch.swisstopo.swissimage-dop10': rasterItems('ch.swisstopo.swissimage-dop10', 'swissimage-dop10', [2021], TILES, [0.1, 2]),
  // No 3.0 collection, so the buildings dataset falls back to 2.0.
  'ch.swisstopo.swissbuildings3d_2': [
    { ...nationalItem('ch.swisstopo.swissbuildings3d_2', 'swissbuildings3d_2', '2024-05', ['.gdb.zip']) },
    {
      id: 'swissbuildings3d_2_2023-05_9999-11',
      bbox: kmBbox(2500, 1100),
      properties: { datetime: '2023-05-01T00:00:00Z' },
      assets: Object.fromEntries([asset('ch.swisstopo.swissbuildings3d_2', 'swissbuildings3d_2_2023-05_9999-11', 'swissbuildings3d_2_2023-05_9999-11_2056_5728.dxf.zip')]),
    },
  ],
  'ch.swisstopo.swisstlm3d': [
    nationalItem('ch.swisstopo.swisstlm3d', 'swisstlm3d', '2025-03', ['.gpkg.zip', '.shp.zip']),
    nationalItem('ch.swisstopo.swisstlm3d', 'swisstlm3d', '2026-02', ['.gpkg.zip', '.shp.zip']),
  ],
  // national CSV, republished daily under the same name; Liechtenstein as its own item
  'ch.swisstopo.amtliches-gebaeudeadressverzeichnis': ['ch', 'li'].map((c) => {
    const id = `amtliches-gebaeudeadressverzeichnis_${c}`;
    return {
      id,
      bbox: SWITZERLAND,
      properties: { datetime: '2026-12-12T00:00:00Z' },
      assets: Object.fromEntries(['.csv.zip', '.gdb.zip'].map((s) => asset('ch.swisstopo.amtliches-gebaeudeadressverzeichnis', id, `${id}_2056${s}`))),
    };
  }),
  'ch.swisstopo.swissboundaries3d': [nationalItem('ch.swisstopo.swissboundaries3d', 'swissboundaries3d', '2026-01', ['.gpkg.zip'])],
};

/** A small but real zip archive with one deflated entry (a fictional 2 × 2 grid). */
export function testZip(name = 'grid.asc', text = 'ncols 2\nnrows 2\nxllcorner 600000\nyllcorner 200000\ncellsize 25\nNODATA_value -9999\n1 2\n3 4\n'): Buffer {
  const data = Buffer.from(text);
  const packed = deflateRawSync(data);
  const nameBuf = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(crc32(data), 14);
  local.writeUInt32LE(packed.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(nameBuf.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(crc32(data), 16);
  central.writeUInt32LE(packed.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(nameBuf.length, 28);
  central.writeUInt32LE(0, 42);
  const dirOffset = local.length + nameBuf.length + packed.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + nameBuf.length, 12);
  end.writeUInt32LE(dirOffset, 16);
  return Buffer.concat([local, nameBuf, packed, central, nameBuf, end]);
}

export interface MockApi {
  fetch: FetchFn;
  requests: { url: string; method: string; range?: string }[];
  /** Hrefs whose next GET fails with the given status, once per entry. */
  failOnce: Map<string, number>;
  /** Hrefs whose GET returns corrupted bytes (always). */
  corrupt: Set<string>;
}

function bboxOverlaps(a: number[], b: number[]): boolean {
  return a[0]! < b[2]! && b[0]! < a[2]! && a[1]! < b[3]! && b[1]! < a[3]!;
}

export function mockApi(pageSize = 4, collections = COLLECTIONS): MockApi {
  const api: MockApi = { requests: [], failOnce: new Map(), corrupt: new Set(), fetch: undefined as unknown as FetchFn };
  api.fetch = async (url, init) => {
    const method = init?.method ?? 'GET';
    const range = (init?.headers as Record<string, string> | undefined)?.Range;
    api.requests.push({ url, method, range });
    const u = new URL(url);

    if (url.startsWith(CANTON_API)) {
      const code = u.searchParams.get('searchText');
      const results = code === 'XX' ? [{ properties: { ak: 'XX', name: 'Testland' }, geometry: { type: 'Polygon', coordinates: [CANTON_RING] } }] : [];
      return Response.json({ results });
    }

    if (url.startsWith(ROOT)) {
      const m = /\/collections\/([^/]+)(\/items)?$/.exec(u.pathname);
      const items = m && collections[decodeURIComponent(m[1]!)];
      if (!items) return new Response('not found', { status: 404 });
      if (!m[2]) return Response.json({ id: m[1] });
      const bbox = u.searchParams.get('bbox')!.split(',').map(Number);
      const hits = items.filter((it) => bboxOverlaps(it.bbox, bbox));
      const offset = Number(u.searchParams.get('offset') ?? 0);
      const links = offset + pageSize < hits.length ? [{ rel: 'next', href: `${ROOT}${u.pathname.slice(3)}?bbox=${u.searchParams.get('bbox')}&offset=${offset + pageSize}` }] : [];
      return Response.json({ features: hits.slice(offset, offset + pageSize), links });
    }

    if (url.startsWith(FILES) || url === NATIONAL_HEIGHTS.direct!.url) {
      const direct = url === NATIONAL_HEIGHTS.direct!.url;
      const buf = direct ? testZip() : body(url);
      if (direct && method === 'HEAD') return new Response(null, { headers: { 'content-length': String(buf.length), 'last-modified': 'Fri, 05 Feb 2021 15:44:41 GMT' } });
      if (method === 'HEAD') return new Response(null, { headers: { 'content-length': String(buf.length) } });
      const status = api.failOnce.get(url);
      if (status) {
        api.failOnce.delete(url);
        return new Response('err', { status });
      }
      const data = api.corrupt.has(url) ? Buffer.from(buf).fill(120) : buf;
      const start = range ? Number(/bytes=(\d+)-/.exec(range)![1]) : 0;
      return new Response(new Uint8Array(data.subarray(start)), { status: range ? 206 : 200 });
    }
    return new Response('unknown host', { status: 404 });
  };
  return api;
}

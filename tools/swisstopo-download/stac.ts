import { fetchJson, type FetchFn, type RetryOptions } from '../lib/http.ts';
import type { BboxWgs84 } from '../lib/geometry.ts';

export const STAC_ROOT = 'https://data.geo.admin.ch/api/stac/v1';

export interface StacAsset {
  href: string;
  type?: string;
  gsd?: number;
  'file:checksum'?: string;
  'file:size'?: number;
  'geoadmin:variant'?: string;
  /** geodienste.ch: the MD5 of the file and when it was made. */
  md5?: string;
  updated?: string;
}

export interface StacItem {
  id: string;
  bbox: BboxWgs84;
  properties: {
    datetime: string | null;
    start_datetime?: string;
    end_datetime?: string;
  };
  assets: Record<string, StacAsset>;
}

interface StacLink {
  rel: string;
  href: string;
}

interface ItemCollection {
  features: StacItem[];
  links: StacLink[];
}

/** All items of a collection that intersect `bbox`, following `next` links. */
export async function listItems(
  fetchFn: FetchFn,
  collection: string,
  bbox: BboxWgs84,
  opts: { root?: string; retry?: RetryOptions } = {},
): Promise<StacItem[]> {
  const root = opts.root ?? STAC_ROOT;
  let url: string | undefined =
    `${root}/collections/${encodeURIComponent(collection)}/items?bbox=${bbox.map((v) => v.toFixed(6)).join(',')}&limit=100`;
  const items: StacItem[] = [];
  while (url) {
    const page: ItemCollection = await fetchJson<ItemCollection>(fetchFn, url, opts.retry);
    items.push(...page.features);
    url = page.links.find((l) => l.rel === 'next')?.href;
  }
  return items;
}

/** Item date: `datetime`, or the end of its interval. */
export function itemDate(item: StacItem): string {
  return item.properties.datetime ?? item.properties.end_datetime ?? item.properties.start_datetime ?? '';
}

/**
 * Extracts a SHA-256 hex digest from a STAC `file:checksum` multihash
 * (code 0x12, length 0x20). Returns undefined for other hash functions.
 */
export function sha256FromMultihash(multihash: string | undefined): string | undefined {
  if (!multihash) return undefined;
  const mh = multihash.toLowerCase();
  return /^1220[0-9a-f]{64}$/.test(mh) ? mh.slice(4) : undefined;
}

import { polygonIntersectsRect, rectToWgs84Bbox } from '../lib/geometry.ts';
import { checkResponse, FatalError, mapPool, withRetry, type FetchFn, type RetryOptions } from '../lib/http.ts';
import { itemRect, type Area } from './area.ts';
import type { AssetRule, DatasetSpec } from './profiles.ts';
import { itemDate, listItems, sha256FromMultihash, STAC_ROOT, type StacAsset, type StacItem } from './stac.ts';

/** One file to download. `relPath` is relative to the swisstopo data folder. */
export interface PlannedFile {
  dataset: string;
  collection: string;
  item: string;
  itemDate: string;
  asset: string;
  href: string;
  size: number;
  sha256?: string;
  relPath: string;
}

export interface DatasetPlan {
  dataset: string;
  collection?: string;
  files: PlannedFile[];
  notes: string[];
}

export interface PlanDeps {
  fetch: FetchFn;
  stacRoot?: string;
  retry?: RetryOptions;
  concurrency: number;
}

/**
 * Tile identity of an item: its id without the version token (a year, or
 * year-month). `swissalti3d_2019_2600-1200` → `swissalti3d_2600-1200`,
 * `swisstlm3d_2026-02` → `swisstlm3d`.
 */
export function tileKey(itemId: string): string {
  return itemId.replace(/_\d{4}(?:-\d{2})?(?=_|$)/, '');
}

/** Keeps only the newest item per tile. */
export function newestPerTile(items: readonly StacItem[]): StacItem[] {
  const best = new Map<string, StacItem>();
  for (const it of items) {
    const key = tileKey(it.id);
    const cur = best.get(key);
    if (!cur || itemDate(it) > itemDate(cur)) best.set(key, it);
  }
  return [...best.values()].sort((a, b) => a.id.localeCompare(b.id));
}

export function pickAsset(item: StacItem, rule: AssetRule): [string, StacAsset] | undefined {
  return Object.entries(item.assets).find(
    ([key, a]) =>
      key.endsWith(rule.suffix) &&
      (rule.gsd === undefined || a.gsd === rule.gsd) &&
      (rule.variant === undefined || a['geoadmin:variant'] === rule.variant),
  );
}

function fileName(href: string): string {
  return decodeURIComponent(new URL(href).pathname.split('/').pop()!);
}

interface HeadInfo {
  size: number;
  sha256?: string;
}

async function head(fetchFn: FetchFn, url: string, retry?: RetryOptions): Promise<HeadInfo> {
  return withRetry(async () => {
    const res = checkResponse(await fetchFn(url, { method: 'HEAD' }), url);
    const len = Number(res.headers.get('content-length'));
    if (!Number.isFinite(len) || len <= 0) throw new FatalError(`no content-length for ${url}`);
    const sha = res.headers.get('x-amz-meta-sha256')?.toLowerCase();
    return { size: len, sha256: sha && /^[0-9a-f]{64}$/.test(sha) ? sha : undefined };
  }, retry);
}

async function collectionMissing(fetchFn: FetchFn, root: string, collection: string): Promise<boolean> {
  const res = await fetchFn(`${root}/collections/${encodeURIComponent(collection)}`);
  return res.status === 404;
}

/** Resolves one dataset to the newest matching asset of every tile in the area, with sizes. */
export async function planDataset(spec: DatasetSpec, area: Area, deps: PlanDeps): Promise<DatasetPlan> {
  const notes: string[] = [];
  const root = deps.stacRoot ?? STAC_ROOT;
  const bbox = rectToWgs84Bbox(area.rect);
  for (const source of spec.sources) {
    if (await collectionMissing(deps.fetch, root, source.collection)) {
      notes.push(`collection ${source.collection} not found`);
      continue;
    }
    const all = await listItems(deps.fetch, source.collection, bbox, { root, retry: deps.retry });
    const matching = all.filter((it) => pickAsset(it, source.asset) && polygonIntersectsRect(area.polygon, itemRect(it)));
    const newest = newestPerTile(matching);
    if (newest.length === 0) {
      notes.push(`no matching items in ${source.collection}`);
      continue;
    }
    const files = await mapPool(newest, deps.concurrency, async (item) => {
      const [key, asset] = pickAsset(item, source.asset)!;
      const info: HeadInfo = asset['file:size'] ? { size: asset['file:size'] } : await head(deps.fetch, asset.href, deps.retry);
      const file: PlannedFile = {
        dataset: spec.name,
        collection: source.collection,
        item: item.id,
        itemDate: itemDate(item),
        asset: key,
        href: asset.href,
        size: info.size,
        sha256: sha256FromMultihash(asset['file:checksum']) ?? info.sha256,
        relPath: spec.dated ? `${source.collection}/${itemDate(item).slice(0, 10)}/${fileName(asset.href)}` : `${source.collection}/${fileName(asset.href)}`,
      };
      return file;
    });
    return { dataset: spec.name, collection: source.collection, files, notes };
  }
  return { dataset: spec.name, files: [], notes };
}

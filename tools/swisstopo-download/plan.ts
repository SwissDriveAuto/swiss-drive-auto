import { pad, polygonIntersectsRect, rectToWgs84Bbox } from '../lib/geometry.ts';
import { checkResponse, FatalError, mapPool, withRetry, type FetchFn, type RetryOptions } from '../lib/http.ts';
import { sheetNumber, sheetsAround } from '../lib/map-sheets.ts';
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
  /**
   * MD5, where that is the published checksum (geodienste.ch). That platform allows one download of a file per day, so
   * a file with one is never fetched again from its start: a wrong or restarted transfer ends the download.
   */
  md5?: string;
  /** No published checksum: verify the zip archive's own CRC-32s instead. */
  verify?: 'zip';
  /** As in the manifest (ManifestEntry). */
  partOfSheet?: boolean;
}

export interface DatasetPlan {
  dataset: string;
  /** The collections of the files, with a + between them. */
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
  /** Last-Modified as an ISO date. */
  modified?: string;
}

async function head(fetchFn: FetchFn, url: string, retry?: RetryOptions): Promise<HeadInfo> {
  return withRetry(async () => {
    const res = checkResponse(await fetchFn(url, { method: 'HEAD' }), url);
    const len = Number(res.headers.get('content-length'));
    if (!Number.isFinite(len) || len <= 0) throw new FatalError(`no content-length for ${url}`);
    const sha = res.headers.get('x-amz-meta-sha256')?.toLowerCase();
    const lm = Date.parse(res.headers.get('last-modified') ?? '');
    return { size: len, sha256: sha && /^[0-9a-f]{64}$/.test(sha) ? sha : undefined, ...(Number.isFinite(lm) ? { modified: new Date(lm).toISOString() } : {}) };
  }, retry);
}

async function collectionMissing(fetchFn: FetchFn, root: string, collection: string): Promise<boolean> {
  const res = await fetchFn(`${root}/collections/${encodeURIComponent(collection)}`);
  return res.status === 404;
}

/** The sheets around the area that are looked at too, m: one beside it can say that a sheet of the area is at the edge of a source. */
const AROUND = 5000;

/** Resolves one dataset to the newest matching asset of every tile in the area, with sizes. */
export async function planDataset(spec: DatasetSpec, area: Area, deps: PlanDeps): Promise<DatasetPlan> {
  const notes: string[] = [];
  if (spec.direct) {
    const d = spec.direct;
    const info = await head(deps.fetch, d.url, deps.retry);
    const name = fileName(d.url);
    const file: PlannedFile = { dataset: spec.name, collection: d.collection, item: d.item, itemDate: info.modified ?? '', asset: name, href: d.url, size: info.size, relPath: `${d.collection}/${name}`, verify: d.verify };
    return { dataset: spec.name, collection: d.collection, files: [file], notes };
  }
  const root = deps.stacRoot ?? STAC_ROOT;
  const sheets = spec.sources.length > 1;
  const bbox = rectToWgs84Bbox(sheets ? pad(area.rect, AROUND) : area.rect);
  const files: PlannedFile[] = [];
  const used: string[] = [];
  /** The sheets that the sources so far have, and those of them beside a sheet that they do not have: there a file can hold only a part of the sheet. */
  const whole = new Set<string>();
  const edge = new Set<string>();
  const sheetOf = (it: StacItem): string => sheetNumber(it.id) ?? it.id;
  const listed = new Map<string, StacItem[]>();
  for (const { collection } of spec.sources) {
    if (await collectionMissing(deps.fetch, root, collection)) notes.push(`collection ${collection} not found`);
    else listed.set(collection, await listItems(deps.fetch, collection, bbox, { root, retry: deps.retry }));
  }
  // every sheet that any source knows: one can leave out a sheet that another has
  const known = new Set(sheets ? [...listed.values()].flat().map(sheetOf) : []);
  for (const source of spec.sources) {
    const all = listed.get(source.collection);
    if (!all) continue;
    const offered = all.filter((it) => pickAsset(it, source.asset));
    const matching = offered.filter((it) => polygonIntersectsRect(area.polygon, itemRect(it)) && (!whole.has(sheetOf(it)) || edge.has(sheetOf(it))));
    const newest = newestPerTile(matching);
    if (sheets) {
      const has = new Set(offered.map(sheetOf));
      for (const s of has) {
        whole.add(s);
        if (sheetsAround(s).some((o) => known.has(o) && !has.has(o))) edge.add(s);
      }
    }
    if (newest.length === 0) {
      notes.push(`no matching items in ${source.collection}`);
      continue;
    }
    const found = await mapPool(newest, deps.concurrency, async (item) => {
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
        ...(sheets && source !== spec.sources.at(-1) ? { partOfSheet: edge.has(sheetOf(item)) } : {}),
      };
      return file;
    });
    if (files.length) notes.push(`${found.length} sheets of ${source.collection} where ${used.join(', ')} has none or may have only a part`);
    files.push(...found);
    used.push(source.collection);
  }
  return { dataset: spec.name, ...(used.length ? { collection: used.join(' + ') } : {}), files, notes };
}

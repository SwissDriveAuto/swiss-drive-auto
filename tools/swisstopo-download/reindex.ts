/**
 * Rebuilds manifest entries from the files on disk, without the network:
 * every finished download whose path the manifest does not list gets an
 * entry made from its swisstopo file name (dataset, item, year, size, the
 * STAC asset URL). Entries already in the manifest are kept as they are.
 * For a manifest that lost entries (a network file system once
 * made a write start from an empty manifest); the downloads themselves are
 * never touched.
 */
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import type { ManifestEntry } from './manifest.ts';
import { ADDRESSES_COLLECTION, BUILDINGS_2_COLLECTION, NATIONAL_HEIGHTS } from './profiles.ts';

interface Rule {
  collection: string;
  /** File name → dataset, item and year (or full date), or undefined when it is not one of the collection's downloads. */
  parse: (name: string) => { dataset: string; item: string; date: string } | undefined;
}

const raster = (prefix: string, datasets: Record<string, string>) => (name: string) => {
  // e.g. swissalti3d_2022_2673-1144_2_2056_5728.tif, swissimage-dop10_2021_2678-1150_0.1_2056.tif
  const m = new RegExp(`^(${prefix}_(\\d{4})_\\d{4}-\\d{4})_([0-9.]+)_2056(?:_5728)?\\.tif$`).exec(name);
  const dataset = m ? datasets[m[3]!] : undefined;
  return m && dataset ? { dataset, item: m[1]!, date: m[2]! } : undefined;
};

const RULES: Rule[] = [
  { collection: 'ch.swisstopo.swissalti3d', parse: raster('swissalti3d', { '2': 'terrain-2m', '0.5': 'terrain-0.5m' }) },
  { collection: 'ch.swisstopo.swissimage-dop10', parse: raster('swissimage-dop10', { '2': 'imagery-2m', '0.1': 'imagery-0.1m' }) },
  {
    collection: 'ch.swisstopo.swissbuildings3d_3_0',
    parse: (name) => {
      const m = /^(swissbuildings3d_3_0_(\d{4})_\d{4}-\d{2})_2056_5728\.citygml\.zip$/.exec(name);
      return m ? { dataset: 'buildings', item: m[1]!, date: m[2]! } : undefined;
    },
  },
  {
    collection: BUILDINGS_2_COLLECTION,
    parse: (name) => {
      const m = /^(swissbuildings3d_2_(\d{4}-\d{2})_\d{4}-\d{2})_2056_5728\.dxf\.zip$/.exec(name);
      return m ? { dataset: 'buildings', item: m[1]!, date: m[2]! } : undefined;
    },
  },
  {
    collection: 'ch.swisstopo.swisstlm3d',
    parse: (name) => {
      const m = /^(swisstlm3d_(\d{4}-\d{2}))_2056_5728\.gpkg\.zip$/.exec(name);
      return m ? { dataset: 'roads', item: m[1]!, date: m[2]! } : undefined;
    },
  },
  {
    collection: 'ch.swisstopo.swissboundaries3d',
    parse: (name) => {
      const m = /^(swissboundaries3d_(\d{4}-\d{2}))_2056_5728\.gpkg\.zip$/.exec(name);
      return m ? { dataset: 'boundaries', item: m[1]!, date: m[2]! } : undefined;
    },
  },
];

/** A year, year-month or date as a STAC item date. */
function itemDate(d: string): string {
  const [y, m = '01', day = '01'] = d.split('-');
  return `${y}-${m}-${day}T00:00:00Z`;
}

/** Entries for the downloads on disk under `swisstopoDir` that `known` (paths) does not list. */
export async function reindexEntries(swisstopoDir: string, known: ReadonlySet<string>): Promise<{ entries: ManifestEntry[]; skipped: string[] }> {
  const entries: ManifestEntry[] = [];
  const skipped: string[] = [];
  for (const rule of RULES) {
    const dir = path.join(swisstopoDir, rule.collection);
    const names = await readdir(dir).catch(() => [] as string[]);
    for (const name of names.sort()) {
      const rel = `${rule.collection}/${name}`;
      if (known.has(rel)) continue;
      const p = rule.parse(name);
      if (!p) {
        if (!name.endsWith('.gpkg') && !name.endsWith('.part')) skipped.push(rel);
        continue;
      }
      const st = await stat(path.join(dir, name));
      if (!st.isFile()) continue;
      entries.push({ dataset: p.dataset, collection: rule.collection, item: p.item, itemDate: itemDate(p.date), asset: name, size: st.size, path: rel, href: `https://data.geo.admin.ch/${rule.collection}/${p.item}/${name}` });
    }
  }
  // the address directory: one folder per release date
  const addrDir = path.join(swisstopoDir, ADDRESSES_COLLECTION);
  for (const date of (await readdir(addrDir).catch(() => [] as string[])).sort()) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    for (const name of await readdir(path.join(addrDir, date)).catch(() => [] as string[])) {
      const rel = `${ADDRESSES_COLLECTION}/${date}/${name}`;
      if (known.has(rel) || !name.endsWith('_ch_2056.csv.zip')) continue;
      const item = name.replace(/_2056\.csv\.zip$/, '');
      const st = await stat(path.join(addrDir, date, name));
      entries.push({ dataset: 'addresses', collection: ADDRESSES_COLLECTION, item, itemDate: itemDate(date), asset: name, size: st.size, path: rel, href: `https://data.geo.admin.ch/${ADDRESSES_COLLECTION}/${item}/${name}` });
    }
  }
  // the national heights, a direct download: its date is not in its name, the file's date stands in
  const dhm = NATIONAL_HEIGHTS.direct!;
  const dhmName = path.basename(dhm.url);
  const dhmRel = `${dhm.collection}/${dhmName}`;
  const dhmStat = known.has(dhmRel) ? undefined : await stat(path.join(swisstopoDir, dhm.collection, dhmName)).catch(() => undefined);
  if (dhmStat?.isFile()) entries.push({ dataset: NATIONAL_HEIGHTS.name, collection: dhm.collection, item: dhm.item, itemDate: itemDate(dhmStat.mtime.toISOString().slice(0, 10)), asset: dhmName, size: dhmStat.size, path: dhmRel, href: dhm.url });
  return { entries, skipped };
}

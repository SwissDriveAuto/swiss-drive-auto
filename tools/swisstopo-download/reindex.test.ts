import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { readManifest, updateManifest, writeManifest } from './manifest.ts';
import { reindexEntries } from './reindex.ts';

async function tmp(): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), 'vt-reindex-'));
}

test('reindex makes entries from swisstopo file names and skips known paths and other files', async () => {
  const dir = await tmp();
  try {
    const put = async (collection: string, name: string, bytes = 10) => {
      await mkdir(path.join(dir, collection), { recursive: true });
      await writeFile(path.join(dir, collection, name), Buffer.alloc(bytes));
    };
    await put('ch.swisstopo.swissalti3d', 'swissalti3d_2022_2600-1200_2_2056_5728.tif', 7);
    await put('ch.swisstopo.swissalti3d', 'swissalti3d_2019_2600-1201_0.5_2056_5728.tif');
    await put('ch.swisstopo.swissimage-dop10', 'swissimage-dop10_2021_2600-1200_0.1_2056.tif');
    await put('ch.swisstopo.swissimage-dop10', 'swissimage-dop10_2021_2600-1201_2_2056.tif.part');
    await put('ch.swisstopo.swissbuildings3d_3_0', 'swissbuildings3d_3_0_2024_1111-22_2056_5728.citygml.zip');
    await put('ch.swisstopo.swissbuildings3d_2', 'swissbuildings3d_2_2024-05_1111-23_2056_5728.dxf.zip');
    await put('ch.swisstopo.swisstlm3d', 'swisstlm3d_2026-02_2056_5728.gpkg.zip');
    await put('ch.swisstopo.swisstlm3d', 'SWISSTLM3D_2026_LV95_LN02.gpkg');
    await put('ch.swisstopo.swissalti3d', 'notes.txt');
    const { entries, skipped } = await reindexEntries(dir, new Set(['ch.swisstopo.swissalti3d/swissalti3d_2019_2600-1201_0.5_2056_5728.tif']));
    assert.deepEqual(entries.map((e) => [e.dataset, e.item, e.itemDate]), [
      ['terrain-2m', 'swissalti3d_2022_2600-1200', '2022-01-01T00:00:00Z'],
      ['imagery-0.1m', 'swissimage-dop10_2021_2600-1200', '2021-01-01T00:00:00Z'],
      ['buildings', 'swissbuildings3d_3_0_2024_1111-22', '2024-01-01T00:00:00Z'],
      ['buildings', 'swissbuildings3d_2_2024-05_1111-23', '2024-05-01T00:00:00Z'],
      ['roads', 'swisstlm3d_2026-02', '2026-02-01T00:00:00Z'],
    ]);
    assert.equal(entries[0]!.size, 7);
    assert.equal(entries[0]!.href, 'https://data.geo.admin.ch/ch.swisstopo.swissalti3d/swissalti3d_2022_2600-1200/swissalti3d_2022_2600-1200_2_2056_5728.tif');
    assert.deepEqual(skipped, ['ch.swisstopo.swissalti3d/notes.txt']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('an unreadable manifest is an error, never an empty one; a missing one falls back to the backup', async () => {
  const dir = await tmp();
  try {
    assert.equal(await readManifest(dir), undefined, 'none yet');
    await writeFile(path.join(dir, 'manifest.json'), '{"entries": [');
    await assert.rejects(readManifest(dir, 1, 1), /cannot read/);
    await rm(path.join(dir, 'manifest.json'));
    const one = { dataset: 'roads', collection: 'c', item: 'i', itemDate: '2026-02-01T00:00:00Z', asset: 'a', size: 1, path: 'c/a', href: 'h' };
    await writeManifest(dir, { source: 's', updated: 'u', entries: [one] });
    await updateManifest(dir, [], 's');
    await rm(path.join(dir, 'manifest.json'));
    const back = await updateManifest(dir, [], 's');
    assert.equal(back.entries.length, 1, 'rebuilt from manifest.json.bak');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

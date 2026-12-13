import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { readSite, resolveDataDir, siteRect } from './site.ts';

async function tmpFile(content: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'vt-site-'));
  const file = path.join(dir, 'site.json');
  await writeFile(file, content);
  return file;
}

test('reads a filled-in (fictional) site and builds the square', async () => {
  const file = await tmpFile(JSON.stringify({ aoi: { center_lv95_e: 2600000, center_lv95_n: 1200000, size_m: 2000 } }));
  const res = await readSite(file);
  assert.ok(res.ok);
  assert.deepEqual(siteRect(res.site), { minE: 2599000, minN: 1199000, maxE: 2601000, maxN: 1201000 });
});

test('reports a site that is not filled in or missing', async () => {
  const res = await readSite(await tmpFile(JSON.stringify({ aoi: { center_lv95_e: null, center_lv95_n: null, size_m: 3000 } })));
  assert.equal(res.ok, false);
  assert.match(!res.ok ? res.reason : '', /not filled in/);
  const missing = await readSite('/nonexistent/site.json');
  assert.equal(missing.ok, false);
});

test('resolveDataDir prefers the flag, then VT_DATA_DIR', () => {
  assert.equal(resolveDataDir('/a', { VT_DATA_DIR: '/b' }), '/a');
  assert.equal(resolveDataDir(undefined, { VT_DATA_DIR: '/b' }), '/b');
  assert.throws(() => resolveDataDir(undefined, {}), /--data-dir/);
});

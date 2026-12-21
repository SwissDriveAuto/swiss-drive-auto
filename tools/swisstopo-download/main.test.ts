import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { run } from './main.ts';
import type { Manifest } from './manifest.ts';
import { CANTON_API, mockApi, ROOT } from './mock-api.ts';

async function setup() {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'vt-data-'));
  const api = mockApi();
  const lines: string[] = [];
  const go = (...argv: string[]) =>
    run({ argv: [...argv, '--data-dir', dataDir], fetch: api.fetch, log: (l) => lines.push(l), retry: { retries: 1, sleep: async () => {} }, stacRoot: ROOT, cantonApiUrl: CANTON_API });
  return { dataDir, api, lines, go };
}

test('canton profile: dry run prints counts and sizes and downloads nothing', async () => {
  const { dataDir, api, lines, go } = await setup();
  assert.equal(await go('--profile', 'canton', '--canton', 'XX'), 0);
  const out = lines.join('\n');
  assert.match(out, /terrain-2m\s+ch\.swisstopo\.swissalti3d\s+6\s/);
  assert.match(out, /buildings\s+ch\.swisstopo\.swissbuildings3d_2\s+1\s/);
  assert.match(out, /roads\s+ch\.swisstopo\.swisstlm3d\s+1\s+2026-02/);
  assert.match(out, /Dry run/);
  assert.ok(api.requests.every((r) => r.method === 'HEAD' || !r.url.startsWith('https://files.test')), 'no file GETs');
  await assert.rejects(stat(path.join(dataDir, 'swisstopo', 'manifest.json')));
});

test('canton profile with --yes downloads, writes a manifest, and is resumable', async () => {
  const { dataDir, api, lines, go } = await setup();
  assert.equal(await go('--profile', 'canton', '--canton', 'XX', '--yes'), 0);
  const manifest = JSON.parse(await readFile(path.join(dataDir, 'swisstopo', 'manifest.json'), 'utf8')) as Manifest;
  assert.equal(manifest.entries.length, 6 + 6 + 1 + 1 + 1 + 1 + 1);
  // the national heights: no published checksum, so the zip was checked and its SHA-256 recorded
  const dhm = manifest.entries.find((x) => x.dataset === 'heights-national')!;
  assert.equal(dhm.path, 'ch.swisstopo.digitales-hoehenmodell_25/DHM25_MM_ASCII_GRID.zip');
  assert.equal(dhm.itemDate, '2021-02-05T15:44:41.000Z');
  assert.match(dhm.sha256 ?? '', /^[0-9a-f]{64}$/);
  // the address directory is republished under the same name: kept in a folder of its date
  assert.deepEqual(
    manifest.entries.filter((x) => x.dataset === 'addresses').map((x) => x.path),
    ['ch.swisstopo.amtliches-gebaeudeadressverzeichnis/2026-12-12/amtliches-gebaeudeadressverzeichnis_ch_2056.csv.zip'],
  );
  const e = manifest.entries.find((x) => x.dataset === 'roads')!;
  assert.equal(e.itemDate, '2026-02-01T00:00:00Z');
  assert.equal((await stat(path.join(dataDir, 'swisstopo', e.path))).size, e.size);

  const gets = () => api.requests.filter((r) => r.method === 'GET' && r.url.startsWith('https://files.test')).length;
  const before = gets();
  lines.length = 0;
  assert.equal(await go('--profile', 'canton', '--canton', 'XX', '--yes'), 0);
  assert.equal(gets(), before, 'second run downloads nothing');
  const again = JSON.parse(await readFile(path.join(dataDir, 'swisstopo', 'manifest.json'), 'utf8')) as Manifest;
  assert.equal(again.entries.find((x) => x.dataset === 'heights-national')!.sha256, dhm.sha256, 'the recorded checksum is kept');
  assert.match(lines.join('\n'), /terrain-2m.*6 \(/);
});

test('--datasets limits the run to the named datasets', async () => {
  const { lines, go } = await setup();
  assert.equal(await go('--profile', 'canton', '--canton', 'XX', '--datasets', 'addresses'), 0);
  const out = lines.join('\n');
  assert.match(out, /addresses\s+ch\.swisstopo\.amtliches-gebaeudeadressverzeichnis\s+1\s/);
  assert.doesNotMatch(out, /terrain-2m/);
  assert.equal(await go('--profile', 'canton', '--datasets', 'nope'), 2);
});

test('site profile is skipped when site.json is not filled in', async () => {
  const { dataDir, lines, go } = await setup();
  await mkdir(path.join(dataDir, 'personal'));
  await writeFile(path.join(dataDir, 'personal', 'site.json'), JSON.stringify({ aoi: { center_lv95_e: null, center_lv95_n: null, size_m: null } }));
  assert.equal(await go('--profile', 'site'), 0);
  assert.match(lines.join('\n'), /Skipping profile "site": site file is not filled in yet/);
});

test('site profile plans full-resolution tiles for the (fictional) site square', async () => {
  const { dataDir, lines, go } = await setup();
  await mkdir(path.join(dataDir, 'personal'));
  await writeFile(path.join(dataDir, 'personal', 'site.json'), JSON.stringify({ aoi: { center_lv95_e: 2501000, center_lv95_n: 1100500, size_m: 1000 } }));
  assert.equal(await go('--profile', 'site'), 0);
  const out = lines.join('\n');
  assert.match(out, /terrain-0\.5m\s+ch\.swisstopo\.swissalti3d\s+2\s/);
  assert.match(out, /imagery-0\.1m\s+ch\.swisstopo\.swissimage-dop10\s+2\s/);
});

test('rejects bad arguments', async () => {
  const { go } = await setup();
  assert.equal(await go('--profile', 'nope'), 2);
  assert.equal(await go('--profile', 'canton', '--concurrency', '8'), 2);
});

test('--imagery and --heights choose the qualities; --area replaces the canton or the site', async () => {
  const { dataDir, lines, go } = await setup();
  assert.equal(await go('--profile', 'canton', '--canton', 'XX', '--imagery', 'none', '--heights', '0.5m', '--datasets', 'terrain-0.5m'), 0);
  assert.match(lines.join('\n'), /terrain-0\.5m\s+ch\.swisstopo\.swissalti3d\s/);
  lines.length = 0;
  assert.equal(await go('--profile', 'canton', '--canton', 'XX', '--imagery', 'none'), 0);
  assert.doesNotMatch(lines.join('\n'), /imagery-/);
  lines.length = 0;
  const area = path.join(dataDir, 'area.json');
  await writeFile(area, JSON.stringify({ aoi: { center_lv95_e: 2501000, center_lv95_n: 1100500, size_m: 1000 } }));
  assert.equal(await go('--profile', 'canton', '--area', area, '--imagery', 'high', '--datasets', 'imagery-0.1m'), 0);
  const out = lines.join('\n');
  assert.match(out, /for area \(1000 m square from area\.json\)/);
  assert.match(out, /imagery-0\.1m\s+ch\.swisstopo\.swissimage-dop10\s+2\s/);
  assert.equal(await go('--profile', 'canton', '--imagery', 'best'), 2);
  assert.equal(await go('--profile', 'canton', '--heights', '1m'), 2);
});

test('a data folder with other open data (osm-import) takes no swisstopo files', async () => {
  const { dataDir, api, lines, go } = await setup();
  await mkdir(path.join(dataDir, 'swisstopo'));
  const file = path.join(dataDir, 'swisstopo', 'manifest.json');
  const text = JSON.stringify({ source: 'osm-import', updated: '', open: { attribution: 'x', datasets: {} }, entries: [] });
  await writeFile(file, text);
  assert.equal(await go('--profile', 'canton', '--canton', 'XX', '--yes'), 2);
  assert.equal(await go('--reindex'), 2);
  assert.match(lines.join('\n'), /other open data/);
  assert.equal(api.requests.length, 0);
  assert.equal(await readFile(file, 'utf8'), text);
});

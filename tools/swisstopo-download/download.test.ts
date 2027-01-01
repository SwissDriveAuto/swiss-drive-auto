import assert from 'node:assert/strict';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { downloadFile } from './download.ts';
import { body, FILES, mockApi, multihash, testZip } from './mock-api.ts';
import { NATIONAL_HEIGHTS } from './profiles.ts';
import { inflateRange, verifyZip } from './zip-check.ts';
import { readManifest, updateManifest } from './manifest.ts';
import type { PlannedFile } from './plan.ts';
import { sha256FromMultihash } from './stac.ts';
import { testFolder } from '../lib/test-folder.ts';

const fast = { retries: 2, sleep: async () => {} };

function planned(name = 'tile_a.tif'): PlannedFile {
  const href = `${FILES}/coll/item/${name}`;
  const b = body(href);
  return { dataset: 'd', collection: 'coll', item: 'item', itemDate: '2024-01-01T00:00:00Z', asset: name, href, size: b.length, sha256: sha256FromMultihash(multihash(b)), relPath: `coll/${name}` };
}

const tmp = () => testFolder('vt-dl-');

test('downloads, verifies and skips a complete file on the next run', async () => {
  const dir = await tmp();
  const api = mockApi();
  const f = planned();
  assert.equal(await downloadFile(dir, f, { fetch: api.fetch, retry: fast }), 'downloaded');
  assert.deepEqual(await readFile(path.join(dir, f.relPath)), body(f.href));
  assert.equal(await downloadFile(dir, f, { fetch: api.fetch, retry: fast }), 'skipped');
  assert.equal(api.requests.length, 1);
});

test('resumes a partial file with a Range request', async () => {
  const dir = await tmp();
  const api = mockApi();
  const f = planned();
  await mkdir(path.join(dir, 'coll'), { recursive: true });
  await writeFile(path.join(dir, `${f.relPath}.part`), body(f.href).subarray(0, 100));
  assert.equal(await downloadFile(dir, f, { fetch: api.fetch, retry: fast }), 'downloaded');
  assert.equal(api.requests[0]!.range, 'bytes=100-');
  assert.deepEqual(await readFile(path.join(dir, f.relPath)), body(f.href));
});

test('retries after a server error', async () => {
  const dir = await tmp();
  const api = mockApi();
  const f = planned();
  api.failOnce.set(f.href, 503);
  assert.equal(await downloadFile(dir, f, { fetch: api.fetch, retry: fast }), 'downloaded');
  assert.equal(api.requests.length, 2);
});

test('a checksum mismatch is retried, then fails without leaving a file', async () => {
  const dir = await tmp();
  const api = mockApi();
  const f = planned();
  api.corrupt.add(f.href);
  await assert.rejects(downloadFile(dir, f, { fetch: api.fetch, retry: fast }), /checksum mismatch/);
  assert.equal(api.requests.length, 3);
  await assert.rejects(stat(path.join(dir, f.relPath)));
  await assert.rejects(stat(path.join(dir, `${f.relPath}.part`)));
});

test('a 404 is not retried', async () => {
  const dir = await tmp();
  const api = mockApi();
  const f = { ...planned(), href: 'https://nowhere.test/missing.tif' };
  await assert.rejects(downloadFile(dir, f, { fetch: api.fetch, retry: fast }), /HTTP 404/);
  assert.equal(api.requests.length, 1);
});

test('a file without a published checksum is verified by its zip CRC-32s', async () => {
  const dir = await tmp();
  const api = mockApi();
  const zip = testZip();
  const f: PlannedFile = { dataset: 'heights-national', collection: 'c', item: 'i', itemDate: '', asset: 'a.zip', href: NATIONAL_HEIGHTS.direct!.url, size: zip.length, relPath: 'c/a.zip', verify: 'zip' };
  assert.equal(await downloadFile(dir, f, { fetch: api.fetch, retry: fast }), 'downloaded');
  assert.match(f.sha256 ?? '', /^[0-9a-f]{64}$/);
  // a corrupted transfer of the same size fails the check
  const g = { ...f, relPath: 'c/b.zip', sha256: undefined };
  api.corrupt.add(f.href);
  await assert.rejects(downloadFile(dir, g, { fetch: api.fetch, retry: fast }), /zip check failed/);
  await assert.rejects(stat(path.join(dir, g.relPath)));
});

test('a sheet with only a part of its buildings stays one until its own file is another', async () => {
  const dir = await tmp();
  const note = async (f: PlannedFile) => {
    await updateManifest(dir, [f], 's');
    return (await readManifest(dir))!.entries[0]!.partOfSheet;
  };
  const f = planned('sheet.citygml.zip');
  assert.equal(await note({ ...f, partOfSheet: true }), true);
  // the sheet beside it was published since
  assert.equal(await note({ ...f, partOfSheet: false }), true);
  assert.equal(await note({ ...f, sha256: undefined, partOfSheet: false }), true, 'without a published checksum');
  assert.equal(await note({ ...f, sha256: 'a'.repeat(64), partOfSheet: false }), false, 'another file');
  assert.equal(await note({ ...f, sha256: 'a'.repeat(64), partOfSheet: true }), true);
  assert.equal(await note({ ...f, sha256: 'a'.repeat(64), size: f.size + 1, partOfSheet: false }), false, 'another size');
});

test('verifyZip finds a flipped byte', async () => {
  const dir = await tmp();
  const good = testZip('x.asc', 'hello hello hello hello\n');
  await writeFile(path.join(dir, 'good.zip'), good);
  assert.deepEqual(await verifyZip(path.join(dir, 'good.zip')), ['x.asc']);
  const bad = Buffer.from(good);
  bad[40]! ^= 0xff;
  await writeFile(path.join(dir, 'bad.zip'), bad);
  await assert.rejects(verifyZip(path.join(dir, 'bad.zip')));
});

test('a read error of an archive ends the inflated stream with that error, not the process', async () => {
  await assert.rejects(async () => {
    for await (const _ of inflateRange(path.join(await tmp(), 'gone.zip'), 0));
  }, /ENOENT/);
});

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createLocalStore, serveLocalObject } from './local.ts';

function setup() {
  const dir = mkdtempSync(path.join(tmpdir(), 'local-store-'));
  const store = createLocalStore({ dir: path.join(dir, 'bucket'), secret: 'test-secret', urlPrefix: '/objects/' });
  return { dir, store };
}
const get = (store: ReturnType<typeof createLocalStore>, rel: string) => serveLocalObject(new Request(`http://localhost${rel}`), store);

test('put → presign → serve', async () => {
  const { store } = setup();
  await store.put('files/ab/abcd.glb', new Uint8Array([1, 2, 3]), { contentType: 'model/gltf-binary', cacheControl: 'private, max-age=31536000, immutable' });
  assert.deepEqual(await store.head('files/ab/abcd.glb'), { size: 3, contentType: 'model/gltf-binary' });
  assert.equal(await store.head('nope.json'), undefined);
  assert.deepEqual([...(await store.getBytes('files/ab/abcd.glb'))!], [1, 2, 3]);
  assert.equal(await store.getBytes('nope.json'), undefined);
  const res = await get(store, await store.presignGet('files/ab/abcd.glb', 300));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'model/gltf-binary');
  assert.equal(res.headers.get('cache-control'), 'private, max-age=31536000, immutable');
  assert.deepEqual([...new Uint8Array(await res.arrayBuffer())], [1, 2, 3]);
});

test('extensionless content-addressed key keeps its type; no cache control → no-cache', async () => {
  const { store } = setup();
  const key = `files/ab/${'ab'.repeat(32)}`;
  await store.put(key, new Uint8Array([9]), { contentType: 'model/gltf-binary' });
  assert.deepEqual(await store.head(key), { size: 1, contentType: 'model/gltf-binary' });
  const res = await get(store, await store.presignGet(key, 60));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'model/gltf-binary');
  assert.equal(res.headers.get('cache-control'), 'private, no-cache');
});

test('tampered signature, other key, expired → 403', async () => {
  const { store } = setup();
  await store.put('a.json', new Uint8Array([123, 125]), { contentType: 'application/json' });
  await store.put('b.json', new Uint8Array([123, 125]), { contentType: 'application/json' });
  const url = await store.presignGet('a.json', 60);
  assert.equal((await get(store, url.replace(/sig=./, (m) => (m.endsWith('0') ? 'sig=1' : 'sig=0')))).status, 403);
  assert.equal((await get(store, url.replace('a.json', 'b.json'))).status, 403);
  assert.equal((await get(store, '/objects/a.json')).status, 403);
  assert.equal((await get(store, url.replace('exp=', 'exp=9'))).status, 403);
  assert.equal((await get(store, url)).status, 200);
  const t = Date.now();
  store.now = () => t + 61_000;
  assert.equal((await get(store, url)).status, 403);
});

test('invalid keys are rejected', async () => {
  const { store } = setup();
  await assert.rejects(store.put('../x.json', new Uint8Array(), { contentType: 'application/json' }));
  await assert.rejects(store.presignGet('a/../b.json', 60));
  await assert.rejects(store.put('a/./b.json', new Uint8Array(), { contentType: 'application/json' }));
  assert.equal((await get(store, '/objects/%2e%2e/x.json?exp=1&sig=00')).status, 404);
});

test('a symlink out of the folder is not served', async () => {
  const { dir, store } = setup();
  mkdirSync(path.join(dir, 'outside'));
  writeFileSync(path.join(dir, 'outside', 'secret.json'), '{}');
  mkdirSync(store.dir, { recursive: true });
  symlinkSync(path.join(dir, 'outside'), path.join(store.dir, 'link'));
  symlinkSync(path.join(dir, 'outside', 'secret.json'), path.join(store.dir, 'file.json'));
  for (const key of ['link/secret.json', 'file.json']) {
    const res = await get(store, await store.presignGet(key, 60));
    assert.ok(res.status === 404 || res.status === 403, `${key}: ${res.status}`);
  }
});

test('missing object with a valid signature → 404', async () => {
  const { store } = setup();
  assert.equal((await get(store, await store.presignGet('x.json', 60))).status, 404);
});

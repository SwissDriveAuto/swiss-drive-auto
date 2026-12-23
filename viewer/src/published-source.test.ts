import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { CATALOG_KEY, fileKey, indexKey, type BlockIndex, type Catalog } from '../../tools/blocks/publish-format.ts';
import { TILE_FLAG_GROUND, WORLD_FORMAT, type WorldManifest } from '../../tools/map/world/types.ts';
import { areaFiles } from './area-files.ts';
import { memoryContentCache, memoryRecords } from './content-cache.ts';
import { failureOf } from './load-failure.ts';
import { baseUrlResolver, PublishedSource, type PublishedSourceOptions, type Resolver } from './published-source.ts';

/** A fictional block (made-up numbers): a root terrain tile and its four children, one tile per layer. */
const BLOCK = '2592-1200';
const BASE = 'https://store.test/maps/';
const MANIFEST = {
  format: WORLD_FORMAT,
  version: 2,
  generator: 'test',
  created: '2026-01-02T03:04:05.000Z',
  origin: { e0: 2600000, n0: 1208000 },
  crs: { horizontal: 'EPSG:2056', vertical: 'LN02', frame: 'x = E - E0, y = H, z = -(N - N0); metres' },
  area: { minX: -8000, maxX: 8000, minZ: -8000, maxZ: 8000 },
  grid: { originE: 2592000, originN: 1216000, rootSize: 16000, cols: 1, rows: 1, levels: 2 },
  levels: [
    { level: 0, size: 16000, metresPerPixel: 64, texture: 256 },
    { level: 1, size: 8000, metresPerPixel: 32, texture: 256 },
  ],
  posts: 4,
  terrain: {
    files: 'terrain/{level}/{x}_{y}.bin',
    tiles: [
      [0, 0, 0, 400, 900, 1 | TILE_FLAG_GROUND],
      [1, 0, 0, 400, 800, TILE_FLAG_GROUND],
      [1, 1, 0, 400, 800, 0],
      [1, 0, 1, 400, 800, 0],
      [1, 1, 1, 400, 800, 0],
    ],
  },
  ground: { files: 'ground/{level}/{x}_{y}.bin', size: 4, tiles: 2 },
  buildings: { level: 1, files: 'buildings/{x}_{y}.glb', tiles: [[0, 0, 400, 500, 3, 30], [1, 1, 400, 500, 3, 30]] },
  roadLines: { level: 1, files: 'roads/lines/{x}_{y}.json', tiles: [[0, 0, 400, 500, 1, 10]] },
  sources: [{ dataset: 'swissALTI3D', collection: 'ch.swisstopo.swissalti3d', dates: ['2020'], tiles: 1 }],
  attribution: '© swisstopo',
} as unknown as WorldManifest;

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const bytesOf = (s: string) => new TextEncoder().encode(s);
const text = (b: ArrayBuffer | undefined) => (b ? new TextDecoder().decode(b) : undefined);

const FILES = ['terrain/0/0_0.bin', 'terrain/1/0_0.bin', 'terrain/1/1_0.bin', 'terrain/1/0_1.bin', 'terrain/1/1_1.bin', 'ground/0/0_0.bin', 'ground/1/0_0.bin', 'buildings/0_0.glb', 'buildings/1_1.glb', 'roads/lines/0_0.json', 'shared/a.bin', 'shared/b.bin'];

/** The objects of a published store, and the catalog. */
function publish() {
  const objects = new Map<string, Uint8Array>();
  const manifestBytes = bytesOf(JSON.stringify(MANIFEST));
  const entry = (b: Uint8Array, type: string) => ({ sha256: sha(b), size: b.byteLength, type });
  const files: BlockIndex['files'] = {};
  for (const f of FILES) {
    // two paths with the same bytes share one object
    const b = bytesOf(f.startsWith('shared/') ? 'same bytes' : `bytes of ${f}`);
    files[f] = entry(b, 'application/octet-stream');
    objects.set(fileKey(files[f]!.sha256, f), b);
  }
  const manifest = entry(manifestBytes, 'application/json');
  objects.set(fileKey(manifest.sha256, 'manifest.json'), manifestBytes);
  const revision = '20260102-aaaaaaaaaaaa';
  const index: BlockIndex = {
    format: 'yourmap-block-index',
    version: 1,
    block: BLOCK,
    revision,
    grid: { crs: 'EPSG:2056', blockSize: 16000, cellSize: 1000, e: 2592000, n: 1200000 },
    origin: { e0: 2600000, n0: 1208000 },
    coverage: ['2600,1208'],
    worldFormatVersion: 2,
    credits: { attribution: '© swisstopo', datasets: [], terms: ['https://example.test/terms'] },
    manifest,
    files,
  } as BlockIndex;
  const indexBytes = bytesOf(JSON.stringify(index));
  objects.set(indexKey(BLOCK, revision), indexBytes);
  const catalog: Catalog = { format: 'yourmap-catalog', version: 1, updated: '2026-01-02T00:00:00Z', blocks: { [BLOCK]: { active: revision, revisions: [revision], indexSha256: sha(indexBytes) } } } as Catalog;
  objects.set(CATALOG_KEY, bytesOf(JSON.stringify(catalog)));
  return { objects, index, catalog };
}

/** A fake store over HTTP: counts requests, runs at most `inFlight` at once, can refuse or corrupt answers. */
function server(objects: Map<string, Uint8Array>) {
  const s = {
    requests: [] as string[],
    inFlight: 0,
    maxInFlight: 0,
    /** Answers with this status for the next n requests. */
    refuse: { n: 0, status: 403 },
    /** Corrupts the next n file answers. */
    corrupt: 0,
    offline: false,
    /** Requests aborted by their signal. */
    aborted: 0,
    delayMs: 5,
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      s.requests.push(url);
      if (s.offline) throw new TypeError('fetch failed');
      s.inFlight++;
      s.maxInFlight = Math.max(s.maxInFlight, s.inFlight);
      try {
        await new Promise<void>((resolve, reject) => {
          const t = setTimeout(resolve, s.delayMs);
          init?.signal?.addEventListener('abort', () => {
            clearTimeout(t);
            s.aborted++;
            reject(new DOMException('aborted', 'AbortError'));
          });
        });
      } finally {
        s.inFlight--;
      }
      if (s.refuse.n > 0) {
        s.refuse.n--;
        return new Response('expired', { status: s.refuse.status });
      }
      const key = url.startsWith(BASE) ? url.slice(BASE.length).replace(/\?.*$/, '') : url;
      const body = objects.get(key);
      if (!body) return new Response('not found', { status: 404 });
      if (s.corrupt > 0 && key.startsWith('files/')) {
        s.corrupt--;
        return new Response(bytesOf('tampered'));
      }
      return new Response(body.slice(0));
    }) as typeof fetch,
  };
  return s;
}

function setup(extra: Partial<PublishedSourceOptions> = {}) {
  const pub = publish();
  const srv = server(pub.objects);
  const calls: { keys: string[]; renew: boolean }[] = [];
  const seen = new Map<string, { block: string | undefined; revision: string | undefined }>();
  const base = baseUrlResolver(BASE);
  const resolve: Resolver = (objects, signal, opts) => {
    calls.push({ keys: objects.map((o) => o.key), renew: !!opts?.renew });
    for (const o of objects) seen.set(o.key, { block: o.block, revision: o.revision });
    return base(objects, signal, opts);
  };
  const cache = memoryContentCache();
  const records = memoryRecords();
  const options: PublishedSourceOptions = { catalog: `${BASE}${CATALOG_KEY}`, block: BLOCK, resolve, cache, records, fetch: srv.fetch, log: () => {}, ...extra };
  return { ...pub, srv, calls, seen, cache, records, options, open: (o: Partial<PublishedSourceOptions> = {}) => PublishedSource.open({ ...options, ...o }) };
}

test('open: the active revision, its index checked against the catalog; credits from the index', async () => {
  const s = setup();
  const src = await s.open();
  assert.equal(src.revision, s.index.revision);
  assert.equal(src.credits.attribution, '© swisstopo');
  assert.deepEqual(s.calls[0]!.keys, [indexKey(BLOCK, s.index.revision)]);

  const bad = setup();
  bad.catalog.blocks[BLOCK]!.indexSha256 = '0'.repeat(64);
  await assert.rejects(bad.open({ catalog: bad.catalog }), /SHA-256/);
  await assert.rejects(s.open({ block: '2608-1200' }), /not in the catalog/);
  await assert.rejects(s.open({ revision: '20200101-bbbbbbbbbbbb' }), /no revision/);
  await assert.rejects(s.open({ block: '__proto__' }), /not a block id|not in the catalog/);
  await assert.rejects(s.open({ block: '../x' }), /not a block id/);
  const odd = setup();
  odd.catalog.blocks[BLOCK]!.revisions.push('../../catalog');
  await assert.rejects(odd.open({ catalog: odd.catalog, revision: '../../catalog' }), /not a revision id/);
});

test('the resolver is told the block revision of every object, the index included', async () => {
  const s = setup();
  const src = await s.open();
  await src.fetch('terrain/0/0_0.bin');
  await src.fetch('manifest.json', undefined, { fresh: true });
  assert.ok(s.seen.size >= 3);
  for (const [key, who] of s.seen) assert.deepEqual(who, { block: BLOCK, revision: s.index.revision }, key);
});

test('fetch: index paths only; the manifest; bytes checked; a second read comes from the cache', async () => {
  const s = setup();
  const src = await s.open();
  assert.equal(await src.fetch('not/in/index.bin'), undefined);
  assert.equal(await src.fetch('__proto__'), undefined);
  assert.deepEqual(JSON.parse(text(await src.fetch('manifest.json', undefined, { fresh: true }))!).origin, MANIFEST.origin);
  assert.equal(text(await src.fetch('terrain/0/0_0.bin')), 'bytes of terrain/0/0_0.bin');
  const before = s.srv.requests.length;
  assert.equal(text(await src.fetch('terrain/0/0_0.bin')), 'bytes of terrain/0/0_0.bin');
  assert.equal(s.srv.requests.length, before, 'no request for a cached file');
  assert.ok(src.stats.cacheHits >= 1);
  // a new source on the same cache downloads nothing for the files it has (a revisit)
  const n = s.srv.requests.length;
  const again = await s.open();
  await again.fetch('terrain/0/0_0.bin');
  await again.fetch('manifest.json');
  assert.equal(s.srv.requests.length, n + 1, 'only the catalog is read again');
});

test('reads of one file share a download; paths with the same content share one object', async () => {
  const s = setup();
  const src = await s.open();
  const n = s.srv.requests.length;
  const [a, b, c] = await Promise.all([src.fetch('shared/a.bin'), src.fetch('shared/a.bin'), src.fetch('shared/b.bin')]);
  assert.equal(s.srv.requests.length, n + 1);
  assert.deepEqual([text(a), text(b), text(c)], ['same bytes', 'same bytes', 'same bytes']);
  assert.notEqual(a, b, 'each reader gets its own buffer');
});

test('misses are resolved in batches; downloads run a few at once', async () => {
  const s = setup({ concurrency: 3, batchWindowMs: 5 });
  const src = await s.open();
  s.calls.length = 0;
  const files = FILES.filter((f) => !f.startsWith('shared/'));
  const got = await Promise.all(files.map((f) => src.fetch(f)));
  assert.deepEqual(got.map(text), files.map((f) => `bytes of ${f}`));
  assert.equal(s.calls.length, 1, 'one resolver call');
  assert.equal(s.calls[0]!.keys.length, files.length);
  assert.ok(s.srv.maxInFlight <= 3, `at most 3 at once, saw ${s.srv.maxInFlight}`);

  const small = setup({ batchSize: 4 });
  const src2 = await small.open();
  small.calls.length = 0;
  await Promise.all(files.map((f) => src2.fetch(f)));
  assert.ok(small.calls.every((c) => c.keys.length <= 4) && small.calls.length >= 3);
});

test('a refused URL is renewed once; refused twice fails', async () => {
  const s = setup();
  const src = await s.open();
  s.calls.length = 0;
  s.srv.refuse = { n: 1, status: 403 };
  assert.equal(text(await src.fetch('terrain/1/0_0.bin')), 'bytes of terrain/1/0_0.bin');
  assert.deepEqual(s.calls.map((c) => c.renew), [false, true]);
  assert.equal(src.stats.renewals, 1);
  s.srv.refuse = { n: 2, status: 401 };
  await assert.rejects(src.fetch('terrain/1/1_0.bin'), /HTTP 401/);
  // 404 is not a refusal: it fails at once
  s.objects.delete(fileKey(s.index.files['terrain/1/0_1.bin']!.sha256, 'terrain/1/0_1.bin'));
  await assert.rejects(src.fetch('terrain/1/0_1.bin'), /HTTP 404/);
});

test('a file that does not match its hash is fetched again; twice: an error, and nothing cached', async () => {
  const s = setup();
  const src = await s.open();
  s.srv.corrupt = 1;
  assert.equal(text(await src.fetch('terrain/1/0_0.bin')), 'bytes of terrain/1/0_0.bin');
  assert.equal(src.stats.integrityFailures, 1);
  s.srv.corrupt = 2;
  await assert.rejects(src.fetch('terrain/1/1_0.bin'), /SHA-256/);
  assert.equal(await s.cache.has(s.index.files['terrain/1/1_0.bin']!.sha256), false);
  // the failure is not remembered: the next read tries again
  assert.equal(text(await src.fetch('terrain/1/1_0.bin')), 'bytes of terrain/1/1_0.bin');
});

test('a read stops when every reader has aborted, not before', async () => {
  const s = setup();
  s.srv.delayMs = 40;
  const src = await s.open();
  const one = new AbortController();
  const two = new AbortController();
  const a = src.fetch('terrain/1/0_0.bin', one.signal);
  const b = src.fetch('terrain/1/0_0.bin', two.signal);
  setTimeout(() => one.abort(), 15);
  await assert.rejects(a, { name: 'AbortError' });
  assert.equal(text(await b), 'bytes of terrain/1/0_0.bin');
  assert.equal(s.srv.aborted, 0);

  const solo = new AbortController();
  const c = src.fetch('terrain/1/1_1.bin', solo.signal);
  setTimeout(() => solo.abort(), 15);
  await assert.rejects(c, { name: 'AbortError' });
  assert.equal(s.srv.aborted, 1, 'the request was cancelled');
  assert.equal(src.stats.failures, 0, 'an abort is not a failure');
  // a later read starts afresh
  assert.equal(text(await src.fetch('terrain/1/1_1.bin')), 'bytes of terrain/1/1_1.bin');
  const pre = new AbortController();
  pre.abort();
  await assert.rejects(src.fetch('terrain/1/1_1.bin', pre.signal), { name: 'AbortError' });
});

test('offline start: the recorded index from the cache; nothing recorded: the catalog error', async () => {
  const s = setup();
  const src = await s.open();
  await src.fetch('terrain/0/0_0.bin');
  s.srv.offline = true;
  const offline = await s.open();
  assert.equal(offline.revision, s.index.revision);
  assert.equal(text(await offline.fetch('terrain/0/0_0.bin')), 'bytes of terrain/0/0_0.bin');
  await assert.rejects(offline.fetch('terrain/1/1_1.bin'), /fetch failed/);
  await assert.rejects(s.open({ records: memoryRecords() }), /fetch failed/);
});

test('a pinned revision: checked by the given hash, or by its block and revision', async () => {
  const s = setup();
  const rev = s.index.revision;
  const src = await s.open({ catalog: s.catalog, revision: rev, indexSha256: s.catalog.blocks[BLOCK]!.indexSha256 });
  assert.equal(src.revision, rev);
  await assert.rejects(s.open({ catalog: s.catalog, revision: rev, indexSha256: 'f'.repeat(64), cache: memoryContentCache() }), /SHA-256/);
});

test('preload: the files around the areas into the cache, in the background; a second time all cached', async () => {
  const s = setup();
  const src = await s.open();
  // near the south-west quarter's centre (tile 1/0_1 in the grid's rows from the north): its files, not the others'
  const area = { e: 2596000, n: 1204000, radius: 100 };
  const expected = areaFiles(MANIFEST, [area]);
  assert.ok(expected.includes('terrain/0/0_0.bin') && expected.includes('ground/0/0_0.bin'));
  assert.ok(!expected.includes('terrain/1/1_0.bin'), 'a quarter far from the area is left out');
  const progress: number[] = [];
  const r = await src.preload([area], (done) => progress.push(done));
  assert.equal(r.files, expected.length);
  assert.equal(r.downloaded + r.cached, r.files);
  assert.deepEqual(r.failed, []);
  assert.equal(progress.at(-1), r.files);
  for (const p of expected) assert.ok(await s.cache.has(src.entry(p)!.sha256), p);
  const n = s.srv.requests.length;
  const again = await src.preload([area]);
  assert.equal(again.cached, again.files);
  assert.equal(s.srv.requests.length, n);
});

test('preload leaves two download slots to the game', async () => {
  const s = setup({ concurrency: 4 });
  s.srv.delayMs = 20;
  const src = await s.open();
  const pre = src.preload([{ e: 2600000, n: 1208000, radius: 9000 }]);
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(s.srv.inFlight <= 2, `background in flight ${s.srv.inFlight}`);
  const t0 = performance.now();
  await src.fetch('shared/a.bin');
  assert.ok(performance.now() - t0 < 60, 'a game read does not wait for the preload');
  await pre;
});

test('base URL resolver: relative keys under the base', async () => {
  const r = baseUrlResolver('https://cdn.test/a/b');
  const m = await r([{ key: 'files/ab/abc.bin', sha256: '', size: 0 }]);
  assert.equal(m.get('files/ab/abc.bin'), 'https://cdn.test/a/b/files/ab/abc.bin');
});

test('the catalog: a refusal or a missing one is an error, not offline; a server error plays the cache', async () => {
  const s = setup();
  await (await s.open()).fetch('terrain/0/0_0.bin');
  for (const status of [403, 404]) {
    s.srv.refuse = { n: 1, status };
    await assert.rejects(s.open(), new RegExp(`HTTP ${status}`));
  }
  s.srv.refuse = { n: 1, status: 503 };
  assert.equal((await s.open()).revision, s.index.revision);
});

test('offline: a pinned index hash is kept; a pinned revision with its hash opens from the cache alone', async () => {
  const s = setup();
  await s.open();
  const rev = s.index.revision;
  const good = s.catalog.blocks[BLOCK]!.indexSha256!;
  s.srv.offline = true;
  await assert.rejects(s.open({ revision: rev, indexSha256: 'e'.repeat(64) }), /fetch failed/);
  const pinned = await s.open({ revision: rev, indexSha256: good, records: memoryRecords() });
  assert.equal(pinned.revision, rev);
});

test('an active revision without an index hash in the catalog is refused', async () => {
  const s = setup();
  const catalog = structuredClone(s.catalog);
  delete catalog.blocks[BLOCK]!.indexSha256;
  await assert.rejects(s.open({ catalog }), /no index SHA-256/);
});

test('a damaged cached copy is downloaded again and replaced', async () => {
  const s = setup();
  const src = await s.open();
  const entry = src.entry('terrain/0/0_0.bin')!;
  // same length, other bytes
  const bad = bytesOf('bytes of terrain/0/0_0.bin'.replace('b', 'x'));
  await s.cache.put(entry.sha256, bad.buffer as ArrayBuffer, entry.type);
  const n = s.srv.requests.length;
  assert.equal(text(await src.fetch('terrain/0/0_0.bin')), 'bytes of terrain/0/0_0.bin');
  assert.equal(s.srv.requests.length, n + 1);
  assert.equal(text(await s.cache.get(entry.sha256)), 'bytes of terrain/0/0_0.bin');
});

test('a game read of a file a preload is waiting for starts it at once', async () => {
  // concurrency 3: the preload runs one download at a time
  const s = setup({ concurrency: 3 });
  s.srv.delayMs = 100;
  const src = await s.open();
  const area = { e: 2600000, n: 1208000, radius: 9000 };
  const pre = src.preload([area]);
  const isFile = (u: string) => u.includes('/files/') && !u.includes(src.index.manifest.sha256);
  while (!s.srv.requests.some(isFile)) await new Promise((r) => setTimeout(r, 5));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(s.srv.inFlight, 1);
  const waiting = areaFiles(MANIFEST, [area]).find((p) => !s.srv.requests.some((u) => u.includes(src.entry(p)!.sha256)))!;
  const read = src.fetch(waiting);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(s.srv.inFlight, 2, 'the promoted download runs beside the preload one');
  await read;
  await pre;
});

test('preload lists a file that could not be kept in the cache as failed', async () => {
  const cache = memoryContentCache();
  const s = setup({ cache: { ...cache, get: cache.get, has: cache.has, put: () => Promise.reject(new Error('quota')) } });
  const src = await s.open();
  const r = await src.preload([{ e: 2596000, n: 1204000, radius: 100 }]);
  assert.equal(r.downloaded, 0);
  assert.equal(r.failed.length, r.files);
});

test('a failure keeps its reason; a busy server is asked again after its pause, not by every waiting read', async () => {
  const s = setup();
  const src = await s.open();
  const files = FILES.filter((f) => !f.startsWith('shared/'));
  s.srv.refuse = { n: 1, status: 429 };
  const n = s.srv.requests.length;
  const got = await Promise.all(files.map((f) => src.fetch(f)));
  assert.deepEqual(got.map(text), files.map((f) => `bytes of ${f}`));
  assert.equal(src.stats.busy, 1);
  assert.equal(s.srv.requests.length, n + files.length + 1);

  const why = (file: string) => src.fetch(file).then(() => 'loaded', (err: unknown) => failureOf(err).reason);
  await s.cache.delete!(s.index.files['shared/a.bin']!.sha256);
  s.srv.refuse = { n: 2, status: 403 };
  assert.equal(await why('shared/a.bin'), 'refused');
  s.srv.corrupt = 2;
  assert.equal(await why('shared/a.bin'), 'broken');
  s.srv.offline = true;
  assert.equal(await why('shared/a.bin'), 'network');
  s.srv.offline = false;
  s.objects.delete(fileKey(s.index.files['shared/a.bin']!.sha256, 'shared/a.bin'));
  assert.equal(await why('shared/a.bin'), 'missing');
});

test('a file the resolver has no URL for counts as missing', async () => {
  const s = setup();
  const src = await s.open({ resolve: async (objects) => new Map(objects.filter((o) => o.key.startsWith('indexes/')).map((o) => [o.key, BASE + o.key])) });
  assert.equal(await src.fetch('shared/a.bin').catch((err: unknown) => failureOf(err).reason), 'missing');
});

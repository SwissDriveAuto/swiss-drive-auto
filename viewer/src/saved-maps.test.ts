// Saved maps (saved-maps.ts) over a fictional published store: download, completeness, reference counting on update
// and removal, eviction and repair, quota, pause and resume, offline play of a saved revision.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { CATALOG_KEY, fileKey, indexKey, type BlockIndex, type Catalog } from '../../tools/blocks/publish-format.ts';
import { TILE_FLAG_GROUND, WORLD_FORMAT, type WorldManifest } from '../../tools/map/world/types.ts';
import { memoryContentCache, memoryRecords, type IndexRecords } from './content-cache.ts';
import { baseUrlResolver } from './published-source.ts';
import { PublishedWorld } from './published-world.ts';
import { memorySaved, SavedMaps, SavedMapsError, unreferenced, type SavedRecords, type StorageLike } from './saved-maps.ts';
import { inlineRunner } from './stitch-jobs.ts';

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
  grid: { originE: 2592000, originN: 1216000, rootSize: 16000, cols: 1, rows: 1, levels: 1 },
  levels: [{ level: 0, size: 16000, metresPerPixel: 64, texture: 256 }],
  posts: 4,
  terrain: { files: 'terrain/{level}/{x}_{y}.bin', tiles: [[0, 0, 0, 400, 900, 1 | TILE_FLAG_GROUND]] },
  buildings: { level: 0, files: 'buildings/{x}_{y}.glb', tiles: [[0, 0, 400, 500, 3, 30]] },
  sources: [{ dataset: 'swissALTI3D', collection: 'ch.swisstopo.swissalti3d', dates: ['2020'], tiles: 1 }],
  attribution: '© swisstopo',
} as unknown as WorldManifest;

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const utf8 = (s: string) => new TextEncoder().encode(s);

/** A published store that can take new revisions of the block. */
function store() {
  const objects = new Map<string, Uint8Array>();
  const catalog: Catalog = { format: 'yourmap-catalog', version: 1, updated: '2026-01-02T00:00:00Z', blocks: {} } as Catalog;
  /** Publishes a revision whose files have these contents (path → text) and makes it active. */
  const publish = (revision: string, contents: Record<string, string>) => {
    const entry = (b: Uint8Array, type: string, path: string) => {
      const e = { sha256: sha(b), size: b.byteLength, type };
      objects.set(fileKey(e.sha256, path), b);
      return e;
    };
    const files: BlockIndex['files'] = {};
    for (const [p, text] of Object.entries(contents)) files[p] = entry(utf8(text), 'application/octet-stream', p);
    const index = {
      format: 'yourmap-block-index',
      version: 1,
      block: BLOCK,
      revision,
      grid: { crs: 'EPSG:2056', blockSize: 16000, cellSize: 1000, e: 2592000, n: 1200000 },
      origin: { e0: 2600000, n0: 1208000 },
      coverage: ['2600,1208', '2601,1208'],
      worldFormatVersion: 2,
      credits: { attribution: '© swisstopo', datasets: [], terms: [] },
      manifest: entry(utf8(JSON.stringify(MANIFEST)), 'application/json', 'manifest.json'),
      files,
    } as BlockIndex;
    const indexBytes = utf8(JSON.stringify(index));
    objects.set(indexKey(BLOCK, revision), indexBytes);
    const b = (catalog.blocks[BLOCK] ??= { revisions: [] });
    b.revisions.push(revision);
    b.active = revision;
    b.indexSha256 = sha(indexBytes);
    objects.set(CATALOG_KEY, utf8(JSON.stringify(catalog)));
    return index;
  };
  const s = {
    objects,
    catalog,
    publish,
    requests: [] as string[],
    offline: false,
    /** Paths whose objects are refused (404). */
    missing: new Set<string>(),
    delayMs: 0,
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (s.offline) throw new TypeError('fetch failed');
      s.requests.push(url);
      if (s.delayMs)
        await new Promise<void>((resolve, reject) => {
          const t = setTimeout(resolve, s.delayMs);
          init?.signal?.addEventListener('abort', () => (clearTimeout(t), reject(new DOMException('aborted', 'AbortError'))));
        });
      const key = url.slice(BASE.length);
      const body = objects.get(key);
      if (!body || s.missing.has(key)) return new Response('not found', { status: 404 });
      return new Response(body.slice(0));
    }) as typeof fetch,
  };
  return s;
}

const FILES_1 = { 'terrain/0/0_0.bin': 'terrain one', 'buildings/0_0.glb': 'buildings one', 'shared/a.bin': 'same in both' };
const FILES_2 = { 'terrain/0/0_0.bin': 'terrain two', 'buildings/0_0.glb': 'buildings one', 'shared/a.bin': 'same in both' };

interface Env {
  st: ReturnType<typeof store>;
  cache: ReturnType<typeof memoryContentCache>;
  records: IndexRecords;
  saved: SavedRecords;
}

function env(): Env {
  const st = store();
  st.publish('r1', FILES_1);
  return { st, cache: memoryContentCache(), records: memoryRecords(), saved: memorySaved() };
}

/** A visit: the world opened from the store, and its saved maps. */
async function visit(e: Env, storage: StorageLike | null = null) {
  const world = await PublishedWorld.open({ catalog: `${BASE}${CATALOG_KEY}`, resolve: baseUrlResolver(BASE), fetch: e.st.fetch, cache: e.cache, records: e.records, runner: inlineRunner(), start: BLOCK, neighbours: false, log: () => {} });
  return { world, maps: new SavedMaps(world, { records: e.saved, storage, log: () => {} }) };
}

const shaOf = (e: Env, rev: string, path: string) => {
  const key = [...e.st.objects.keys()].find((k) => k.startsWith('files/') && e.st.objects.get(k) && new TextDecoder().decode(e.st.objects.get(k)) === (rev === 'r1' ? FILES_1 : FILES_2)[path as keyof typeof FILES_1]);
  return key!.split('/')[2]!.replace(/\..*$/, '');
};

test('unreferenced: only objects no kept revision references', () => {
  const st = store();
  const i1 = st.publish('r1', FILES_1);
  const i2 = st.publish('r2', FILES_2);
  const rev = (index: BlockIndex, s: string) => ({ store: 's', block: BLOCK, revision: index.revision, indexSha256: s, index, state: 'complete' as const, savedAt: '' });
  const gone = unreferenced([rev(i1, 'a'.repeat(64))], [rev(i2, 'b'.repeat(64))]);
  // r1's own terrain and its index; the buildings, shared file and manifest stay (r2 has them)
  assert.deepEqual(gone.sort(), [i1.files['terrain/0/0_0.bin']!.sha256, 'a'.repeat(64)].sort());
  assert.deepEqual(unreferenced([rev(i1, 'a'.repeat(64))], [rev(i1, 'a'.repeat(64))]), []);
});

test('download: every file and the index saved and checked, then complete; a second save downloads nothing', async () => {
  const e = env();
  const { maps } = await visit(e);
  const r = await maps.download(BLOCK);
  assert.equal(r.complete, true);
  assert.equal(r.files, 4); // manifest + 3 files
  assert.equal(r.failed.length, 0);
  const [b] = await maps.blocks({ check: true });
  assert.equal(b!.block, BLOCK);
  assert.equal(b!.cells, 2);
  assert.equal(b!.saved.length, 1);
  assert.equal(b!.saved[0]!.state, 'complete');
  assert.equal(b!.saved[0]!.savedFiles, b!.saved[0]!.files);
  assert.equal(b!.saved[0]!.savedBytes, b!.saved[0]!.bytes);
  assert.equal(b!.bytes, b!.saved[0]!.bytes);
  assert.equal(b!.updateAvailable, false);
  assert.equal(b!.progress!.state, 'complete');
  assert.equal(b!.progress!.remaining, 0);
  const before = e.st.requests.length;
  const again = await maps.download(BLOCK);
  assert.equal(again.complete, true);
  assert.equal(again.downloaded, 0);
  assert.equal(again.cached, 4);
  assert.equal(e.st.requests.length, before);
});

test('a file that cannot be downloaded leaves the revision partial; trying again completes it', async () => {
  const e = env();
  const { maps } = await visit(e);
  const key = [...e.st.objects.keys()].find((k) => new TextDecoder().decode(e.st.objects.get(k)) === 'buildings one')!;
  e.st.missing.add(key);
  const r = await maps.download(BLOCK);
  assert.equal(r.complete, false);
  assert.deepEqual(r.failed, ['buildings/0_0.glb']);
  let [b] = await maps.blocks();
  assert.equal(b!.saved[0]!.state, 'partial');
  assert.equal(b!.progress!.state, 'failed');
  assert.match(b!.progress!.error!, /could not be saved/);
  e.st.missing.clear();
  const again = await maps.download(BLOCK);
  assert.equal(again.complete, true);
  assert.equal(again.downloaded, 1);
  [b] = await maps.blocks();
  assert.equal(b!.saved[0]!.state, 'complete');
});

test('a damaged cached copy is found by the check and downloaded again', async () => {
  const e = env();
  const { maps } = await visit(e);
  await maps.download(BLOCK);
  const s = shaOf(e, 'r1', 'terrain/0/0_0.bin');
  await e.cache.put(s, utf8('damaged').buffer as ArrayBuffer, 'x');
  const r = await maps.download(BLOCK);
  assert.equal(r.complete, true);
  assert.equal(r.downloaded, 1);
  assert.equal(new TextDecoder().decode(await e.cache.get(s)), 'terrain one');
});

test('eviction: missing files make a complete revision partial; downloading again repairs only the gaps', async () => {
  const e = env();
  const { maps } = await visit(e);
  await maps.download(BLOCK);
  await e.cache.delete(shaOf(e, 'r1', 'terrain/0/0_0.bin'));
  await e.cache.delete(shaOf(e, 'r1', 'shared/a.bin'));
  let [b] = await maps.blocks({ check: true });
  assert.equal(b!.saved[0]!.state, 'partial');
  assert.equal(b!.saved[0]!.evicted, true);
  assert.equal(b!.saved[0]!.savedFiles, b!.saved[0]!.files - 2);
  const before = e.st.requests.length;
  const r = await maps.download(BLOCK);
  assert.equal(r.complete, true);
  assert.equal(r.downloaded, 2);
  assert.equal(e.st.requests.length - before, 2);
  [b] = await maps.blocks({ check: true });
  assert.equal(b!.saved[0]!.state, 'complete');
  assert.equal(b!.saved[0]!.evicted, false);
});

test('update: the old revision stays until the new one is complete, then only its own files go', async () => {
  const e = env();
  const first = await visit(e);
  await first.maps.download(BLOCK);
  // a new revision is published; the next visit sees it
  e.st.publish('r2', FILES_2);
  const { maps } = await visit(e);
  let [b] = await maps.blocks();
  assert.equal(b!.active, 'r2');
  assert.equal(b!.updateAvailable, true);
  // the first try fails on the changed file: r1 stays complete and usable
  const key = [...e.st.objects.keys()].find((k) => new TextDecoder().decode(e.st.objects.get(k)) === 'terrain two')!;
  e.st.missing.add(key);
  assert.equal((await maps.download(BLOCK)).complete, false);
  [b] = await maps.blocks({ check: true });
  assert.deepEqual(
    b!.saved.map((s) => [s.revision, s.state]),
    [
      ['r1', 'complete'],
      ['r2', 'partial'],
    ],
  );
  assert.equal(await e.records.get(`${BASE}${CATALOG_KEY}/${BLOCK}`).then((r) => r?.revision), 'r2'); // the world's own record (the start block opened online)
  e.st.missing.clear();
  const r = await maps.download(BLOCK);
  assert.equal(r.complete, true);
  assert.equal(r.downloaded, 1); // only the changed terrain
  [b] = await maps.blocks({ check: true });
  assert.deepEqual(
    b!.saved.map((s) => [s.revision, s.state]),
    [['r2', 'complete']],
  );
  assert.equal(b!.updateAvailable, false);
  // r1's own terrain is gone, the shared files stay
  assert.equal(await e.cache.has(shaOf(e, 'r1', 'terrain/0/0_0.bin')), false);
  assert.equal(await e.cache.has(shaOf(e, 'r1', 'shared/a.bin')), true);
  assert.equal(await e.cache.has(shaOf(e, 'r1', 'buildings/0_0.glb')), true);
});

test('remove: the files go unless another saved revision references them; clear removes everything', async () => {
  const e = env();
  const { maps } = await visit(e);
  await maps.download(BLOCK);
  // a second store on the same site shares a file (two maps from one origin)
  const other = (await e.saved.all())[0]!;
  await e.saved.put({ ...other, store: 'another map' });
  await maps.remove(BLOCK);
  assert.equal((await maps.saved()).length, 0);
  assert.equal(await e.cache.has(shaOf(e, 'r1', 'terrain/0/0_0.bin')), true, 'kept for the other store');
  await e.saved.delete('another map', BLOCK, 'r1');
  await maps.download(BLOCK);
  await maps.clear();
  assert.equal((await maps.saved()).length, 0);
  assert.equal(e.cache.size, 0);
});

test('quota: a download that does not fit is refused before anything is written', async () => {
  const e = env();
  const persistCalls: number[] = [];
  const storage: StorageLike = { estimate: async () => ({ usage: 990, quota: 1000 }), persisted: async () => false, persist: async () => (persistCalls.push(1), true) };
  const { maps } = await visit(e, storage);
  const sizeBefore = e.cache.size;
  await assert.rejects(maps.download(BLOCK), (err: unknown) => err instanceof SavedMapsError && err.reason === 'quota' && /not enough storage/.test(err.message));
  assert.equal(e.cache.size, sizeBefore);
  assert.equal((await maps.saved()).length, 0);
  const [b] = await maps.blocks();
  assert.equal(b!.progress!.state, 'failed');
  assert.match(b!.progress!.error!, /not enough storage/);
  assert.equal(persistCalls.length, 0);
  // with room, persistence is asked for
  storage.estimate = async () => ({ usage: 0, quota: 1e9 });
  const r = await maps.download(BLOCK);
  assert.equal(r.persisted, true);
  assert.equal(persistCalls.length, 1);
  assert.deepEqual(await maps.estimate(), { usage: 0, quota: 1e9, persisted: false });
});

test('pause and resume: a paused download is partial and resumes without downloading again what it kept', async () => {
  const e = env();
  e.st.publish('r1b', Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`terrain/0/${i}_0.bin`, `tile ${i}`])));
  const { maps } = await visit(e);
  // 16 files are asked for at a time: pausing after the first batch keeps some
  e.st.delayMs = 20;
  setTimeout(() => maps.pause(BLOCK), 30);
  await assert.rejects(maps.download(BLOCK), (err: unknown) => err instanceof DOMException && err.name === 'AbortError');
  let [b] = await maps.blocks({ check: true });
  assert.equal(b!.progress!.state, 'paused');
  assert.equal(b!.saved[0]!.state, 'partial');
  const kept = b!.saved[0]!.savedFiles!;
  assert.ok(kept > 1 && kept < 42, `kept ${kept}`);
  const r = await maps.download(BLOCK);
  assert.equal(r.complete, true);
  assert.equal(r.cached + r.downloaded, 41);
  assert.ok(r.downloaded <= 42 - kept, `downloaded ${r.downloaded} after keeping ${kept}`);
  [b] = await maps.blocks();
  assert.equal(b!.saved[0]!.state, 'complete');
});

test('offline: the saved revision plays, and a repair without the catalog uses the saved index', async () => {
  const e = env();
  const first = await visit(e);
  await first.maps.download(BLOCK);
  e.st.offline = true;
  const { world, maps } = await visit(e);
  assert.equal(world.catalog, undefined);
  assert.equal(world.first.revision, 'r1');
  for (const p of Object.keys(FILES_1)) assert.ok(await world.first.fetch(p), p);
  const [b] = await maps.blocks();
  assert.equal(b!.saved[0]!.state, 'complete');
  assert.equal(b!.active, undefined);
  assert.equal((await maps.download(BLOCK)).complete, true); // checked from the cache
  await assert.rejects(maps.download('2608-1200'), (err: unknown) => err instanceof SavedMapsError && err.reason === 'offline');
});

test('offline: the saved complete revision plays, not a newer one opened online and only partly saved', async () => {
  const e = env();
  await (await visit(e)).maps.download(BLOCK);
  e.st.publish('r2', FILES_2);
  // online with r2 active: the world opens r2 (its last-visit record), and saving r2 fails on its new file
  const key = [...e.st.objects.keys()].find((k) => new TextDecoder().decode(e.st.objects.get(k)) === 'terrain two')!;
  e.st.missing.add(key);
  const second = await visit(e);
  assert.equal(second.world.first.revision, 'r2');
  assert.equal((await second.maps.download(BLOCK)).complete, false);
  e.st.offline = true;
  const { world } = await visit(e);
  assert.equal(world.first.revision, 'r1');
  assert.equal(new TextDecoder().decode(await world.first.fetch('terrain/0/0_0.bin')), 'terrain one');
});

test('repairing an older revision keeps a newer one being saved', async () => {
  const e = env();
  await (await visit(e)).maps.download(BLOCK);
  e.st.publish('r2', FILES_2);
  const key = [...e.st.objects.keys()].find((k) => new TextDecoder().decode(e.st.objects.get(k)) === 'terrain two')!;
  e.st.missing.add(key);
  const { maps } = await visit(e);
  assert.equal((await maps.download(BLOCK)).complete, false);
  await e.cache.delete(shaOf(e, 'r1', 'terrain/0/0_0.bin'));
  assert.equal((await maps.download(BLOCK, 'r1')).complete, true);
  assert.deepEqual(
    (await maps.saved()).map((r) => [r.revision, r.state]),
    [
      ['r1', 'complete'],
      ['r2', 'partial'],
    ],
  );
});

test('an eviction check that overlaps a clear does not bring the removed map back', async () => {
  const e = env();
  const { maps } = await visit(e);
  await maps.download(BLOCK);
  await e.cache.delete(shaOf(e, 'r1', 'terrain/0/0_0.bin'));
  // the check's cache reads are slow: the clear runs meanwhile
  const has = e.cache.has.bind(e.cache);
  e.cache.has = async (s) => (await new Promise((r) => setTimeout(r, 5)), has(s));
  const checking = maps.blocks({ check: true });
  await new Promise((r) => setTimeout(r, 1));
  e.cache.has = has;
  await maps.clear();
  await checking;
  assert.deepEqual(await maps.saved(), []);
});

test('a pause at once stops before anything is recorded; a revision removed while its download starts is not saved', async () => {
  const e = env();
  const { maps } = await visit(e);
  const p = maps.download(BLOCK);
  maps.pause(BLOCK);
  await assert.rejects(p, (err: unknown) => err instanceof DOMException && err.name === 'AbortError');
  assert.equal((await maps.blocks())[0]!.progress!.state, 'paused');
  assert.deepEqual(await maps.saved(), []);
  const q = maps.download(BLOCK);
  await maps.remove(BLOCK, 'r1');
  await assert.rejects(q);
  assert.deepEqual(await maps.saved(), []);
});

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { createLocalStore } from '../storage/local.ts';
import type { ObjectWriter } from '../storage/types.ts';
import { TILE_FLAG_GROUND, TILE_FLAG_IMAGERY_LOW, WORLD_FORMAT, type WorldManifest } from '../map/world/types.ts';
import { legacyFormatId } from '../lib/format-id.ts';
import { PLACES_FORMAT } from '../map/world/nav-format.ts';
import { COPERNICUS_DEM_CREDIT, OSM_CREDIT, sentinelCredit, WORLDCOVER_CREDIT } from '../lib/source-terms.ts';
import { CATALOG_KEY, checkBlockIndex, checkCatalog, fileKey, indexKey, type Catalog } from './publish-format.ts';
import { CATALOG_WAITS_MS, DEFAULT_LAYERS, MANIFEST_FIELDS, planBlock, PLACE_OVERVIEW_ORIGIN, placesInFrame, publishBlocks, publishPlaceOverview, sanitizeManifest, type PlaceOverview } from './publish.ts';
import { testFolder } from '../lib/test-folder.ts';

/** A tiny fictional block (16 km grid, made-up numbers): two terrain tiles and one file per other layer. */
const BLOCK = '2592-1200';
const NEIGHBOUR = '2608-1200';

function manifestOf(e: number): WorldManifest {
  return {
    format: legacyFormatId(WORLD_FORMAT) as typeof WORLD_FORMAT,
    version: 2,
    generator: 'test build',
    created: '2026-01-02T03:04:05.000Z',
    origin: { e0: e + 8000, n0: 1208000 },
    crs: { horizontal: 'EPSG:2056', vertical: 'LN02', frame: 'x = E - E0, y = H, z = -(N - N0); metres' },
    area: { minX: -8000, maxX: 8000, minZ: -8000, maxZ: 8000 },
    grid: { originE: e, originN: 1216000, rootSize: 16000, cols: 1, rows: 1, levels: 2 },
    levels: [],
    posts: 4,
    terrain: { files: 'terrain/{level}/{x}_{y}.bin', tiles: [[0, 0, 0, 400, 900, 1 | TILE_FLAG_GROUND | TILE_FLAG_IMAGERY_LOW], [1, 0, 0, 400, 800, TILE_FLAG_GROUND]] },
    imagery: { files: 'imagery/{set}/{level}/{x}_{y}.jpg', sets: { low: { levels: [0], tiles: 1, bytes: 3 }, high: { levels: [], tiles: 0, bytes: 0 } } },
    ground: { files: 'ground/{level}/{x}_{y}.bin', size: 4, tiles: 2 },
    buildings: { level: 1, files: 'buildings/{x}_{y}.glb', tiles: [[0, 0, 400, 500, 3, 30]] },
    roads: { level: 1, files: 'roads/{x}_{y}.glb', tiles: [[0, 0, 400, 500, 1, 10]] },
    roadLines: { level: 1, files: 'roads/lines/{x}_{y}.json', tiles: [[0, 0, 400, 500, 1, 10]] },
    map: { originX: -8000, originZ: -8000, levels: [{ size: 8000, quantum: 2, minMetresPerPixel: 12, files: 'map/0/{x}_{y}.json', tiles: [[0, 0]] }], graph: 'nav/graph.json', places: 'nav/places.json', border: ['nav/border.json'], counts: { nodes: 0, edges: 0, places: {} } },
    tunnels: { files: ['roads/tunnels.json'], portals: 0, lines: 0, length: 0 },
    address: { files: 'nav/address/{x}_{y}.json', size: 1000, originX: -8000, originZ: -8000, tiles: [[0, 0]], counts: { addresses: 1, roads: 0, exits: 0, localities: 0 } },
    totals: { terrainTiles: 2, terrainTriangles: 0, buildings: 3, buildingTriangles: 30, roadTriangles: 10, textureBytes: 0, bytes: 0 },
    progress: [{ level: 0, planned: 1, built: 1 }],
    sources: [
      { dataset: 'swissALTI3D', collection: 'ch.swisstopo.swissalti3d', dates: ['2020'], tiles: 1 },
      { dataset: 'swissTLM3D', collection: 'ch.swisstopo.swisstlm3d', dates: ['2026'], tiles: 1 },
    ],
    attribution: '© swisstopo',
  } as unknown as WorldManifest;
}

const FILES = ['terrain/0/0_0.bin', 'terrain/1/0_0.bin', 'ground/0/0_0.bin', 'ground/1/0_0.bin', 'imagery/low/0/0_0.jpg', 'buildings/0_0.glb', 'roads/0_0.glb', 'roads/lines/0_0.json', 'map/0/0_0.json', 'nav/graph.json', 'nav/places.json', 'nav/border.json', 'roads/tunnels.json', 'nav/address/0_0.json'];

function writeBlock(mapDir: string, id: string, e: number, salt = ''): string {
  const dir = path.join(mapDir, id);
  for (const f of FILES) {
    mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    writeFileSync(path.join(dir, f), `${id}:${f}${salt}`);
  }
  mkdirSync(path.join(dir, '.cache/heights'), { recursive: true });
  writeFileSync(path.join(dir, '.cache/heights/x.bin'), 'cache');
  writeFileSync(path.join(dir, 'build-state.json'), '{"secret":"local"}');
  writeFileSync(path.join(dir, 'block.json'), JSON.stringify({ format: 'your-map-block', version: 1, id, cells: ['2593,1201', '2594,1201'], aerial: false, built: '2026-01-02T03:04:05.000Z', bytes: 1 }));
  writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifestOf(e)));
  return dir;
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

/** Source files of a data folder with OpenStreetMap data, as a build records them (fictional contents). */
const ROADS_FILE = 'ch.swisstopo.swisstlm3d/osm_0123456789ab.gpkg.zip';
const BUILDINGS_FILE = 'ch.swisstopo.swissbuildings3d_3_0/osm_buildings_2592-1200.citygml.zip';
const ADDRESS_FILE = 'ch.swisstopo.amtliches-gebaeudeadressverzeichnis/osm_addresses.csv.zip';
const ADDITIONS_FILE = 'org.openstreetmap.additions/2592-1200-0123456789ab.gpkg';
const recorded = (...paths: string[]) => paths.map((p) => ({ path: p, sha256: sha(`data:${p}`), size: `data:${p}`.length }));
const LAYER_KEYS = ['terrain', 'ground', 'buildings', 'buildingsFar', 'roads', 'roadLines', 'map', 'tunnels', 'address'];
/** The record of a border block: every layer from the roads and buildings, the address layer also from its file. */
const BORDER_FILES = Object.fromEntries(LAYER_KEYS.map((l) => [l, recorded(ROADS_FILE, BUILDINGS_FILE, ...(l === 'address' ? [ADDRESS_FILE] : []))]));

function setup() {
  const root = testFolder('publish-');
  const mapDir = path.join(root, 'ch');
  writeBlock(mapDir, BLOCK, 2592000);
  const swisstopoDir = path.join(root, 'swisstopo');
  for (const p of [ROADS_FILE, BUILDINGS_FILE, ADDRESS_FILE, ADDITIONS_FILE]) {
    mkdirSync(path.dirname(path.join(swisstopoDir, p)), { recursive: true });
    writeFileSync(path.join(swisstopoDir, p), `data:${p}`);
  }
  const store = createLocalStore({ dir: path.join(root, 'bucket'), secret: 's', urlPrefix: '/' });
  return { root, mapDir, store, swisstopoDir };
}

/** Counts the puts of a store, and throws after `failAfter` of them. */
function counting(store: ObjectWriter, failAfter = Infinity) {
  const keys: string[] = [];
  const wrapped: ObjectWriter = {
    head: (k) => store.head(k),
    getBytes: (k) => store.getBytes(k),
    async put(k, b, o) {
      if (keys.length >= failAfter) throw new Error('network down');
      keys.push(k);
      await store.put(k, b, o);
    },
  };
  return { store: wrapped, keys };
}

const catalogOf = async (store: ObjectWriter): Promise<Catalog | undefined> => {
  const b = await store.getBytes(CATALOG_KEY);
  return b && checkCatalog(JSON.parse(new TextDecoder().decode(b)));
};

test('allow-list: the default layers, nothing else; local files and excluded layers are reported', async () => {
  const { mapDir } = setup();
  const plan = await planBlock(mapDir, BLOCK);
  assert.deepEqual(plan.files.map((f) => f.path).sort(), FILES.filter((f) => !f.startsWith('imagery/') && !f.startsWith('nav/address/')).sort());
  const reasons = Object.fromEntries(plan.excluded.map((e) => [e.path, e.reason]));
  assert.deepEqual(reasons, {
    '.cache/heights/x.bin': 'build cache',
    'build-state.json': 'build state (local)',
    'block.json': 'block state (local)',
    'manifest.json': 'replaced by the sanitized manifest',
    'imagery/low/0/0_0.jpg': 'layer imagery not published',
    'nav/address/0_0.json': 'layer address not published',
  });
  assert.deepEqual(plan.manifestDiff.removed.sort(), ['address', 'imagery']);
  const all = await planBlock(mapDir, BLOCK, ['terrain', 'ground', 'imagery', 'buildings', 'roads', 'roadLines', 'map', 'tunnels', 'address']);
  assert.equal(all.files.length, FILES.length);
});

test('index: hashes, sizes, types, coverage, credits; revision is deterministic', async () => {
  const { mapDir } = setup();
  const plan = await planBlock(mapDir, BLOCK);
  const index = checkBlockIndex(JSON.parse(new TextDecoder().decode(plan.indexBytes)));
  assert.equal(index.block, BLOCK);
  assert.match(index.revision, /^20260102-[0-9a-f]{12}$/);
  assert.deepEqual(index.grid, { crs: 'EPSG:2056', blockSize: 16000, cellSize: 1000, e: 2592000, n: 1200000 });
  assert.deepEqual(index.origin, { e0: 2600000, n0: 1208000 });
  assert.deepEqual(index.coverage, ['2593,1201', '2594,1201']);
  assert.equal(index.worldFormatVersion, 2);
  assert.equal(index.credits.attribution, '© swisstopo');
  assert.deepEqual(index.credits.datasets.map((d) => d.dataset), ['swissALTI3D', 'swissTLM3D']);
  assert.equal(index.credits.terms.length, 1);
  const glb = index.files['buildings/0_0.glb']!;
  assert.deepEqual(glb, { sha256: sha(`${BLOCK}:buildings/0_0.glb`), size: `${BLOCK}:buildings/0_0.glb`.length, type: 'model/gltf-binary' });
  assert.equal(index.manifest.sha256, createHash('sha256').update(plan.manifestBytes).digest('hex'));
  assert.equal((await planBlock(mapDir, BLOCK)).revision, plan.revision);
});

test('sanitized manifest: current format id, no excluded layers, flags cleared, unknown field refused, race stamp kept (viewer/publish-stamp.test.ts)', () => {
  const raw = manifestOf(2592000);
  const { manifest } = sanitizeManifest(raw, ['terrain', 'buildings', 'roads', 'roadLines', 'map', 'tunnels']);
  assert.equal(manifest.format, WORLD_FORMAT);
  assert.equal(manifest.imagery, undefined);
  assert.equal(manifest.address, undefined);
  assert.equal(manifest.ground, undefined);
  assert.deepEqual(manifest.terrain.tiles.map((t) => t[5]), [1, 0]);
  assert.equal(raw.terrain.tiles[0]![5], 1 | TILE_FLAG_GROUND | TILE_FLAG_IMAGERY_LOW, 'the input is not changed');
  assert.throws(() => sanitizeManifest({ ...raw, buildMachine: 'x' }, ['terrain']), /buildMachine not classified/);
  assert.throws(() => sanitizeManifest({ ...raw, generator: '/home/someone/build' }, ['terrain']), /local path/);
});

test('every top-level field of a world manifest is classified', () => {
  // the fields of the test manifest are the full WorldManifest set: a new one must be added to MANIFEST_FIELDS
  const fields = Object.keys(manifestOf(0)).concat('buildingsFar', 'raceBuild', 'survey', 'objects', 'osm', 'osmFiles', 'rails', 'walls').sort();
  assert.deepEqual(Object.keys(MANIFEST_FIELDS).sort(), fields);
});

test('symlink leading outside the block and missing files are refused', async () => {
  const { root, mapDir } = setup();
  const outside = path.join(root, 'outside.glb');
  writeFileSync(outside, 'private');
  const target = path.join(mapDir, BLOCK, 'buildings/0_0.glb');
  const { rmSync } = await import('node:fs');
  rmSync(target);
  symlinkSync(outside, target);
  await assert.rejects(planBlock(mapDir, BLOCK), /leads outside the block folder/);
  rmSync(target);
  await assert.rejects(planBlock(mapDir, BLOCK), /missing/);
});

test('traversal in a manifest pattern is refused', async () => {
  const { mapDir } = setup();
  const file = path.join(mapDir, BLOCK, 'manifest.json');
  const m = JSON.parse(readFileSync(file, 'utf8'));
  m.tunnels.files = ['../../secret.json'];
  writeFileSync(file, JSON.stringify(m));
  await assert.rejects(planBlock(mapDir, BLOCK), /looks like a local path|refused path/);
});

test('publish, re-publish uploads nothing, one changed tile uploads that file + index + catalog', async () => {
  const { mapDir, store } = setup();
  const first = await publishBlocks({ mapDir, blocks: [BLOCK], store });
  assert.ok(first.catalogWritten);
  const cat = (await catalogOf(store))!;
  const rev = first.blocks[0]!.revision;
  assert.deepEqual(cat.blocks[BLOCK], { revisions: [rev], active: rev, indexSha256: cat.blocks[BLOCK]!.indexSha256 });
  const plan = await planBlock(mapDir, BLOCK);
  for (const f of plan.files) assert.ok(await store.head(fileKey(f.sha256, f.path)), f.path);
  assert.ok(await store.head(indexKey(BLOCK, rev)));
  // the result carries what a host registers: the index object's key and hashes
  const result = first.blocks[0]!;
  assert.equal(result.indexKey, indexKey(BLOCK, rev));
  assert.equal(result.indexSha256, cat.blocks[BLOCK]!.indexSha256);
  assert.equal(result.manifestSha256, plan.index.manifest.sha256);
  assert.equal(result.indexSha256, createHash('sha256').update(plan.indexBytes).digest('hex'));

  const again = counting(store);
  const r2 = await publishBlocks({ mapDir, blocks: [BLOCK], store: again.store });
  assert.deepEqual(again.keys, []);
  assert.equal(r2.catalogWritten, false);

  writeFileSync(path.join(mapDir, BLOCK, 'roads/0_0.glb'), 'changed road tile');
  const third = counting(store);
  const r3 = await publishBlocks({ mapDir, blocks: [BLOCK], store: third.store });
  const rev3 = r3.blocks[0]!.revision;
  assert.notEqual(rev3, rev);
  assert.deepEqual(third.keys, [fileKey(sha('changed road tile'), 'roads/0_0.glb'), indexKey(BLOCK, rev3), CATALOG_KEY]);
  const cat3 = (await catalogOf(store))!;
  assert.deepEqual(cat3.blocks[BLOCK]!.revisions, [rev, rev3]);
  assert.equal(cat3.blocks[BLOCK]!.active, rev3);
});

test('a neighbour block writes its own index only', async () => {
  const { mapDir, store } = setup();
  writeBlock(mapDir, NEIGHBOUR, 2608000);
  const c = counting(store);
  await publishBlocks({ mapDir, blocks: [NEIGHBOUR], store: c.store });
  assert.ok(c.keys.some((k) => k.startsWith(`indexes/${NEIGHBOUR}/`)));
  assert.ok(!c.keys.some((k) => k.startsWith(`indexes/${BLOCK}/`)));
});

test('an interrupted upload keeps the old catalog; running again completes it', async () => {
  const { mapDir, store } = setup();
  await publishBlocks({ mapDir, blocks: [BLOCK], store });
  const before = await store.getBytes(CATALOG_KEY);
  for (const f of ['terrain/0/0_0.bin', 'buildings/0_0.glb', 'map/0/0_0.json']) writeFileSync(path.join(mapDir, BLOCK, f), `new ${f}`);
  const broken = counting(store, 2);
  await assert.rejects(publishBlocks({ mapDir, blocks: [BLOCK], store: broken.store, concurrency: 1 }), /network down/);
  assert.deepEqual(await store.getBytes(CATALOG_KEY), before);
  const resumed = counting(store);
  const r = await publishBlocks({ mapDir, blocks: [BLOCK], store: resumed.store });
  assert.equal(resumed.keys.filter((k) => k.startsWith('files/')).length, 1, 'the two files already uploaded are skipped');
  assert.equal((await catalogOf(store))!.blocks[BLOCK]!.active, r.blocks[0]!.revision);
});

/**
 * A storage that answers the first `reads` reads of a written catalog with `instead` (default: the version before the
 * write), and what a publish to it did.
 */
async function publishTo(o: { mapDir: string; store: ObjectWriter; reads: number; instead?: Uint8Array }) {
  let before: Uint8Array | undefined;
  let left = 0;
  const catalogWrites: Uint8Array[] = [];
  const waits: number[] = [];
  const late: ObjectWriter = {
    head: (k) => o.store.head(k),
    async put(k, b, opts) {
      if (k === CATALOG_KEY) {
        before = await o.store.getBytes(k);
        left = o.reads;
        catalogWrites.push(b);
      }
      await o.store.put(k, b, opts);
    },
    getBytes: async (k) => (k === CATALOG_KEY && left-- > 0 ? (o.instead ?? before) : o.store.getBytes(k)),
  };
  const error = await publishBlocks({ mapDir: o.mapDir, blocks: [BLOCK], store: late, wait: async (ms) => waits.push(ms) }).then(
    () => undefined,
    (e: Error) => e.message,
  );
  return { error, waits, catalogWrites: catalogWrites.length };
}

for (const first of [true, false]) {
  test(`a storage that returns the ${first ? 'missing' : 'old'} catalog for a moment is read again`, async () => {
    const { mapDir, store } = setup();
    if (!first) {
      await publishBlocks({ mapDir, blocks: [BLOCK], store });
      writeFileSync(path.join(mapDir, BLOCK, 'roads/0_0.glb'), 'changed');
    }
    assert.deepEqual(await publishTo({ mapDir, store, reads: 2 }), { error: undefined, waits: CATALOG_WAITS_MS.slice(0, 2), catalogWrites: 1 });
  });

  test(`a storage that always returns the ${first ? 'missing' : 'old'} catalog stops the publish with a clear message`, async () => {
    const { mapDir, store } = setup();
    if (!first) {
      await publishBlocks({ mapDir, blocks: [BLOCK], store });
      writeFileSync(path.join(mapDir, BLOCK, 'roads/0_0.glb'), 'changed');
    }
    const r = await publishTo({ mapDir, store, reads: Infinity });
    assert.match(r.error!, first ? /after 6 reads the storage still returns no catalog/ : /after 6 reads the storage still returns the version before this publish/);
    assert.deepEqual([r.waits, r.catalogWrites], [[...CATALOG_WAITS_MS], 1]);
  });
}

test('the catalog of a second publish at the same time is found at once and not written over', async () => {
  const { mapDir, store } = setup();
  const other = new TextEncoder().encode('{"by":"somebody else"}');
  const r = await publishTo({ mapDir, store, reads: Infinity, instead: other });
  assert.match(r.error!, /another catalog, neither the new one nor the one before; perhaps a second publish/);
  assert.deepEqual([r.waits, r.catalogWrites], [[], 1]);
});

test('--no-activate keeps the active revision; dry run uploads nothing', async () => {
  const { mapDir, store } = setup();
  const r1 = await publishBlocks({ mapDir, blocks: [BLOCK], store });
  writeFileSync(path.join(mapDir, BLOCK, 'roads/0_0.glb'), 'other');
  const dry = counting(store);
  const d = await publishBlocks({ mapDir, blocks: [BLOCK], store: dry.store, dryRun: true });
  assert.deepEqual(dry.keys, []);
  assert.equal(d.blocks[0]!.uploaded, 2, 'one file and the index');
  const r2 = await publishBlocks({ mapDir, blocks: [BLOCK], store, activate: false });
  const cat = (await catalogOf(store))!;
  assert.equal(cat.blocks[BLOCK]!.active, r1.blocks[0]!.revision);
  assert.deepEqual(cat.blocks[BLOCK]!.revisions, [r1.blocks[0]!.revision, r2.blocks[0]!.revision]);
});

// ------------------------------------------------------------------ review fixes

const editManifest = (mapDir: string, f: (m: Record<string, any>) => void, block = BLOCK) => {
  const file = path.join(mapDir, block, 'manifest.json');
  const m = JSON.parse(readFileSync(file, 'utf8'));
  f(m);
  writeFileSync(file, JSON.stringify(m));
};

test('a manifest cannot reference local files or files of a layer not published, also through a link', async () => {
  for (const ref of ['build-state.json', 'manifest.json', 'block.json', 'nav/address/0_0.json', 'imagery/low/0/0_0.jpg']) {
    const { mapDir } = setup();
    editManifest(mapDir, (m) => (m.tunnels.files = [ref]));
    await assert.rejects(planBlock(mapDir, BLOCK), /is excluded|no content type/, ref);
  }
  const { mapDir } = setup();
  const tunnels = path.join(mapDir, BLOCK, 'roads/tunnels.json');
  const { rmSync } = await import('node:fs');
  rmSync(tunnels);
  symlinkSync(path.join(mapDir, BLOCK, 'build-state.json'), tunnels);
  await assert.rejects(planBlock(mapDir, BLOCK), /a link to build-state\.json.*excluded/);
});

test('a block folder that is a link elsewhere, or metadata that is a link, is refused', async () => {
  const { root, mapDir } = setup();
  const elsewhere = path.join(root, 'elsewhere');
  writeBlock(elsewhere, NEIGHBOUR, 2608000);
  symlinkSync(path.join(elsewhere, NEIGHBOUR), path.join(mapDir, NEIGHBOUR));
  await assert.rejects(planBlock(mapDir, NEIGHBOUR), /is a link/);
  // a linked map folder itself is fine (data/ is a link)
  const linked = path.join(root, 'linked-ch');
  symlinkSync(mapDir, linked);
  assert.equal((await planBlock(linked, BLOCK)).block, BLOCK);
  const { rmSync, renameSync } = await import('node:fs');
  const m = path.join(mapDir, BLOCK, 'manifest.json');
  renameSync(m, path.join(root, 'manifest.json'));
  symlinkSync(path.join(root, 'manifest.json'), m);
  await assert.rejects(planBlock(mapDir, BLOCK), /manifest\.json is not a plain file/);
  rmSync(m);
});

test('the package must be the block: block.json id, grid and origin are checked', async () => {
  {
    const { mapDir } = setup();
    editManifest(mapDir, (m) => (m.origin = { e0: 2597123, n0: 1205456 })); // e.g. a site-centred package written into the folder
    await assert.rejects(planBlock(mapDir, BLOCK), /not a block package/);
  }
  {
    const { mapDir } = setup();
    writeFileSync(path.join(mapDir, BLOCK, 'block.json'), JSON.stringify({ format: 'your-map-block', version: 1, id: NEIGHBOUR, cells: [] }));
    await assert.rejects(planBlock(mapDir, BLOCK), /block\.json is not the block state/);
  }
});

test('sanitizer: version 1 without imagery, inherited names, embedded paths and keys, no root tile are refused', () => {
  const raw = manifestOf(2592000) as unknown as Record<string, unknown>;
  assert.throws(() => sanitizeManifest({ ...raw, version: 1 }, ['terrain']), /version 1/);
  assert.doesNotThrow(() => sanitizeManifest({ ...raw, version: 1 }, ['terrain', 'imagery']));
  assert.throws(() => sanitizeManifest({ ...raw, version: 3 }, ['terrain']), /unsupported world version/);
  assert.throws(() => sanitizeManifest({ ...raw, format: 'something-else' }, ['terrain']), /not a world manifest/);
  assert.throws(() => sanitizeManifest(JSON.parse(JSON.stringify({ ...raw, constructor: { x: 1 } })), ['terrain']), /constructor not classified/);
  assert.throws(() => sanitizeManifest({ ...raw, generator: 'world build from /srv/private/site.json' }, ['terrain']), /local path/);
  assert.throws(() => sanitizeManifest({ ...raw, generator: 'build (C:\\\\work)' }, ['terrain']), /local path/);
  assert.throws(() => sanitizeManifest({ ...raw, crs: { ...(raw.crs as object), 'someone@example.invalid': 1 } }, ['terrain']), /key/);
  assert.throws(() => sanitizeManifest({ ...raw, terrain: { files: 'terrain/{level}/{x}_{y}.bin', tiles: [] } }, ['terrain']), /no root terrain tile/);
  // ordinary texts pass: the frame description, dataset names, file patterns
  assert.doesNotThrow(() => sanitizeManifest(raw, ['terrain', 'map', 'roads', 'roadLines', 'tunnels']));
});

test('bad concurrency and a rejection without a reason stop the publish', async () => {
  const { mapDir, store } = setup();
  await assert.rejects(publishBlocks({ mapDir, blocks: [BLOCK], store, concurrency: 0 }), /concurrency/);
  const silent: ObjectWriter = { ...store, head: (k) => (k.startsWith('files/') ? Promise.reject(undefined) : store.head(k)), put: store.put.bind(store), getBytes: store.getBytes.bind(store) };
  await assert.rejects(publishBlocks({ mapDir, blocks: [BLOCK], store: silent }));
  assert.equal(await store.getBytes(CATALOG_KEY), undefined);
});

test('an object with the right size but other bytes in the store is found and uploaded again', async () => {
  const { root, mapDir, store } = setup();
  await publishBlocks({ mapDir, blocks: [BLOCK], store });
  const f = (await planBlock(mapDir, BLOCK)).files.find((x) => x.path === 'roads/0_0.glb')!;
  const objectFile = path.join(root, 'bucket', ...fileKey(f.sha256, f.path).split('/'));
  const good = readFileSync(objectFile);
  writeFileSync(objectFile, Buffer.alloc(good.length, 120));
  const c = counting(store);
  await publishBlocks({ mapDir, blocks: [BLOCK], store: c.store });
  assert.deepEqual(c.keys, [fileKey(f.sha256, f.path)]);
  assert.deepEqual(readFileSync(objectFile), good);
});

test('an unreadable catalog stops the publish instead of being replaced', { skip: process.getuid?.() === 0 }, async () => {
  const { root, mapDir, store } = setup();
  await publishBlocks({ mapDir, blocks: [BLOCK], store });
  const { chmodSync } = await import('node:fs');
  const file = path.join(root, 'bucket', CATALOG_KEY);
  chmodSync(file, 0o000);
  try {
    await assert.rejects(publishBlocks({ mapDir, blocks: [BLOCK], store }), /EACCES/);
  } finally {
    chmodSync(file, 0o644);
  }
});

// ------------------------------------------------------------------ sources that are not swisstopo's

const OPEN = ['Copernicus DEM GLO-30', 'Sentinel-2', 'OpenStreetMap buildings', 'OpenStreetMap and ESA WorldCover', 'OpenStreetMap addresses'].map((dataset) => ({ dataset, collection: 'open-data', dates: ['2026'], tiles: 1 }));
const MIXED_CREDITS = ['© swisstopo', OSM_CREDIT, COPERNICUS_DEM_CREDIT, WORLDCOVER_CREDIT, sentinelCredit(['2025', '2026'])].join('; ');

test('a block across the border: the terms and credits of all its sources, its OpenStreetMap layers under the ODbL', async () => {
  const { mapDir, store, swisstopoDir } = setup();
  editManifest(mapDir, (m) => (m.sources.push(...OPEN), (m.attribution = MIXED_CREDITS), (m.osmFiles = BORDER_FILES)));
  const { credits } = (await publishBlocks({ mapDir, blocks: [BLOCK], store, swisstopoDir, layers: ['terrain', 'imagery', 'roads', 'map'], dryRun: true })).blocks[0]!;
  assert.equal(credits.attribution, MIXED_CREDITS);
  // the names stay: the stamps of races compare them (stampDiffers)
  assert.deepEqual(credits.datasets.map((d) => d.dataset), ['swissALTI3D', 'swissTLM3D', ...OPEN.map((o) => o.dataset)]);
  for (const page of ['swisstopo.admin.ch', 'License-COPDEM-30', 'Sentinel_Data_Legal_Notice', 'openstreetmap.org/copyright', 'esa-worldcover.org', 'creativecommons.org/licenses/by/4.0']) assert.equal(credits.terms.filter((t) => t.includes(page)).length, 1, page);
  assert.deepEqual(credits.licences?.map((l) => [l.licence, l.layers]), [['ODbL-1.0', ['terrain', 'roads', 'map']]]);
});

test('swisstopo data only: no licence entry, both forms of its credit kept as they are, other swisstopo collections refused', async () => {
  const { mapDir } = setup();
  assert.deepEqual(Object.keys((await planBlock(mapDir, BLOCK)).index.credits), ['attribution', 'datasets', 'terms']);
  editManifest(mapDir, (m) => (m.attribution = 'Federal Office of Topography swisstopo'));
  assert.equal((await planBlock(mapDir, BLOCK)).index.credits.attribution, 'Federal Office of Topography swisstopo');
  editManifest(mapDir, (m) => m.sources.push({ dataset: 'swissALTIRegio', collection: 'ch.swisstopo.swissaltiregio', dates: ['2020'], tiles: 1 }));
  await assert.rejects(planBlock(mapDir, BLOCK), /no terms of use known for the source\(s\) swissALTIRegio/);
});

test('an older border block that does not name the source of its map is refused; its open terrain alone is under the ODbL', async () => {
  const { mapDir, swisstopoDir } = setup();
  const layers = ['terrain', 'map'] as const;
  editManifest(mapDir, (m) => (m.sources = [m.sources[0], OPEN[0]], (m.attribution = MIXED_CREDITS), (m.osmFiles = BORDER_FILES)));
  await assert.rejects(planBlock(mapDir, BLOCK, layers, swisstopoDir), /2592-1200: .*not whether map holds OpenStreetMap data: build the block again/);
  // the heights of the import are cleared with the buildings of OpenStreetMap
  assert.deepEqual((await planBlock(mapDir, BLOCK, ['terrain'], swisstopoDir)).index.credits.licences?.map((l) => l.layers), [['terrain']]);
  // Swiss heights only, but the credits name OpenStreetMap
  editManifest(mapDir, (m) => (m.sources = [m.sources[0]]));
  await assert.rejects(planBlock(mapDir, BLOCK, ['terrain'], swisstopoDir), /not whether the terrain holds/);
  // as a build of today writes it
  editManifest(mapDir, (m) => m.sources.push(OPEN[3]));
  assert.deepEqual((await planBlock(mapDir, BLOCK, layers, swisstopoDir)).index.credits.licences?.map((l) => l.layers), [['terrain', 'map']]);
});

test('the Sentinel-2 credit names every year of the images; more years are fine', async () => {
  const { mapDir, swisstopoDir } = setup();
  editManifest(mapDir, (m) => (m.sources.push(...OPEN.map((o) => (o.dataset === 'Sentinel-2' ? { ...o, dates: ['2024', '2025'] } : o))), (m.attribution = MIXED_CREDITS), (m.osmFiles = BORDER_FILES)));
  await assert.rejects(planBlock(mapDir, BLOCK, DEFAULT_LAYERS, swisstopoDir), /lacks the credit of Sentinel-2/);
  editManifest(mapDir, (m) => (m.attribution = MIXED_CREDITS.replace('data 2025, 2026', 'data 2024, 2025, 2026')));
  await planBlock(mapDir, BLOCK, DEFAULT_LAYERS, swisstopoDir);
});

test('the shorter credits of an earlier import are published in full; a missing credit or unknown source is refused', async () => {
  const { mapDir, swisstopoDir } = setup();
  const old = '© swisstopo; © OpenStreetMap contributors (ODbL); Copernicus DEM © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018, provided under COPERNICUS by the European Union and ESA; all rights reserved; ESA WorldCover 2021 © ESA WorldCover project (CC BY 4.0); Contains modified Copernicus Sentinel data 2025, 2026';
  editManifest(mapDir, (m) => (m.sources.push(...OPEN), (m.attribution = old), (m.osmFiles = BORDER_FILES)));
  const plan = await planBlock(mapDir, BLOCK, DEFAULT_LAYERS, swisstopoDir);
  assert.equal(plan.index.credits.attribution, MIXED_CREDITS);
  assert.equal(JSON.parse(new TextDecoder().decode(plan.manifestBytes)).attribution, MIXED_CREDITS);
  assert.match(plan.manifestDiff.changed.join(), /attribution/);
  // WorldCover's own Sentinel line does not count for the imagery
  editManifest(mapDir, (m) => (m.attribution = MIXED_CREDITS.replace(`; ${sentinelCredit(['2025', '2026'])}`, '')));
  await assert.rejects(planBlock(mapDir, BLOCK, DEFAULT_LAYERS, swisstopoDir), /2592-1200: the manifest's attribution lacks the credit of Sentinel-2 /);
  editManifest(mapDir, (m) => (m.attribution = MIXED_CREDITS, m.sources.push({ dataset: 'Other heights', collection: 'open-data', dates: [], tiles: 1 })));
  await assert.rejects(planBlock(mapDir, BLOCK, DEFAULT_LAYERS, swisstopoDir), /2592-1200: no terms of use known for the source\(s\) Other heights \(open-data\)/);
});

test('the slash in the WorldCover credit is no local path, in the attribution only', () => {
  const raw = manifestOf(2592000);
  assert.equal(sanitizeManifest({ ...raw, attribution: MIXED_CREDITS }, ['terrain']).manifest.attribution, MIXED_CREDITS);
  for (const bad of ['/ Map Work/build', 'one / two', WORLDCOVER_CREDIT]) assert.throws(() => sanitizeManifest({ ...raw, generator: bad }, ['terrain']), /local path/, bad);
  assert.throws(() => sanitizeManifest({ ...raw, attribution: `${MIXED_CREDITS}; / Map Work/build` }, ['terrain']), /local path/);
});

// ------------------------------------------------------------------ cadastral survey

test('cadastral survey: the credits with the full date and the terms of each canton; layers not published do not count', async () => {
  const { mapDir } = setup();
  editManifest(mapDir, (m) => (m.survey = { roads: [{ canton: 'GE', date: '2026-01-02' }], ground: [{ canton: 'ZH', date: '2026-01-05' }, { canton: 'TI', date: '2026-01-04' }], address: [{ canton: 'UR', date: '2026-01-03' }] }));
  const plan = await planBlock(mapDir, BLOCK);
  const { credits } = plan.index;
  assert.deepEqual(credits.datasets.slice(2), [['GE', '02'], ['TI', '04'], ['ZH', '05']].map(([c, d]) => ({ dataset: `Cadastral survey ${c}`, collection: `ch.geodienste.av.${c}`, dates: [`2026-01-${d}`] })));
  assert.match(credits.attribution, /Source : Portail des données SITG \(État de Genève\), extrait en date du 2026-01-02, données modifiées/);
  assert.match(credits.attribution, /Fonte: Amministrazione cantonale - Canton Ticino \(.*2026-01-04/);
  assert.match(credits.attribution, /Amtliche Vermessung, Kanton Zürich \(2026-01-05/);
  for (const site of ['sitg.ge.ch', 'www4.ti.ch', 'geo.zh.ch']) assert.equal(credits.terms.filter((t) => t.includes(site)).length, 1, site);
  assert.match(plan.manifestDiff.changed.join(), /survey: .*attribution/);
  const m = JSON.parse(new TextDecoder().decode(plan.manifestBytes)) as WorldManifest;
  assert.deepEqual(Object.keys(m.survey!), ['roads', 'ground']);
  // without the ground layer only the widths of the roads are left, also when the roads themselves are not published
  assert.deepEqual((await planBlock(mapDir, BLOCK, ['terrain'])).index.credits.datasets.map((d) => d.dataset).filter((d) => d.startsWith('Cad')), ['Cadastral survey GE']);
});

test('cadastral survey: each canton that allows it gets the credit in its own words, also in a block built before its terms were read', async () => {
  const { mapDir } = setup();
  const forms: Record<string, string> = {
    UR: 'Quelle: Lisag AG (amtliche Vermessung Kanton Uri, 2026-01-02, bearbeitet)',
    ZG: 'Quelle: GIS Kanton Zug (amtliche Vermessung, 2026-01-02, bearbeitet)',
  };
  for (const [canton, credit] of Object.entries(forms)) {
    editManifest(mapDir, (m) => {
      m.survey = { roads: [{ canton, date: '2026-01-02' }] };
      m.attribution = `Amtliche Vermessung, Kanton ${canton} (2026-01-02); © swisstopo`;
    });
    const { credits } = (await planBlock(mapDir, BLOCK)).index;
    assert.equal(credits.attribution, `${credit}; © swisstopo`);
    // the terms of swisstopo and of the canton, and the page of the dataset, as a link to it is asked for
    assert.equal(credits.terms.length, 3, canton);
  }
});

test('cadastral survey: a canton without read terms stops the publish; a malformed record is refused', async () => {
  const { mapDir, store } = setup();
  editManifest(mapDir, (m) => (m.survey = { roads: [{ canton: 'SG', date: '2026-01-02' }] }));
  await assert.rejects(publishBlocks({ mapDir, blocks: [BLOCK], store, dryRun: true }), /no terms of use known for the source\(s\) Cadastral survey SG/);
  for (const survey of [{ roads: [{ canton: 'TI', date: '2026' }] }, { roads: [{ canton: 'TI', date: '2026-01-02', file: 'x' }] }, { roads: 'TI' }, []] as unknown[]) {
    editManifest(mapDir, (m) => (m.survey = survey as WorldManifest['survey']));
    await assert.rejects(planBlock(mapDir, BLOCK), /"survey" is not a list/);
  }
});

// ------------------------------------------------------------------ data added from OpenStreetMap

test('street objects from OpenStreetMap: published with the credit and the terms, only their layer under the ODbL', async () => {
  const { mapDir, swisstopoDir } = setup();
  mkdirSync(path.join(mapDir, BLOCK, 'objects'), { recursive: true });
  writeFileSync(path.join(mapDir, BLOCK, 'objects/0_0.json'), '{}');
  // (as the build writes it)
  editManifest(mapDir, (m) => Object.assign(m, { objects: { level: 1, files: 'objects/{x}_{y}.json', tiles: [[0, 0, 0, 0, 3, 0]] }, osm: { objects: ['2026-02-03'] }, osmFiles: { objects: recorded(ADDITIONS_FILE) }, attribution: `© swisstopo; ${OSM_CREDIT}` }));
  const plan = await planBlock(mapDir, BLOCK, ['terrain', 'ground', 'roads', 'objects'], swisstopoDir);
  assert.ok(plan.files.some((f) => f.path === 'objects/0_0.json'));
  const { credits } = plan.index;
  assert.equal(credits.attribution, `© swisstopo; ${OSM_CREDIT}`);
  assert.deepEqual(credits.datasets.at(-1), { dataset: 'OpenStreetMap', collection: 'org.openstreetmap', dates: ['2026-02-03'] });
  assert.equal(credits.terms.filter((t) => t.includes('openstreetmap.org/copyright')).length, 1);
  assert.deepEqual(credits.licences?.map((l) => [l.licence, l.layers]), [['ODbL-1.0', ['objects']]]);
  // without the layer nothing of OpenStreetMap is left, so neither is its credit
  const without = await planBlock(mapDir, BLOCK, ['terrain', 'roads']);
  assert.equal(without.index.credits.attribution, '© swisstopo');
  assert.equal(without.index.credits.licences, undefined);
  const m = JSON.parse(new TextDecoder().decode(without.manifestBytes)) as WorldManifest;
  assert.deepEqual([m.osm, m.objects], [undefined, undefined]);
  // a lost credit comes back; a malformed record is refused
  editManifest(mapDir, (x) => (x.attribution = '© swisstopo'));
  assert.equal((await planBlock(mapDir, BLOCK, ['terrain', 'objects'], swisstopoDir)).index.credits.attribution, `© swisstopo; ${OSM_CREDIT}`);
  // objects of unknown origin are not published: nothing would name their licence
  for (const osm of [undefined, { objects: [] }, { roads: ['2026-02-03'] }]) {
    editManifest(mapDir, (x) => (x.osm = osm));
    await assert.rejects(planBlock(mapDir, BLOCK, ['terrain', 'objects']), /"osm" does not say from which OpenStreetMap data/);
    await planBlock(mapDir, BLOCK, ['terrain']);
  }
  for (const osm of [{ objects: ['2026'] }, { objects: '2026-02-03' }, []] as unknown[]) {
    editManifest(mapDir, (x) => (x.osm = osm as WorldManifest['osm']));
    await assert.rejects(planBlock(mapDir, BLOCK), /"osm" is not a list/);
  }
});

test('street objects in a block across the border: all layers of open data stay under the ODbL', async () => {
  const { mapDir, swisstopoDir } = setup();
  editManifest(mapDir, (m) => (m.sources.push(...OPEN), (m.attribution = MIXED_CREDITS), (m.osmFiles = BORDER_FILES), (m.osm = { objects: ['2026-02-03'] })));
  const { credits } = (await planBlock(mapDir, BLOCK, ['terrain', 'roads'], swisstopoDir)).index;
  assert.equal(credits.attribution, MIXED_CREDITS);
  assert.deepEqual(credits.licences?.map((l) => l.layers), [['terrain', 'roads']]);
});

// ------------------------------------------------------------------ the data behind the ODbL layers

const stored = async (store: ObjectWriter, d: { sha256: string; name: string }) => new TextDecoder().decode((await store.getBytes(fileKey(d.sha256, d.name)))!);

test('a border block is published with the source files of its ODbL layers, named in the index', async () => {
  const { mapDir, store, swisstopoDir } = setup();
  editManifest(mapDir, (m) => (m.sources.push(...OPEN), (m.attribution = MIXED_CREDITS), (m.osmFiles = BORDER_FILES)));
  const result = (await publishBlocks({ mapDir, blocks: [BLOCK], store, swisstopoDir })).blocks[0]!;
  const index = checkBlockIndex(JSON.parse(new TextDecoder().decode((await store.getBytes(result.indexKey))!)));
  const [odbl] = index.credits.licences!;
  // not the address layer, so not its file
  assert.deepEqual(odbl!.data!.map((d) => [d.name, d.type]), [['osm_0123456789ab.gpkg.zip', 'application/zip'], ['osm_buildings_2592-1200.citygml.zip', 'application/zip']]);
  for (const d of odbl!.data!) assert.match(await stored(store, d), /^data:ch\.swisstopo\./);
  assert.deepEqual(result.data.map((d) => d.new), [true, true]);
  // the record with its paths stays on this computer
  const manifest = new TextDecoder().decode((await store.getBytes(fileKey(index.manifest.sha256, 'manifest.json')))!);
  assert.ok(!manifest.includes('osmFiles') && !JSON.stringify(index).includes('ch.swisstopo.swisstlm3d/'));
  assert.equal((await publishBlocks({ mapDir, blocks: [BLOCK], store, swisstopoDir })).blocks[0]!.uploaded, 0);
  const withAddress = await planBlock(mapDir, BLOCK, [...DEFAULT_LAYERS, 'address'], swisstopoDir);
  assert.ok(withAddress.data.some((d) => d.name === 'osm_addresses.csv.zip'));
});

test('the rail paths of a border block are under the ODbL with their file, unless their tracks are surveyed only', async () => {
  const { mapDir, swisstopoDir } = setup();
  mkdirSync(path.join(mapDir, BLOCK, 'rails'), { recursive: true });
  writeFileSync(path.join(mapDir, BLOCK, 'rails/rails.json'), '{}');
  const rails = { files: ['rails/rails.json'], paths: 1, length: 100, tunnel: 0, stations: 0 };
  const layers = ['terrain', 'rails'] as const;
  editManifest(mapDir, (m) => (m.sources.push(...OPEN), (m.attribution = MIXED_CREDITS), (m.rails = rails), (m.osmFiles = BORDER_FILES)));
  await assert.rejects(planBlock(mapDir, BLOCK, layers, swisstopoDir), /layer\(s\) rails were made from/);
  editManifest(mapDir, (m) => (m.osmFiles = { ...BORDER_FILES, rails: recorded(ROADS_FILE) }));
  const open = await planBlock(mapDir, BLOCK, layers, swisstopoDir);
  assert.deepEqual(open.index.credits.licences?.map((l) => l.layers), [['terrain', 'rails']]);
  assert.ok(open.data.some((d) => d.name === 'osm_0123456789ab.gpkg.zip'));
  editManifest(mapDir, (m) => ((m.rails = { ...rails, surveyed: true }), (m.osmFiles = BORDER_FILES)));
  assert.deepEqual((await planBlock(mapDir, BLOCK, layers, swisstopoDir)).index.credits.licences?.map((l) => l.layers), [['terrain']]);
  // … but on roads with lanes of OpenStreetMap their level crossings are fitted to those
  editManifest(mapDir, (m) => ((m.osm = { rails: ['2026-02-03'] }), (m.attribution = `${MIXED_CREDITS}; ${OSM_CREDIT}`), (m.osmFiles = { ...BORDER_FILES, rails: recorded(ADDITIONS_FILE) })));
  assert.deepEqual((await planBlock(mapDir, BLOCK, layers, swisstopoDir)).index.credits.licences?.map((l) => l.layers), [['terrain', 'rails']]);
  editManifest(mapDir, (m) => delete m.osm);
  // swisstopo data alone: no licence at all
  editManifest(mapDir, (m) => ((m.sources = m.sources.slice(0, 2)), (m.attribution = '© swisstopo'), (m.rails = rails), delete m.osmFiles));
  assert.equal((await planBlock(mapDir, BLOCK, layers)).index.credits.licences, undefined);
});

test('a block with OpenStreetMap objects is published with its additions file', async () => {
  const { mapDir, store, swisstopoDir } = setup();
  mkdirSync(path.join(mapDir, BLOCK, 'objects'), { recursive: true });
  writeFileSync(path.join(mapDir, BLOCK, 'objects/0_0.json'), '{}');
  editManifest(mapDir, (m) => Object.assign(m, { objects: { level: 1, files: 'objects/{x}_{y}.json', tiles: [[0, 0, 0, 0, 3, 0]] }, osm: { objects: ['2026-02-03'] }, osmFiles: { objects: recorded(ADDITIONS_FILE) }, attribution: `© swisstopo; ${OSM_CREDIT}` }));
  const result = (await publishBlocks({ mapDir, blocks: [BLOCK], store, swisstopoDir, layers: [...DEFAULT_LAYERS, 'objects'] })).blocks[0]!;
  const [odbl] = result.credits.licences!;
  assert.deepEqual([odbl!.layers, odbl!.data!.map((d) => [d.name, d.type])], [['objects'], [['2592-1200-0123456789ab.gpkg', 'application/geopackage+sqlite3']]]);
  assert.equal(await stored(store, odbl!.data![0]!), `data:${ADDITIONS_FILE}`);
  // without the layer nothing of the data folder leaves, and none is needed
  assert.deepEqual((await planBlock(mapDir, BLOCK)).data, []);
});

test('an ODbL block is refused without its data: no record, no data folder, a changed or foreign file', async () => {
  const { mapDir, store, swisstopoDir } = setup();
  const publish = (dir: string | undefined = swisstopoDir) => publishBlocks({ mapDir, blocks: [BLOCK], store, ...(dir ? { swisstopoDir: dir } : {}), dryRun: true });
  editManifest(mapDir, (m) => (m.sources.push(...OPEN), (m.attribution = MIXED_CREDITS)));
  await assert.rejects(publish(), /2592-1200: the manifest does not say which files the layer\(s\) .*terrain.* were made from.*build the block again/);
  editManifest(mapDir, (m) => (m.osmFiles = { ...BORDER_FILES, map: [] }));
  await assert.rejects(publish(), /layer\(s\) map were made from/);
  editManifest(mapDir, (m) => (m.osmFiles = BORDER_FILES));
  await assert.rejects(planBlock(mapDir, BLOCK), /name the data folder it was built from \(--data-dir/);
  await assert.rejects(publish(path.join(swisstopoDir, 'elsewhere')), /is not in .* as the block was built from it/);
  writeFileSync(path.join(swisstopoDir, ROADS_FILE), 'imported again');
  await assert.rejects(publish(), /osm_0123456789ab\.gpkg\.zip is not in .* as the block was built from it/);
  // only files with OpenStreetMap data may leave the data folder
  for (const bad of ['manifest.json', '../ch/2592-1200/build-state.json', 'ch.swisstopo.swisstlm3d/swisstlm3d.gpkg.zip', 'org.openstreetmap.extract/osm_2592-1200_0123456789ab.osm.pbf']) {
    editManifest(mapDir, (m) => (m.osmFiles = Object.fromEntries(LAYER_KEYS.map((l) => [l, recorded(bad)]))));
    await assert.rejects(publish(), /is not a source file with OpenStreetMap data/, bad);
  }
});

// ------------------------------------------------------------------ place overview

/** A block's place index in its own frame (fictional names): a town, a street and a station. */
function writePlaces(mapDir: string, id: string, names: [town: string, station: string]): void {
  const places = { format: PLACES_FORMAT, version: 1, places: [[names[0], 0, 100, -200, 3], ['Hauptstrasse', 6, 0, 0, 900, names[0]], [names[1], 2, -50, 50, 0]] };
  writeFileSync(path.join(mapDir, id, 'nav/places.json'), JSON.stringify(places));
}

test('place overview: the active blocks\' settlements and stations in the grid frame, rebuilt only when the active revisions change', async () => {
  const { mapDir, store, swisstopoDir } = setup();
  writeBlock(mapDir, NEIGHBOUR, 2608000);
  writePlaces(mapDir, BLOCK, ['Musterdorf', 'Musterdorf Bahnhof']);
  writePlaces(mapDir, NEIGHBOUR, ['Beispielstadt', 'Beispielstadt Bahnhof']);
  await publishBlocks({ mapDir, blocks: [BLOCK], store, swisstopoDir });
  const cat1 = (await catalogOf(store))!;
  assert.ok(cat1.places, 'the catalog names the overview');
  const read = async (c: Catalog) => JSON.parse(new TextDecoder().decode(await store.getBytes(fileKey(c.places!.sha256, 'places-overview.json')))) as PlaceOverview;
  const o1 = await read(cat1);
  assert.deepEqual(o1.origin, PLACE_OVERVIEW_ORIGIN);
  assert.deepEqual(Object.keys(o1.blocks), [BLOCK]);
  // the town at x 100, z -200 of the block's origin (E 2600000, N 1208000): no streets
  assert.deepEqual(o1.places.map((p) => p[0]), ['Musterdorf', 'Musterdorf Bahnhof']);
  const town = o1.places[0]!;
  assert.equal(town[2] + o1.origin.e0, 2600100);
  assert.equal(o1.origin.n0 - town[3], 1208200);
  // into a world frame and back to LV95
  const world = placesInFrame(o1, { e0: 2616000, n0: 1208000 });
  assert.equal(world.places[0]![2], 2600100 - 2616000);
  assert.equal(world.places[0]![3], 1208000 - 1208200);

  // the same active revisions: nothing is read again or written
  const again = counting(store);
  await publishBlocks({ mapDir, blocks: [BLOCK], store: again.store });
  assert.deepEqual(again.keys, []);

  // a neighbour joins: a new overview with both
  await publishBlocks({ mapDir, blocks: [NEIGHBOUR], store, swisstopoDir });
  const cat2 = (await catalogOf(store))!;
  assert.notEqual(cat2.places!.sha256, cat1.places!.sha256);
  const o2 = await read(cat2);
  assert.deepEqual(Object.keys(o2.blocks), [BLOCK, NEIGHBOUR]);
  assert.deepEqual(o2.places.map((p) => p[0]), ['Beispielstadt', 'Beispielstadt Bahnhof', 'Musterdorf', 'Musterdorf Bahnhof']);
  assert.deepEqual([o2.attribution, o2.licences], [undefined, undefined]);

  // a block with OpenStreetMap places: the overview says its credit and licence
  editManifest(mapDir, (m) => (m.sources.push(...OPEN), (m.attribution = MIXED_CREDITS), (m.osmFiles = BORDER_FILES)));
  await publishBlocks({ mapDir, blocks: [BLOCK], store, swisstopoDir });
  const o3 = await read((await catalogOf(store))!);
  assert.equal(o3.attribution, MIXED_CREDITS);
  assert.deepEqual(o3.licences, [{ licence: 'ODbL-1.0', url: 'https://opendatacommons.org/licenses/odbl/1-0/' }]);
  // every block that gives places is credited, also one without share-alike data
  editManifest(mapDir, (m) => (m.attribution = MIXED_CREDITS.replace('© swisstopo; ', '')), NEIGHBOUR);
  const open = MIXED_CREDITS.replace('© swisstopo; ', '');
  editManifest(mapDir, (m) => (m.sources = [...OPEN], (m.osmFiles = BORDER_FILES)), NEIGHBOUR);
  editManifest(mapDir, (m) => (m.sources = m.sources.slice(0, 2), (m.attribution = '© swisstopo')));
  await publishBlocks({ mapDir, blocks: [BLOCK, NEIGHBOUR], store, swisstopoDir });
  const o4 = await read((await catalogOf(store))!);
  assert.equal(o4.attribution, `© swisstopo; ${open}`);
  assert.equal(o4.licences?.length, 1);
});

for (const licences of [[{}], null])
  test(`place overview: a block with malformed licences (${JSON.stringify(licences)}) is left out and does not stop another block`, async () => {
    const { mapDir, store } = setup();
    writeBlock(mapDir, NEIGHBOUR, 2608000);
    writePlaces(mapDir, BLOCK, ['Musterdorf', 'Musterdorf Bahnhof']);
    writePlaces(mapDir, NEIGHBOUR, ['Beispielstadt', 'Beispielstadt Bahnhof']);
    const { revision } = (await publishBlocks({ mapDir, blocks: [BLOCK], store })).blocks[0]!;
    const key = indexKey(BLOCK, revision);
    const index = JSON.parse(new TextDecoder().decode(await store.getBytes(key)));
    index.credits.licences = licences;
    await store.put(key, new TextEncoder().encode(JSON.stringify(index)), { contentType: 'application/json' });
    const lines: string[] = [];
    const res = await publishBlocks({ mapDir, blocks: [NEIGHBOUR], store, log: (l) => lines.push(l) });
    assert.ok(res.catalogWritten);
    assert.ok(lines.some((l) => l.includes(`${BLOCK}/${revision} could not be read (its credits are malformed)`)));
    const overview = JSON.parse(new TextDecoder().decode(await store.getBytes(fileKey(res.catalog.places!.sha256, 'places-overview.json')))) as PlaceOverview;
    assert.deepEqual(Object.keys(overview.blocks), [NEIGHBOUR]);
  });

test('place overview: a block whose place index cannot be read is left out; placeOverview false writes none', async () => {
  const { mapDir, store } = setup();
  const lines: string[] = [];
  await publishBlocks({ mapDir, blocks: [BLOCK], store, log: (l) => lines.push(l) });
  assert.equal((await catalogOf(store))!.places, undefined);
  assert.ok(lines.some((l) => l.includes('is not a places file; block left out')));
  writePlaces(mapDir, BLOCK, ['Musterdorf', 'Musterdorf Bahnhof']);
  await publishBlocks({ mapDir, blocks: [BLOCK], store, placeOverview: false });
  assert.equal((await catalogOf(store))!.places, undefined);
});

test('place overview: a block whose read fails is left out without stopping, and read again the next time', async () => {
  const { mapDir, store } = setup();
  writeBlock(mapDir, NEIGHBOUR, 2608000);
  writePlaces(mapDir, BLOCK, ['Musterdorf', 'Musterdorf Bahnhof']);
  writePlaces(mapDir, NEIGHBOUR, ['Beispielstadt', 'Beispielstadt Bahnhof']);
  await publishBlocks({ mapDir, blocks: [BLOCK, NEIGHBOUR], store, placeOverview: false });
  const active = Object.fromEntries(Object.entries((await catalogOf(store))!.blocks).map(([id, b]) => [id, b.active!]));
  let down = true;
  const flaky: Pick<ObjectWriter, 'head' | 'put' | 'getBytes'> = {
    head: (k) => store.head(k),
    put: (k, b, o) => store.put(k, b, o),
    getBytes: async (k) => {
      if (down && k === indexKey(NEIGHBOUR, active[NEIGHBOUR]!)) throw new Error('network down');
      return store.getBytes(k);
    },
  };
  const lines: string[] = [];
  const first = (await publishPlaceOverview(flaky, active, { log: (l) => lines.push(l) }))!;
  assert.ok(lines.some((l) => l.includes(`${NEIGHBOUR}/${active[NEIGHBOUR]} could not be read (Error); block left out`)));
  const read = async (f: { sha256: string }) => JSON.parse(new TextDecoder().decode(await store.getBytes(fileKey(f.sha256, 'places-overview.json')))) as PlaceOverview;
  assert.deepEqual(Object.keys((await read(first)).blocks), [BLOCK], 'not counted as made from the block it could not read');
  down = false;
  const second = (await publishPlaceOverview(flaky, active, { current: first }))!;
  assert.notEqual(second.sha256, first.sha256);
  assert.deepEqual(Object.keys((await read(second)).blocks), [BLOCK, NEIGHBOUR]);
});

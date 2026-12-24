import { createHash } from 'node:crypto';
// The browser stitch (published-world.ts) over four blocks published from the synthetic corner map (tools/blocks/test-blocks.ts):
// it must give what the local server's stitch (viewer/stitch.ts) gives for the same blocks, byte for byte.
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { LAYERS, publishBlocks } from '../../tools/blocks/publish.ts';
import { buildCornerBlocks, type CornerBlocks } from '../../tools/blocks/test-blocks.ts';
import type { NavGraphFile, PlacesFile } from '../../tools/map/world/nav-format.ts';
import { decodeTerrain } from '../../tools/map/world/terrain-format.ts';
import { TILE_FLAG_GROUND, type WorldManifest } from '../../tools/map/world/types.ts';
import { currentCredits, OSM_CREDIT, withSurveyCredits } from '../../tools/lib/source-terms.ts';
import { createLocalStore } from '../../tools/storage/local.ts';
import { readBlocks, StitchedWorld } from '../stitch.ts';
import { memoryContentCache, memoryRecords } from './content-cache.ts';
import { baseUrlResolver } from './published-source.ts';
import { PublishedWorld, type PublishedWorldOptions } from './published-world.ts';
import { checkGraph, findRoute, NavGraph } from './route.ts';
import { PlaceIndex } from './places.ts';
import { OVERVIEW_PLACE_KINDS } from '../../tools/blocks/place-overview.ts';
import { PLACE_KINDS } from '../../tools/map/world/nav-format.ts';
import { inlineRunner, runStitchJob, workerRunner, type StitchReply, type StitchRequest, type WorkerLike } from './stitch-jobs.ts';
import { TileTree } from './tiles.ts';
import { edgePieces } from './world-edge.ts';
import { Stitch } from './block-stitch.ts';

const BASE = 'http://published.test/map/';
/** The corner of the four blocks, LV95 (x = z = -8000 in the frame of 2608-1184). */
const CORNER = { e: 2608000, n: 1200000 };

let out: string;
let corner: CornerBlocks;
let pubDir: string;

before(async () => {
  out = await mkdtemp(path.join(tmpdir(), 'yourmap-pworld-'));
  corner = await buildCornerBlocks(out);
  pubDir = path.join(out, 'published');
  // every layer that was built (the default leaves out the address layer)
  await publishBlocks({ mapDir: corner.mapDir, blocks: corner.blocks, store: createLocalStore({ dir: pubDir, secret: 't', urlPrefix: '/' }), layers: LAYERS.filter((l) => l !== 'imagery'), publicCache: true, log: () => {} });
});
after(() => rm(out, { recursive: true, force: true }));

/** A fetch that reads the published folder (and counts what it was asked for). */
function folderFetch(dir: string, log: string[] = [], refuse?: (key: string) => boolean): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const key = new URL(String(input)).pathname.replace(/^\/map\//, '');
    log.push(key);
    if (refuse?.(key)) return new Response('no', { status: 404 });
    try {
      return new Response(await readFile(path.join(dir, key)));
    } catch {
      return new Response('missing', { status: 404 });
    }
  }) as typeof fetch;
}

function openWorld(start: string, o: Partial<PublishedWorldOptions> = {}, log: string[] = []): Promise<PublishedWorld> {
  return PublishedWorld.open({ catalog: `${BASE}catalog.json`, resolve: baseUrlResolver(BASE), start, fetch: folderFetch(pubDir, log), cache: memoryContentCache(), records: memoryRecords(), runner: inlineRunner(), log: () => {}, ...o });
}

/** Opens the blocks around the corner and waits for them. */
const grow = (w: PublishedWorld) => w.openAround([{ e: CORNER.e, n: CORNER.n, radius: 500 }]);

const fill = (pattern: string, v: Record<string, number | string>) => pattern.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k]));

/** Every file path of a stitched package (terrain, land cover, layers, map and address tiles, tunnels, graph, places). */
function allPaths(m: WorldManifest): string[] {
  const out = m.terrain.tiles.map(([level, x, y]) => fill(m.terrain.files, { level, x, y }));
  if (m.ground) for (const [level, x, y, , , f] of m.terrain.tiles) if (f & TILE_FLAG_GROUND) out.push(fill(m.ground.files, { level, x, y }));
  for (const key of ['buildings', 'buildingsFar', 'roads', 'roadLines'] as const) for (const [x, y] of m[key]?.tiles ?? []) out.push(fill(m[key]!.files, { x, y }));
  for (const l of m.map?.levels ?? []) for (const [x, y] of l.tiles) out.push(fill(l.files, { x, y }));
  for (const [x, y] of m.address?.tiles ?? []) out.push(fill(m.address!.files, { x, y }));
  out.push(...(m.tunnels?.files ?? []));
  if (m.map) out.push(m.map.graph, m.map.places);
  return out;
}

const bytesOf = async (w: PublishedWorld, file: string) => {
  const b = await w.fetch(file);
  return b && new Uint8Array(b);
};
const json = async <T>(w: PublishedWorld, file: string): Promise<T> => JSON.parse(new TextDecoder().decode((await bytesOf(w, file))!)) as T;

for (const start of ['2608-1184', '2592-1200']) {
  test(`starting in ${start}, the browser stitch gives the local server's world byte for byte`, async () => {
    const node = new StitchedWorld(readBlocks(corner.mapDir), start);
    const w = await openWorld(start);
    try {
      await grow(w);
      assert.deepEqual(w.blocks.map((b) => [b.id, b.state]).sort(), corner.blocks.map((id) => [id, 'open']));
      // west and north of 2608-1184 are negative columns and rows; east and south of 2592-1200 positive ones
      const placed = Object.fromEntries(w.stitch.blocks.map((p) => [p.id, [p.col, p.row]]));
      assert.deepEqual(placed, Object.fromEntries(node.blocks.map((b) => [b.id, [b.col, b.row]])));
      const m = await json<WorldManifest>(w, 'manifest.json');
      assert.deepEqual(m, node.manifest);
      const paths = allPaths(m);
      assert.ok(paths.length > 100 && m.address && m.map && m.tunnels, `a full package (${paths.length} files)`);
      let shifted = 0;
      for (const p of paths) {
        const route = node.route(p);
        assert.ok(route, p);
        const want = node.read(route)!;
        const got = await bytesOf(w, p);
        assert.ok(got, `${p}: missing in the browser stitch`);
        assert.equal(Buffer.compare(Buffer.from(got), want), 0, `${p}: the bytes differ`);
        if (route.kind === 'file' && route.shift && (route.dx || route.dz)) shifted++;
      }
      assert.ok(shifted > 10, `shifted files compared: ${shifted}`);
    } finally {
      w.dispose();
    }
  });
}

test('the world grows without a restart: the start block alone first, the neighbours join, loaded tiles stay', async () => {
  const log: string[] = [];
  const w = await openWorld('2608-1184', {}, log);
  try {
    const first = await json<WorldManifest>(w, 'manifest.json');
    assert.equal(first.terrain.tiles.filter((t) => t[0] === 0).length, 1);
    const tree = new TileTree(first);
    const root = tree.byId.get('0/0_0')!;
    const heard: WorldManifest[] = [];
    w.watch((m) => heard.push(m));
    // far from the other blocks (the start block's south-east corner, about 16 km from them): nothing opens
    w.near(CORNER.e + 16000, CORNER.n - 16000);
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(heard.length, 0);
    assert.ok(!log.some((k) => k.startsWith('indexes/2592')), 'no neighbour index read while far away');
    // near the corner: all three join (metadata only: their indexes and manifests)
    const before = log.length;
    assert.equal(w.joining(CORNER.e + 200, CORNER.n - 200, 1000), undefined);
    const share = () => w.openShare(CORNER.e - 200, CORNER.n - 200);
    assert.equal(share(), 0);
    w.near(CORNER.e + 200, CORNER.n - 200, 0);
    assert.equal(w.blocks.length, 1, 'only what is this near, for now');
    w.near(CORNER.e + 200, CORNER.n - 200);
    assert.ok(share() > 0 && share() < 1, 'the opening block has a part of the progress');
    assert.ok(['2592-1184', '2608-1200'].includes(w.joining(CORNER.e + 200, CORNER.n - 200, 1000)!), 'the nearest block on its way is named');
    assert.equal(w.joining(CORNER.e + 2000, CORNER.n - 2000, 1000), undefined);
    await grow(w);
    assert.equal(share(), 1);
    assert.equal(w.joining(CORNER.e + 200, CORNER.n - 200, 1000), undefined);
    assert.equal(heard.length, 3);
    const readAhead = log.slice(before);
    assert.equal(readAhead.filter((k) => k.startsWith('indexes/')).length, 3);
    assert.ok(readAhead.length <= 6, `only the indexes and manifests of the neighbours: ${readAhead.join(', ')}`);
    const grown = heard.at(-1)!;
    const added = tree.extend(grown);
    assert.equal(tree.byId.get('0/0_0'), root, 'the start block keeps its tiles');
    assert.deepEqual(tree.roots.filter((r) => r.level === 0).map((r) => r.id).sort(), ['0/-1_-1', '0/-1_0', '0/0_-1', '0/0_0']);
    assert.equal(added.length + first.terrain.tiles.length, grown.terrain.tiles.length);
    // the same tree as one made from the local server's stitch
    const local = new TileTree(new StitchedWorld(readBlocks(corner.mapDir), '2608-1184').manifest);
    assert.deepEqual([...tree.byId.keys()].sort(), [...local.byId.keys()].sort());
    for (const [id, n] of local.byId) {
      const g = tree.byId.get(id)!;
      assert.deepEqual([g.box, g.refinable, g.parent?.id, g.children.map((c) => c.id).sort()], [n.box, n.refinable, n.parent?.id, n.children.map((c) => c.id).sort()], id);
    }
    // both sides of both seams reach the finest level
    for (const [x, z] of [[-8010, -7990], [-7990, -7990], [-8010, -8010], [-7990, -8010]] as const) assert.equal(tree.loadableAt(x, z)?.level, grown.levels.length - 1, `${x},${z}`);
  } finally {
    w.dispose();
  }
});

test('routes and search cover both blocks: a route from the east block to the west one crosses the seam', async () => {
  const w = await openWorld('2608-1184');
  try {
    await grow(w);
    const g = new NavGraph(checkGraph(await json<NavGraphFile>(w, 'nav/graph.json')));
    // the main road runs about 300 m either side of the corner
    const from = g.nearest(-7780, -7990, 'car', 200);
    const to = g.nearest(-8220, -8000, 'car', 200);
    assert.ok(from && to, 'road on both sides');
    const route = findRoute(g, from, to, 'car');
    assert.ok(route && route.length > 300, `a route across the seam (${route?.length} m)`);
    let west = false;
    let east = false;
    for (let i = 0; i < route.pts.length; i += 2) {
      if (route.pts[i]! < -8000) west = true;
      if (route.pts[i]! > -8000) east = true;
    }
    assert.ok(west && east);
    const places = await json<PlacesFile>(w, 'nav/places.json');
    const local = new StitchedWorld(readBlocks(corner.mapDir), '2608-1184');
    assert.deepEqual(places, JSON.parse(local.read(local.route('nav/places.json')!)!.toString()));
  } finally {
    w.dispose();
  }
});

test('collision continuity: the terrain of the finest tiles meets at both seams, and the road lines join there', async () => {
  const w = await openWorld('2608-1184');
  try {
    await grow(w);
    const m = w.manifest;
    const level = m.levels.length - 1;
    const tile = async (x: number, y: number) => {
      const raw = (await bytesOf(w, fill(m.terrain.files, { level, x, y })))!;
      return decodeTerrain(raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw) : raw);
    };
    // the finest tiles around the corner: x, y in -2..1 (columns west of the seam are negative); their posts on the
    // seams, leaving out those near the fixture's own data border (1 km around the corner), where the data ends
    const n = (await tile(0, 0)).n;
    const s = n + 1;
    const size = m.grid.rootSize / 2 ** level;
    const inData = (v: number) => Math.abs(v + 8000) < 950;
    let worst = 0;
    let posts = 0;
    for (const y of [-2, -1, 0, 1]) {
      const [a, b] = [await tile(-1, y), await tile(0, y)];
      for (let j = 0; j < s; j++) {
        if (!inData(-8000 + y * size + (j * size) / n)) continue;
        posts++;
        worst = Math.max(worst, Math.abs(a.heights[j * s + n]! - b.heights[j * s]!));
      }
    }
    for (const x of [-2, -1, 0, 1]) {
      const [a, b] = [await tile(x, -1), await tile(x, 0)];
      for (let i = 0; i < s; i++) {
        if (!inData(-8000 + x * size + (i * size) / n)) continue;
        posts++;
        worst = Math.max(worst, Math.abs(a.heights[n * s + i]! - b.heights[i]!));
      }
    }
    assert.ok(posts > 1500, `posts compared: ${posts}`);
    assert.ok(worst < 0.05, `terrain step at the seams: ${worst.toFixed(3)} m`);

    // the road lines of the four blocks, in the start block's frame: where a line reaches a seam another one goes on
    const ends: [number, number, number][] = [];
    for (const [x, y] of m.roadLines!.tiles) {
      const f = await json<{ lines: { points: number[] }[] }>(w, fill(m.roadLines!.files, { x, y }));
      for (const l of f.lines) {
        const p = l.points;
        ends.push([p[0]!, p[1]!, p[2]!], [p[p.length - 3]!, p[p.length - 2]!, p[p.length - 1]!]);
      }
    }
    const atSeam = ends.filter(([x, , z]) => Math.abs(x + 8000) < 0.5 || Math.abs(z + 8000) < 0.5);
    assert.ok(atSeam.length >= 2, `line ends on a seam: ${atSeam.length}`);
    for (const e of atSeam) assert.ok(ends.some((o) => o !== e && Math.hypot(o[0] - e[0], o[2] - e[2]) < 0.05 && Math.abs(o[1] - e[1]) < 0.05), `the line ending at ${e.join(', ')} goes on in the next block`);
  } finally {
    w.dispose();
  }
});

test('tunnel portals are in the start frame in every block (the same as the local server)', async () => {
  const w = await openWorld('2608-1184');
  try {
    await grow(w);
    const files = w.manifest.tunnels?.files ?? [];
    assert.equal(files.length, 4);
    const local = new StitchedWorld(readBlocks(corner.mapDir), '2608-1184');
    const portals = [];
    for (const f of files) {
      const doc = await json<{ portals: { x: number; z: number }[] }>(w, f);
      assert.deepEqual(doc, JSON.parse(local.read(local.route(f)!)!.toString()), f);
      portals.push(...doc.portals);
    }
    // every portal lies within the fixture's 2 km square around the corner
    for (const p of portals) assert.ok(Math.abs(p.x + 8000) <= 1000 && Math.abs(p.z + 8000) <= 1000, `${p.x}, ${p.z}`);
  } finally {
    w.dispose();
  }
});

test('a pinned release plays its revisions and only its blocks', async () => {
  // a second revision of 2592-1184 (one road-lines file changed), now the active one
  const block = path.join(corner.mapDir, '2592-1184');
  const old = await openWorld('2608-1184');
  await grow(old);
  const pinned = old.revisions;
  old.dispose();
  const m = JSON.parse(await readFile(path.join(block, 'manifest.json'), 'utf8')) as WorldManifest;
  const [x, y] = m.roadLines!.tiles[0]!;
  const file = path.join(block, fill(m.roadLines!.files, { x, y }));
  const before = await readFile(file, 'utf8');
  try {
    await writeFile(file, before.replace(/\}\s*$/, ', "note": "rev 2"}'));
    await publishBlocks({ mapDir: corner.mapDir, blocks: ['2592-1184'], store: createLocalStore({ dir: pubDir, secret: 't', urlPrefix: '/' }), layers: LAYERS.filter((l) => l !== 'imagery'), publicCache: true, log: () => {} });
    const catalog = JSON.parse(await readFile(path.join(pubDir, 'catalog.json'), 'utf8')) as { blocks: Record<string, { active: string; revisions: string[] }> };
    assert.notEqual(catalog.blocks['2592-1184']!.active, pinned['2592-1184']!.revision);

    const release = { '2608-1184': pinned['2608-1184']!, '2592-1184': pinned['2592-1184']! };
    const w = await openWorld('2608-1184', { release });
    try {
      await grow(w);
      assert.deepEqual(w.revisions, release, 'the pinned revisions, not the active one');
      assert.deepEqual(w.stitch.blocks.map((b) => b.id), ['2592-1184', '2608-1184'], 'blocks outside the release stay out');
      const now = await openWorld('2608-1184');
      await grow(now);
      assert.equal(now.revisions['2592-1184']!.revision, catalog.blocks['2592-1184']!.active);
      now.dispose();
    } finally {
      w.dispose();
    }
  } finally {
    await writeFile(file, before);
  }
});

test('an unavailable neighbour stays out and the edge of the world is drawn on its sides', async () => {
  const log: string[] = [];
  const w = await PublishedWorld.open({
    catalog: `${BASE}catalog.json`,
    resolve: baseUrlResolver(BASE),
    start: '2608-1184',
    fetch: folderFetch(pubDir, log, (key) => key.startsWith('indexes/2592-1200/')),
    cache: memoryContentCache(),
    records: memoryRecords(),
    runner: inlineRunner(),
    log: () => {},
  });
  try {
    await grow(w);
    const states = Object.fromEntries(w.blocks.map((b) => [b.id, b.state]));
    assert.deepEqual(states, { '2608-1184': 'open', '2592-1184': 'open', '2608-1200': 'open', '2592-1200': 'unavailable' });
    const tree = new TileTree(w.manifest);
    const pieces = edgePieces(tree);
    // the missing north-west block: its east side (x = -8000, z from -24000 to -8000) and its south side are edge
    const onSide = (p: { x0: number; x1: number; z0: number; z1: number }, x?: number, z?: number) => (x === undefined || (p.x0 === x && p.x1 === x)) && (z === undefined || (p.z0 === z && p.z1 === z));
    assert.equal(pieces.filter((p) => onSide(p, -8000) && Math.max(p.z0, p.z1) <= -8000).length, 16);
    assert.equal(pieces.filter((p) => onSide(p, undefined, -8000) && Math.max(p.x0, p.x1) <= -8000).length, 16);
    // none between open blocks
    assert.equal(pieces.filter((p) => onSide(p, -8000) && Math.min(p.z0, p.z1) >= -8000).length, 0);
    for (const p of pieces) assert.ok(p.top > p.bottom);
    // the outer edge: 3 blocks × 2 outer sides × 16 pieces, plus the 2 × 16 around the gap
    assert.equal(pieces.length, 6 * 16 + 2 * 16);
  } finally {
    w.dispose();
  }
});

test('blocks share their downloads: an object in several blocks is downloaded once, read at once or after', async () => {
  const log: string[] = [];
  const w = await openWorld('2608-1184', {}, log);
  try {
    await grow(w);
    const sources = (w as unknown as { sources: Map<string, import('./published-source.ts').PublishedSource> }).sources;
    // the same object (a land cover tile of the artificial ground) under paths of different blocks
    const byHash = new Map<string, [string, string][]>();
    for (const [id, src] of sources) for (const [file, f] of Object.entries(src.index.files)) byHash.set(f.sha256, [...(byHash.get(f.sha256) ?? []), [id, file]]);
    const [sha, paths] = [...byHash].find(([, p]) => new Set(p.map(([id]) => id)).size >= 3)!;
    const downloads = () => log.filter((k) => k.includes(sha)).length;
    const [a, b, c] = [...new Map(paths.map((p) => [p[0], p])).values()];
    const [x, y] = await Promise.all([sources.get(a![0])!.fetch(a![1]), sources.get(b![0])!.fetch(b![1])]);
    assert.deepEqual(new Uint8Array(x!), new Uint8Array(y!));
    assert.equal(downloads(), 1, 'read at once by two blocks: one download');
    await sources.get(c![0])!.fetch(c![1]);
    assert.equal(downloads(), 1, 'read after by a third block: from the cache');
  } finally {
    w.dispose();
  }
});

test('stitch jobs give the same bytes in a worker as inline, and fall back to inline when the worker fails', async () => {
  const w = await openWorld('2608-1184');
  let raw: ArrayBuffer;
  try {
    const [x, y] = w.manifest.roads!.tiles[0]!;
    raw = (await w.first.fetch(fill(w.manifest.roads!.files, { x, y })))!;
  } finally {
    w.dispose();
  }
  const want = new Uint8Array(runStitchJob({ op: 'file', shift: 'glb', bytes: raw.slice(0), dx: 16000, dz: -16000 }));
  // a worker stand-in: the job runs after a turn, its bytes moved (structured clone with transfer) both ways
  const fake = (fail = false): WorkerLike => {
    const listeners: { message: ((e: MessageEvent<StitchReply>) => void)[]; error: ((e: ErrorEvent) => void)[] } = { message: [], error: [] };
    return {
      postMessage(msg: StitchRequest, transfer: Transferable[]) {
        const copy = structuredClone(msg, { transfer });
        setTimeout(() => {
          if (fail) return listeners.error.forEach((f) => f({ message: 'boom' } as ErrorEvent));
          const bytes = runStitchJob(copy.job);
          const reply = structuredClone({ id: copy.id, bytes }, { transfer: [bytes] });
          listeners.message.forEach((f) => f({ data: reply } as MessageEvent<StitchReply>));
        }, 1);
      },
      addEventListener(type: 'message' | 'error', fn: never) {
        (listeners[type] as unknown[]).push(fn);
      },
      terminate() {},
    };
  };
  const runner = workerRunner(() => fake());
  const input = raw.slice(0);
  const got = new Uint8Array(await runner.run({ op: 'file', shift: 'glb', bytes: input, dx: 16000, dz: -16000 }));
  assert.equal(input.byteLength, 0, 'the input bytes went to the worker');
  assert.deepEqual(got, want);
  const merged = new Uint8Array(await runner.run({ op: 'merge', kind: 'places', parts: [{ dx: 0, dz: 0 }] }));
  assert.equal(JSON.parse(new TextDecoder().decode(merged)).places.length, 0);

  const notes: string[] = [];
  const broken = workerRunner(() => fake(true), (m) => notes.push(m));
  await assert.rejects(broken.run({ op: 'file', shift: 'glb', bytes: raw.slice(0), dx: 1, dz: 1 }), /stopped/);
  assert.deepEqual(new Uint8Array(await broken.run({ op: 'file', shift: 'glb', bytes: raw.slice(0), dx: 16000, dz: -16000 })), want, 'later jobs run inline');
  assert.equal(notes.length, 1);
});

test('a block whose manifest cannot be merged is left out and the world stays as it was', () => {
  const blocks = readBlocks(corner.mapDir);
  const start = blocks.find((b) => b.id === '2608-1184')!;
  const other = blocks.find((b) => b.id === '2592-1184')!;
  const s = new Stitch([start], start.id);
  const before = JSON.stringify(s.manifest);
  const broken = structuredClone(other.manifest) as Partial<WorldManifest>;
  delete broken.totals;
  assert.equal(s.add({ id: other.id, manifest: broken as WorldManifest }), false);
  assert.match(s.skippedWhy.get(other.id)!, /cannot be merged/);
  assert.equal(JSON.stringify(s.manifest), before);
  assert.deepEqual(s.blocks.map((b) => b.id), [start.id]);
  assert.ok(s.route('terrain/0/0_0.bin'));
});

test('joined blocks list every dataset of other open data by its name', () => {
  const blocks = readBlocks(corner.mapDir).slice(0, 2);
  const sources = ['Copernicus DEM GLO-30', 'OpenStreetMap buildings'].map((dataset) => ({ dataset, collection: 'open-data', dates: ['2020'], tiles: 2 }));
  const s = new Stitch(blocks.map((b) => ({ id: b.id, manifest: { ...b.manifest, sources } })), blocks[0]!.id);
  assert.deepEqual(s.manifest.sources, sources.map((x) => ({ ...x, tiles: 4 })));
});

test('without a map or address layer in the start block, tile numbers do not depend on the blocks that joined or their order', () => {
  const blocks = readBlocks(corner.mapDir);
  const start = blocks.find((b) => b.id === '2608-1184')!;
  const bare = { id: start.id, manifest: { ...start.manifest } };
  delete bare.manifest.map;
  delete bare.manifest.address;
  const [a, b] = ['2592-1184', '2592-1200'].map((id) => blocks.find((x) => x.id === id)!);
  const one = new Stitch([bare, a!], start.id);
  const two = new Stitch([bare, b!], start.id);
  two.add(a!);
  for (const key of ['map', 'address'] as const) {
    if (!start.manifest[key]) continue;
    const own = { originX: start.manifest[key].originX, originZ: start.manifest[key].originZ };
    // the start block's own grid, as if it had the layer
    assert.deepEqual({ originX: one.manifest[key]!.originX, originZ: one.manifest[key]!.originZ }, own, key);
    assert.deepEqual({ originX: two.manifest[key]!.originX, originZ: two.manifest[key]!.originZ }, own, key);
  }
});

test('a listener that comes after blocks joined hears the grown world at once', async () => {
  const w = await openWorld('2608-1184');
  try {
    await grow(w);
    const heard: WorldManifest[] = [];
    w.watch((m) => heard.push(m));
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(heard.length, 1);
    assert.equal(new TileTree(heard[0]!).roots.filter((r) => r.level === 0).length, 4);
  } finally {
    w.dispose();
  }
});

test('dispose ends the blocks being opened: openAround rejects and the index download stops', async () => {
  let aborted = false;
  const slow = folderFetch(pubDir);
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!String(input).includes('indexes/2592-1200/')) return slow(input, init);
    return new Promise<Response>((_, reject) =>
      init?.signal?.addEventListener('abort', () => {
        aborted = true;
        reject(new DOMException('aborted', 'AbortError'));
      }),
    );
  }) as typeof fetch;
  const w = await openWorld('2608-1184', { fetch: fetchImpl });
  const opening = w.openAround([{ e: CORNER.e - 300, n: CORNER.n + 300, radius: 100 }]);
  await new Promise((r) => setTimeout(r, 100));
  w.dispose();
  await assert.rejects(opening, { name: 'AbortError' });
  assert.ok(aborted, 'the index download was stopped');
  assert.ok(!w.blocks.some((b) => b.state === 'opening'));
});

test('preload: a block that could not be opened is listed as failed; with neighbours off no block joins', async () => {
  const w = await openWorld('2608-1184', { fetch: folderFetch(pubDir, [], (key) => key.startsWith('indexes/2592-1200/')) });
  try {
    const r = await w.preload([{ e: CORNER.e, n: CORNER.n, radius: 300 }], undefined, { kinds: ['terrain'] });
    assert.ok(r.files > 0);
    assert.deepEqual(r.failed.filter((f) => f.startsWith('blocks/2592-1200/ ')).length, 1, JSON.stringify(r.failed));
  } finally {
    w.dispose();
  }
  const alone = await openWorld('2608-1184', { neighbours: false });
  try {
    await alone.preload([{ e: CORNER.e, n: CORNER.n, radius: 300 }], undefined, { kinds: ['terrain'] });
    assert.deepEqual(alone.blocks.map((b) => b.id), ['2608-1184']);
  } finally {
    alone.dispose();
  }
});

test('the place overview: the whole map is searched before its blocks join, far places drop out as they join', async () => {
  const w = await openWorld('2608-1184');
  try {
    assert.ok(w.catalog?.places, 'the catalog names the overview');
    // the start block's own square and a published neighbour can be reached; a point off the map cannot
    assert.equal(w.reaches(CORNER.e + 100, CORNER.n - 100), true);
    assert.equal(w.reaches(CORNER.e - 100, CORNER.n + 100), true);
    assert.equal(w.reaches(2800000, 1100000), false);
    const overview = (await w.overviewPlaces())!;
    const keep = new Set(OVERVIEW_PLACE_KINDS.map((k) => PLACE_KINDS.indexOf(k)));
    assert.ok(overview.places.length > 0 && overview.places.every((p) => keep.has(p[1])));
    const before = new PlaceIndex(await json<PlacesFile>(w, 'nav/places.json'), overview);
    const farBefore = before.places.filter((p) => p.far);
    assert.ok(farBefore.length > 0, 'places of the blocks not joined yet');
    await grow(w);
    // in the world's frame: exactly the grown world's own places of those kinds
    const merged = await json<PlacesFile>(w, 'nav/places.json');
    const key = (p: PlacesFile['places'][number]) => `${p[0]}|${p[1]}|${p[2]}|${p[3]}`;
    assert.deepEqual(overview.places.map(key).sort(), [...new Set(merged.places.filter((p) => keep.has(p[1])).map(key))].sort());
    const after = new PlaceIndex(merged, overview);
    assert.equal(after.places.filter((p) => p.far).length, 0, 'nothing far once every block joined');
    // a far result is the same place the joined block lists
    const one = farBefore[0]!;
    assert.ok(after.search(one.name, 50).some((h) => h.kind === one.kind && h.x === one.x && h.z === one.z));
  } finally {
    w.dispose();
  }
});

test('the place overview of a pinned release: only the blocks of the release can be reached', async () => {
  const w0 = await openWorld('2608-1184');
  const revision = w0.catalog!.blocks['2608-1184']!.active!;
  w0.dispose();
  const w = await openWorld('2608-1184', { release: { '2608-1184': { revision } } });
  try {
    assert.equal(w.reaches(CORNER.e - 100, CORNER.n + 100), false);
    const o = w.first.index.origin;
    const overview = (await w.overviewPlaces())!;
    assert.ok(overview.places.length > 0);
    assert.ok(overview.places.every((p) => w.reaches(o.e0 + p[2], o.n0 - p[3])));
  } finally {
    w.dispose();
  }
});

test('a resolver that signs per block revision and refuses the overview fails only the overview, never the blocks', async () => {
  const calls: { blockless: number; mixed: number } = { blockless: 0, mixed: 0 };
  const base = baseUrlResolver(BASE);
  const strict: PublishedWorldOptions['resolve'] = async (objects, signal, o) => {
    const without = objects.filter((x) => !x.block).length;
    if (without && without < objects.length) calls.mixed++;
    if (without) {
      calls.blockless++;
      throw new Error('no block revision');
    }
    return base(objects, signal, o);
  };
  const w = await openWorld('2608-1184', { resolve: strict });
  try {
    await grow(w);
    await assert.rejects(w.overviewPlaces(), /no block revision/);
    // the blocks still load: their places and a tile of each
    const merged = await json<PlacesFile>(w, 'nav/places.json');
    assert.ok(merged.places.length > 0);
    assert.ok(calls.blockless > 0);
    assert.equal(calls.mixed, 0, 'block objects and the overview are never asked for together');
  } finally {
    w.dispose();
  }
});

test('the credits on screen: the start block alone, then also those of a joined block across the border and its survey', async () => {
  const mapDir = path.join(out, 'credits-map');
  const dir = path.join(out, 'credits-published');
  await cp(corner.mapDir, mapDir, { recursive: true });
  const file = path.join(mapDir, '2592-1200', 'manifest.json');
  const raw = JSON.parse(await readFile(file, 'utf8')) as WorldManifest;
  raw.sources.push({ dataset: 'OpenStreetMap buildings', collection: 'open-data', dates: ['2026'], tiles: 1 }, { dataset: 'OpenStreetMap and ESA WorldCover', collection: 'open-data', dates: ['2026'], tiles: 1 });
  raw.survey = { roads: [{ canton: 'TI', date: '2026-01-02' }] };
  raw.attribution = withSurveyCredits(currentCredits(`${raw.attribution}; ${OSM_CREDIT}; ESA WorldCover 2021 © ESA WorldCover project (CC BY 4.0)`), raw.survey);
  // the file with OpenStreetMap data it was built from, which is published with it
  const swisstopoDir = path.join(out, 'credits-data');
  const source = 'ch.swisstopo.swisstlm3d/osm_0123456789ab.gpkg.zip';
  await mkdir(path.dirname(path.join(swisstopoDir, source)), { recursive: true });
  await writeFile(path.join(swisstopoDir, source), 'roads');
  const record = [{ path: source, sha256: createHash('sha256').update('roads').digest('hex'), size: 5 }];
  raw.osmFiles = Object.fromEntries(['terrain', 'ground', 'buildings', 'buildingsFar', 'roads', 'roadLines', 'map', 'tunnels'].map((l) => [l, record]));
  await writeFile(file, JSON.stringify(raw));
  // an older block names no credit: its index does, and it opens
  for (const id of ['2608-1184', '2608-1200']) {
    const old = path.join(mapDir, id, 'manifest.json');
    const { attribution: _, ...rest } = JSON.parse(await readFile(old, 'utf8')) as WorldManifest;
    await writeFile(old, JSON.stringify(rest));
  }
  await publishBlocks({ mapDir, blocks: corner.blocks, swisstopoDir, store: createLocalStore({ dir, secret: 't', urlPrefix: '/' }), publicCache: true, log: () => {} });
  const w = await openWorld('2608-1184', { fetch: folderFetch(dir) });
  try {
    const own = w.credits;
    assert.equal(own.attribution, '© swisstopo');
    await grow(w);
    assert.equal(w.stitch.blocks.length, 4);
    const all = w.credits;
    for (const credit of [own.attribution, OSM_CREDIT, 'Canton Ticino (misurazione ufficiale, 2026-01-02']) assert.ok(all.attribution.includes(credit), credit);
    for (const page of [...own.terms, 'https://www.openstreetmap.org/copyright']) assert.ok(all.terms.includes(page), page);
    assert.ok(all.terms.some((t) => t.includes('ti.ch')));
    assert.equal(all.licences?.[0]?.licence, 'ODbL-1.0');
    assert.deepEqual(all.licences[0].data?.map((d) => d.name), ['osm_0123456789ab.gpkg.zip']);
    // the manifest says the same, for a world whose source knows no credits
    assert.equal(w.stitch.manifest.attribution, all.attribution);
  } finally {
    w.dispose();
  }
});

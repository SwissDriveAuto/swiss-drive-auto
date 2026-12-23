import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { readGlbInfo, writeGlb } from '../tools/house/gltf.ts';
import { Mesh } from '../tools/house/mesh.ts';
import type { NavGraphFile } from '../tools/map/world/nav-format.ts';
import type { WorldManifest } from '../tools/map/world/types.ts';
import { match, mergeGraphs, readBlocks, shiftGlb, StitchedWorld } from './stitch.ts';

// two fictional blocks on the neutral 16 km grid point 2592-1200, the second south of the first
function blockManifest(e: number, n: number): WorldManifest {
  return {
    format: 'yourmap-world',
    version: 2,
    generator: 'test',
    created: '2026-01-01T00:00:00Z',
    origin: { e0: e + 8000, n0: n + 8000 },
    crs: { horizontal: 'EPSG:2056', vertical: 'LN02', frame: 'test' },
    area: { minX: -8000, maxX: 8000, minZ: -8000, maxZ: 8000 },
    grid: { originE: e, originN: n + 16000, rootSize: 16000, cols: 1, rows: 1, levels: 2 },
    levels: [],
    posts: 4,
    terrain: { files: 'terrain/{level}/{x}_{y}.bin', tiles: [[0, 0, 0, 1, 2, 0], [1, 1, 1, 1, 2, 0]] },
    buildings: { level: 1, files: 'buildings/{x}_{y}.glb', tiles: [[1, 1, 0, 1, 1, 10]] },
    roadLines: { level: 1, files: 'roads/lines/{x}_{y}.json', tiles: [[0, 1, 0, 1, 1, 1]] },
    address: { files: 'nav/address/{x}_{y}.json', size: 8000, originX: -8000, originZ: -8000, tiles: [[0, 0], [1, 1]], counts: { addresses: 1, roads: 0, exits: 0, localities: 0 } },
    map: { originX: -8000, originZ: -8000, levels: [], graph: 'nav/graph.json', places: 'nav/places.json', ...(n === 1184000 ? { border: ['nav/border.json'] } : {}), counts: { nodes: 0, edges: 0, places: {} } },
    tunnels: { files: ['roads/tunnels.json'], portals: 1, lines: 1, length: 100 },
    ...(n === 1184000 ? { rails: { files: ['rails/rails.json'], paths: 2, length: 900, tunnel: 100, stations: 1 } } : {}),
    totals: { terrainTiles: 2, terrainTriangles: 1, buildings: 1, buildingTriangles: 10, roadTriangles: 0, textureBytes: 0, bytes: 100 },
    progress: [{ level: 0, planned: 1, built: 1 }],
    sources: [{ dataset: 'swissALTI3D', collection: 'c', dates: [e === 2592000 ? '2022' : '2024'], tiles: 1 }],
    attribution: '© swisstopo',
  };
}

async function fixture(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'vt-stitch-'));
  for (const [id, n] of [['2592-1200', 1200000], ['2592-1184', 1184000]] as const) {
    const d = path.join(dir, id);
    await mkdir(path.join(d, 'terrain', '1'), { recursive: true });
    await mkdir(path.join(d, 'buildings'), { recursive: true });
    await mkdir(path.join(d, 'roads', 'lines'), { recursive: true });
    await mkdir(path.join(d, 'nav', 'address'), { recursive: true });
    await writeFile(path.join(d, 'block.json'), '{}');
    await writeFile(path.join(d, 'manifest.json'), JSON.stringify(blockManifest(2592000, n)));
    await writeFile(path.join(d, 'terrain', '1', '1_1.bin'), id);
    const mb = new Mesh();
    mb.triangle([1, 2, 3], [7, 5, 6], [4, 8, 9], [0, 1, 0]);
    await writeFile(path.join(d, 'buildings', '1_1.glb'), writeGlb([{ name: 'b', mesh: mb, extras: { groups: [{ min: [1, 2, 3], max: [7, 8, 9] }] } }]));
    await writeFile(path.join(d, 'roads', 'lines', '0_1.json'), JSON.stringify({ format: 'yourmap-road-lines', version: 1, lines: [{ points: [10, 500, 20] }], junctions: [] }));
    await writeFile(path.join(d, 'nav', 'address', '1_1.json'), JSON.stringify({ x0: 0, z0: 0 }));
    await writeFile(path.join(d, 'nav', 'border.json'), JSON.stringify({ x0: -8000, z0: -8000 }));
    await writeFile(path.join(d, 'roads', 'tunnels.json'), JSON.stringify({ portals: [{ x: 1, z: 2, openings: [[1, 2, 0, 1]] }] }));
  }
  await mkdir(path.join(dir, '2592-1184', 'rails'));
  await writeFile(path.join(dir, '2592-1184', 'rails', 'rails.json'), JSON.stringify({ x0: -8000, z0: -8000, paths: [], stations: [] }));
  await mkdir(path.join(dir, 'notes'));
  return dir;
}

test('match reads level, set, x and y out of a file pattern', () => {
  assert.deepEqual(match('terrain/{level}/{x}_{y}.bin', 'terrain/3/-2_17.bin'), { level: 3, x: -2, y: 17 });
  assert.deepEqual(match('imagery/{set}/{level}/{x}_{y}.jpg', 'imagery/low/2/1_0.jpg'), { set: 'low', level: 2, x: 1, y: 0 });
  assert.equal(match('roads/{x}_{y}.glb', 'roads/lines/1_0.json'), undefined);
});

test('two blocks become one world in the start block frame, and files are routed and shifted', async () => {
  const dir = await fixture();
  try {
    const blocks = readBlocks(dir);
    assert.deepEqual(blocks.map((b) => b.id), ['2592-1184', '2592-1200']);
    const w = new StitchedWorld(blocks, '2592-1200');
    const m = w.manifest;
    assert.deepEqual(w.blocks, [{ id: '2592-1184', col: 0, row: 1 }, { id: '2592-1200', col: 0, row: 0 }]);
    assert.deepEqual([m.grid.cols, m.grid.rows, m.grid.x0, m.grid.y0], [1, 2, 0, 0]);
    assert.deepEqual(m.area, { minX: -8000, maxX: 8000, minZ: -8000, maxZ: 24000 });
    assert.deepEqual(m.terrain.tiles.map((t) => t.slice(0, 3)), [[0, 0, 1], [1, 1, 3], [0, 0, 0], [1, 1, 1]]);
    assert.deepEqual(m.buildings!.tiles.map((t) => t.slice(0, 2)), [[1, 3], [1, 1]]);
    assert.deepEqual(m.address!.tiles, [[0, 2], [1, 3], [0, 0], [1, 1]]);
    assert.deepEqual(m.sources[0]!.dates, ['2022']);
    assert.equal(m.sources[0]!.tiles, 2);
    assert.deepEqual(m.tunnels!.files, ['blocks/2592-1184/roads/tunnels.json', 'blocks/2592-1200/roads/tunnels.json']);

    const read = (rel: string) => {
      const r = w.route(rel);
      return r && w.read(r);
    };
    assert.equal(read('terrain/1/1_3.bin')!.toString(), '2592-1184');
    assert.equal(read('terrain/1/1_1.bin')!.toString(), '2592-1200');
    assert.equal(read('terrain/1/0_5.bin'), undefined, 'no block there');
    // the southern block is 16 km further south: z + 16000
    assert.deepEqual(JSON.parse(read('roads/lines/0_3.json')!.toString()).lines[0].points, [10, 500, 16020]);
    assert.deepEqual(JSON.parse(read('nav/address/1_3.json')!.toString()), { x0: 0, z0: 16000 });
    // the rails of the one block that has the layer
    assert.deepEqual(m.rails, { files: ['blocks/2592-1184/rails/rails.json'], paths: 2, length: 900, tunnel: 100, stations: 1 });
    assert.deepEqual(JSON.parse(read('blocks/2592-1184/rails/rails.json')!.toString()), { x0: -8000, z0: 8000, paths: [], stations: [] });
    assert.deepEqual(JSON.parse(read('blocks/2592-1184/roads/tunnels.json')!.toString()).portals[0], { x: 1, z: 16002, openings: [[1, 16002, 0, 1]] });
    // the border comes from the block that has it
    assert.deepEqual(m.map!.border, ['blocks/2592-1184/nav/border.json']);
    assert.deepEqual(JSON.parse(read(m.map!.border![0]!)!.toString()), { x0: -8000, z0: 8000 });
    const glb = read('buildings/1_3.glb')!;
    const info = readGlbInfo(glb);
    assert.deepEqual([info.min, info.max], [[1, 2, 16003], [7, 8, 16009]]);
    assert.deepEqual(readGlbInfo(read('buildings/1_1.glb')!).min, [1, 2, 3], 'the start block is not shifted');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('blocks built before the rename (old format id) are stitched into a world with the new id', async () => {
  const dir = await fixture();
  try {
    const blocks = readBlocks(dir);
    for (const b of blocks) (b.manifest as { format: string }).format = 'village-twin-world';
    assert.equal(new StitchedWorld(blocks, '2592-1200').manifest.format, 'yourmap-world');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a block on another grid is left out', async () => {
  const dir = await fixture();
  try {
    const blocks = readBlocks(dir);
    blocks[0]!.manifest.grid.levels = 3;
    const w = new StitchedWorld(blocks, '2592-1200');
    assert.deepEqual(w.skipped, ['2592-1184']);
    assert.equal(w.manifest.terrain.tiles.length, 2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a block in another coordinate system is left out, even on the same grid', async () => {
  const dir = await fixture();
  try {
    const blocks = readBlocks(dir);
    const local = (lon0: number): WorldManifest['crs'] => ({ horizontal: 'local', vertical: 'EGM2008', frame: 'test', projection: { kind: 'tmerc', lat0: 40, lon0, e0: 5_500_000, n0: 5_200_000 } });
    blocks[1]!.manifest.crs = local(-30);
    assert.deepEqual(new StitchedWorld(blocks, '2592-1200').skipped, ['2592-1184']);
    // two blocks of one local frame still join
    blocks[0]!.manifest.crs = local(-30);
    assert.deepEqual(new StitchedWorld(blocks, '2592-1200').skipped, []);
    blocks[0]!.manifest.crs = local(-31);
    assert.deepEqual(new StitchedWorld(blocks, '2592-1200').skipped, ['2592-1184']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('shiftGlb moves positions and keeps the GLB readable', () => {
  const mb = new Mesh();
  mb.triangle([0, 0, 0], [1, 0, 0], [0, 0, 1], [0, 1, 0]);
  const moved = shiftGlb(writeGlb([{ name: 'x', mesh: mb }]), 100, -50);
  assert.deepEqual(readGlbInfo(moved).min, [100, 0, -50]);
  assert.equal(moved.byteLength % 4, 0);
});

test('mergeGraphs joins nodes at the same point and keeps a shared edge once', () => {
  // block A: nodes (0,0)-(10,0); block B (shifted 1 m east): nodes (-10,0)-(0,0), i.e. world (0,0)-(10,0) again plus an edge on
  const a: NavGraphFile = { format: 'yourmap-nav', version: 1, nodes: [0, 0, 10, 0], edges: [0, 1, 3, 1, 0, 10], counts: [2], geom: [0, 0, 5, 10, 0, 0], names: ['Main'] };
  const b: NavGraphFile = { format: 'yourmap-nav', version: 1, nodes: [-10, 0, 0, 0, 20, 0], edges: [0, 1, 3, 1, 0, 10, 1, 2, 3, 1, -1, 20], counts: [2, 2], geom: [-10, 0, 5, 10, 0, 0, 0, 0, 5, 20, 0, 0], names: ['Main'] };
  const g = mergeGraphs([{ graph: a, dx: 0, dz: 0 }, { graph: b, dx: 1, dz: 0 }]);
  assert.deepEqual(g.nodes, [0, 0, 10, 0, 30, 0]);
  assert.equal(g.counts.length, 2, 'the shared edge once, the new one added');
  assert.deepEqual(g.edges.slice(6), [1, 2, 3, 1, -1, 20]);
  assert.deepEqual(g.names, ['Main']);
});

test('the race build of a stitched world has the entry of every block that has one', () => {
  const entry = (id: string, roads: string) => ({ id, area: { minE: 0, minN: 0, maxE: 1, maxN: 1 }, groups: { roads } });
  const of = (n: number, roads?: string) => ({ id: `2592-${n / 1000}`, dir: '/nonexistent', manifest: { ...blockManifest(2592000, n), ...(roads ? { raceBuild: [entry(`2592-${n / 1000}`, roads)] } : {}) } });
  assert.deepEqual(new StitchedWorld([of(1184000, 'aaaa0001'), of(1200000, 'bbbb0001')], '2592-1200').manifest.raceBuild, [entry('2592-1184', 'aaaa0001'), entry('2592-1200', 'bbbb0001')]);
  // the start block has one, the other not: only the start block's, once
  assert.deepEqual(new StitchedWorld([of(1184000), of(1200000, 'bbbb0001')], '2592-1200').manifest.raceBuild, [entry('2592-1200', 'bbbb0001')]);
  assert.equal('raceBuild' in new StitchedWorld([of(1184000), of(1200000)], '2592-1200').manifest, false);
});

test('the credits and the survey record of a stitched world are those of every block', () => {
  const block = (n: number, more: Partial<WorldManifest>) => ({ id: `2592-${n / 1000}`, dir: '/nonexistent', manifest: { ...blockManifest(2592000, n), ...more } });
  const notice = 'Heights © Someone; all rights reserved';
  const a = block(1184000, { attribution: `© swisstopo; ${notice}; Survey A 2026-01-01`, survey: { roads: [{ canton: 'TI', date: '2026-01-01' }] } });
  const b = block(1200000, { attribution: '© swisstopo; Survey B 2026-01-02', survey: { ground: [{ canton: 'ZH', date: '2026-01-02' }], roads: [{ canton: 'GE', date: '2026-01-02' }, { canton: 'TI', date: '2026-01-01' }] } });
  const m = new StitchedWorld([a, b], '2592-1200').manifest;
  assert.equal(m.attribution, `© swisstopo; ${notice}; Survey A 2026-01-01; Survey B 2026-01-02`);
  assert.deepEqual(m.survey, { ground: [{ canton: 'ZH', date: '2026-01-02' }], roads: [{ canton: 'GE', date: '2026-01-02' }, { canton: 'TI', date: '2026-01-01' }] });
  assert.equal('survey' in new StitchedWorld([block(1184000, {}), block(1200000, {})], '2592-1200').manifest, false);
});

test('the street objects of a joined block move with it, and the dates of OpenStreetMap are those of every block', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'vt-stitch-'));
  try {
    const objects = { level: 1, files: 'objects/{x}_{y}.json', tiles: [[1, 0, 0, 0, 2, 0]] } as WorldManifest['objects'];
    const block = async (n: number, more: Partial<WorldManifest>) => {
      const b = { id: `2592-${n / 1000}`, dir: path.join(dir, String(n)), manifest: { ...blockManifest(2592000, n), ...more } };
      await mkdir(path.join(b.dir, 'objects'), { recursive: true });
      await writeFile(path.join(b.dir, 'objects', '1_0.json'), JSON.stringify({ format: 'yourmap-objects', version: 1, objects: [{ kind: 'crossing', osm: 'n1', x: 100.1, z: 20.2, heading: 0.5 }, { kind: 'street-lamp', x: -3.35, z: -7999.99 }] }));
      return b;
    };
    const south = await block(1184000, { objects, osm: { objects: ['2026-02-03'] } });
    const north = await block(1200000, { objects, osm: { objects: ['2026-02-01', '2026-02-03'] } });
    const w = new StitchedWorld([south, north], '2592-1200');
    assert.deepEqual(w.manifest.objects!.tiles.map((t) => t.slice(0, 2)), [[1, 2], [1, 0]]);
    assert.deepEqual(w.manifest.osm, { objects: ['2026-02-01', '2026-02-03'] });
    const read = (rel: string) => (JSON.parse(w.read(w.route(rel)!)!.toString()) as { objects: unknown[] }).objects;
    assert.deepEqual(read('objects/1_2.json'), [{ kind: 'crossing', osm: 'n1', x: 100.1, z: 16020.2, heading: 0.5 }, { kind: 'street-lamp', x: -3.35, z: 8000.01 }]);
    assert.deepEqual(read('objects/1_0.json')[0], { kind: 'crossing', osm: 'n1', x: 100.1, z: 20.2, heading: 0.5 });
    // beside a block of an earlier build, without the layer
    const mixed = new StitchedWorld([await block(1184000, {}), north], '2592-1200').manifest;
    assert.deepEqual([mixed.objects!.tiles.length, mixed.osm], [1, { objects: ['2026-02-01', '2026-02-03'] }]);
    const none = new StitchedWorld([await block(1184000, {}), await block(1200000, {})], '2592-1200').manifest;
    assert.deepEqual(['objects' in none, 'osm' in none], [false, false]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

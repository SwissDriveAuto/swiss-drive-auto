/** Choosing, loading and unloading world tiles, on a synthetic package at fictional coordinates. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import { childrenOf, tileId } from '../../tools/map/world/quadtree.ts';
import { TILE_FLAG_GROUND, TILE_FLAG_IMAGERY_HIGH, TILE_FLAG_IMAGERY_LOW, TILE_FLAG_REFINABLE, WORLD_FORMAT, type WorldManifest, type WorldTerrainTile } from '../../tools/map/world/types.ts';
import { imageryOwner, layerTiles, planUnload, selectLayer, selectTerrain, terrainPositionBytes, textureBytes, TileTree, type Selection, type SelectOptions, type View } from './tiles.ts';
import { checkWorld, HeightField, isWorldManifest, thinLevel } from './world-package.ts';
import { CompositeWorld } from './world.ts';

const E = 2600000;
const N = 1200000;

/** A 2 km root over (E, N)–(E + 2000, N + 2000), three levels, origin at its centre; `missing` leaves are not built. */
function manifest(missing: string[] = []): WorldManifest {
  const tiles: WorldTerrainTile[] = [];
  const add = (level: number, x: number, y: number) => {
    const t = { level, x, y };
    let flags = 0;
    if (level < 2) {
      const kids = childrenOf(t).filter((c) => !missing.includes(tileId(c)));
      kids.forEach((c) => (flags |= 1 << ((c.x & 1) + 2 * (c.y & 1))));
      if (kids.length === 4) flags |= TILE_FLAG_REFINABLE;
    }
    if (!missing.includes(tileId(t))) tiles.push([level, x, y, 400, 420, flags]);
    if (level < 2) for (const c of childrenOf(t)) add(c.level, c.x, c.y);
  };
  add(0, 0, 0);
  const level = (l: number) => ({ level: l, size: 2000 / 2 ** l, spacing: 2000 / 2 ** l / 100, texture: 1024, metresPerPixel: 2000 / 2 ** l / 1024, geometricError: 1, roadsFitted: l >= 2 });
  return {
    format: WORLD_FORMAT,
    version: 1,
    generator: 'test',
    created: '2020-01-01T00:00:00Z',
    origin: { e0: E + 1000, n0: N + 1000 },
    crs: { horizontal: 'EPSG:2056', vertical: 'LN02', frame: '' },
    area: { minX: -1000, maxX: 1000, minZ: -1000, maxZ: 1000 },
    grid: { originE: E, originN: N + 2000, rootSize: 2000, cols: 1, rows: 1, levels: 3 },
    levels: [0, 1, 2].map(level),
    posts: 100,
    terrain: { files: 'terrain/{level}/{x}_{y}.glb', tiles },
    buildings: { level: 1, files: 'buildings/{x}_{y}.glb', tiles: [[0, 0, 400, 430, 10, 1000], [1, 0, 400, 430, 10, 1000], [0, 1, 400, 430, 10, 1000], [1, 1, 400, 430, 10, 1000]] },
    totals: { terrainTiles: tiles.length, terrainTriangles: 0, buildings: 40, buildingTriangles: 4000, roadTriangles: 0, textureBytes: 0, bytes: 0 },
    progress: [],
    sources: [],
    attribution: '© test',
  };
}

const opts: SelectOptions = { tau: 2, hysteresis: 1.25, outOfView: 4, budgetBytes: 1e12 };
const all = () => true;
/** Camera `h` m above the centre of the root (texel 0.49 m at level 1, 0.24 m at level 2), 1000 px focal length. */
const above = (h: number, x = 0, z = 0) => ({ x, y: 420 + h, z, focal: 1000 });

describe('world tiles: terrain level selection', () => {
  const tree = new TileTree(manifest());

  it('builds the tree from the manifest', () => {
    assert.equal(tree.roots.length, 1);
    assert.equal(tree.byId.size, 21);
    assert.equal(tree.roots[0]!.children.length, 4);
    assert.ok(tree.roots[0]!.refinable);
    assert.equal(tree.finestAt(-900, -900)!.id, '2/0_0');
    assert.equal(tree.finestAt(-900, -900, 1)!.id, '1/0_0');
    assert.equal(tree.finestAt(5000, 0), undefined);
  });

  it('refines by screen-space error: finer near the camera, coarse far away', () => {
    // high above: one root pixel (1.95 m) covers 1000 · 1.95 / 4000 < 2 px
    assert.deepEqual(selectTerrain(tree, [above(4000)], opts, all).display.map((t) => t.id), ['0/0_0']);
    // low: the leaves under the camera, coarser ones around
    const low = selectTerrain(tree, [above(30, -800, -800)], opts, all).display;
    assert.ok(low.some((t) => t.id === '2/0_0'));
    assert.ok(low.some((t) => t.level === 1), 'far tiles stay coarse');
    // the cover has no overlaps and no holes: its area equals the root's
    const area = low.reduce((s, t) => s + (t.box.maxX - t.box.minX) * (t.box.maxZ - t.box.minZ), 0);
    assert.equal(area, 2000 * 2000);
  });

  it('keeps a refined tile refined within the hysteresis band', () => {
    // root texel 1.95 m: refined below 1000 · 1.95 / 2 = 977 m, merged again only above 977 · 1.25
    const at = (h: number, prev?: ReadonlySet<string>) => selectTerrain(tree, [above(h)], opts, all, prev);
    const first = at(900);
    assert.ok(first.refined.has('0/0_0'));
    assert.ok(at(1100, first.refined).refined.has('0/0_0'), 'still refined in the band');
    assert.ok(!at(1100).refined.has('0/0_0'), 'without the history it would merge');
    assert.ok(!at(1300, first.refined).refined.has('0/0_0'), 'merged beyond the band');
  });

  it('refines less out of view', () => {
    const o = { ...opts, tau: 1 };
    const inView = selectTerrain(tree, [{ ...above(150, -800, -800), inView: () => true }], o, all);
    const outOfView = selectTerrain(tree, [{ ...above(150, -800, -800), inView: () => false }], o, all);
    assert.ok(outOfView.want.length < inView.want.length);
  });

  it('forces the levels fitted to the roads near the camera', () => {
    const sel = selectTerrain(tree, [above(3000, -800, -800)], { ...opts, minRefine: { level: 2, distance: 100 } }, all);
    assert.ok(sel.display.some((t) => t.id === '2/0_0'));
  });
});

describe('world tiles: no holes', () => {
  const tree = new TileTree(manifest());

  it('draws a tile until all its children are ready, and loads coarse tiles first', () => {
    const ready = new Set(['0/0_0', '1/0_0', '1/1_0', '1/0_1']);
    const sel = selectTerrain(tree, [above(30, -800, -800)], opts, (id) => ready.has(id));
    // 1/1_1 is not ready: the root stands in for all four children
    assert.deepEqual(sel.display.map((t) => t.id), ['0/0_0']);
    assert.equal(sel.want[0]!.id, '0/0_0');
    assert.ok(sel.want.findIndex((t) => t.level === 1) < sel.want.findIndex((t) => t.level === 2));
    ready.add('1/1_1');
    const next = selectTerrain(tree, [above(30, -800, -800)], opts, (id) => ready.has(id));
    assert.ok(next.display.every((t) => t.level === 1), 'the level-1 tiles now; the leaves are not ready yet');
  });

  it('never refines a tile whose children were not all built', () => {
    const partial = new TileTree(manifest(['2/0_0']));
    assert.equal(partial.byId.get('1/0_0')!.refinable, false);
    const sel = selectTerrain(partial, [above(30, -800, -800)], opts, all);
    assert.ok(sel.display.some((t) => t.id === '1/0_0'));
    assert.ok(!sel.want.some((t) => t.parent?.id === '1/0_0'));
  });

  it('loadableAt stops where the selection stops: under a tile that is not refinable', () => {
    const partial = new TileTree(manifest(['2/0_0']));
    // a point in the built child 2/1_0 of 1/0_0: built, but never selected
    const child = partial.byId.get('2/1_0')!;
    const x = (child.box.minX + child.box.maxX) / 2;
    const z = (child.box.minZ + child.box.maxZ) / 2;
    assert.equal(partial.finestAt(x, z)!.id, '2/1_0');
    assert.equal(partial.loadableAt(x, z)!.id, '1/0_0');
    assert.equal(partial.loadableAt(x, z, 0)!.id, '0/0_0');
    const full = new TileTree(manifest());
    assert.equal(full.loadableAt(x, z)!.id, '2/1_0');
  });

  it('draws nothing where no ancestor is ready (the caller keeps the roots loaded)', () => {
    assert.deepEqual(selectTerrain(tree, [above(30)], opts, () => false).display, []);
  });
});

/** A root of 16 km with tiles down to 500 m. */
function large(): WorldManifest {
  const tiles: WorldTerrainTile[] = [];
  const last = 5;
  for (let level = 0; level <= last; level++) for (let y = 0; y < 2 ** level; y++) for (let x = 0; x < 2 ** level; x++) tiles.push([level, x, y, 400, 420, level < last ? 15 | TILE_FLAG_REFINABLE : 0]);
  const levels = Array.from({ length: last + 1 }, (_, l) => ({ level: l, size: 16000 / 2 ** l, spacing: 160 / 2 ** l, texture: 1024, metresPerPixel: 16000 / 2 ** l / 1024, geometricError: 1, roadsFitted: l >= 3 }));
  return { ...manifest(), origin: { e0: E + 8000, n0: N + 8000 }, grid: { originE: E, originN: N + 16000, rootSize: 16000, cols: 1, rows: 1, levels: last + 1 }, levels, terrain: { files: 'terrain/{level}/{x}_{y}.glb', tiles } };
}

describe('world tiles: several views', () => {
  const tree = new TileTree(large());
  const o: SelectOptions = { tau: 1.5, hysteresis: 1.2, outOfView: 4, minRefine: { level: 3, distance: 1500 }, budgetBytes: 1200e6, horizon: 45000 };
  /** A view that looks along `yaw`, half of the plane before it. */
  const at = (x: number, z: number, h = 3, yaw = 0): View => ({ x, y: 420 + h, z, focal: 500, inView: (b) => (b.minX + b.maxX - 2 * x) * Math.sin(yaw) + (b.minZ + b.maxZ - 2 * z) * Math.cos(yaw) > -(b.maxX - b.minX) * 1.5 });
  const ids = (s: Selection) => ({ display: s.display.map((t) => t.id), want: s.want.map((t) => t.id), refined: [...s.refined], tau: s.tau, bytes: s.bytes });
  const bytes = (s: Selection) => s.want.reduce((sum, t) => sum + t.bytes, 0);
  /** Every point of the root is under exactly one tile. */
  const covers = (s: Selection): void => {
    const shown = new Set(s.display);
    assert.equal(shown.size, s.display.length);
    assert.equal(s.display.reduce((a, t) => a + (t.box.maxX - t.box.minX) ** 2, 0), 16000 ** 2);
    for (const t of s.display) for (let p = t.parent; p; p = p.parent) assert.ok(!shown.has(p), `${p.id} lies under ${t.id}`);
  };

  it('chooses for one view what it chose before there could be several', () => {
    const hash = createHash('sha256');
    const ready = new Set<string>();
    const arriving: string[][] = [];
    let previous: ReadonlySet<string> = new Set();
    for (let i = 0; i < 600; i++) {
      // a drive, a flight, turning on the spot, back and forth over the same line, and a jump between each of them
      const s = Math.sin(i / 7);
      const view = i < 150 ? at(-5000 + i * 2, 100, 3, 1) : i < 300 ? at(-4000 + (i - 150) * 40, -3000, 300, 2) : i < 400 ? at(6000, 6000, 3, i / 10) : at(1000 + 400 * s, 2000, 500 + 300 * s, 1);
      // the budget is small for a while; what is wanted arrives five frames later
      const sel = selectTerrain(tree, [view], { ...o, budgetBytes: i % 200 < 150 ? o.budgetBytes : 100e6 }, (id) => ready.has(id), previous);
      previous = sel.refined;
      arriving.push(sel.want.filter((t) => !ready.has(t.id)).slice(0, 6).map((t) => t.id));
      for (const id of arriving[i - 5] ?? []) ready.add(id);
      hash.update(JSON.stringify(ids(sel)));
    }
    // recorded with the code for one view (its `selectTerrain` took the view itself)
    assert.equal(hash.digest('hex').slice(0, 16), '67b51913dde3e4c3');
  });

  it('covers the ground once for two views, each as fine as alone', () => {
    const [a, b] = [at(-2500, 0), at(2500, 300, 40, 2)];
    const both = selectTerrain(tree, [a, b], o, all);
    covers(both);
    for (const v of [a, b]) for (const t of selectTerrain(tree, [v], o, all).refined) assert.ok(both.refined.has(t), t);
    // also while only a part is there
    const some = selectTerrain(tree, [a, b], o, (id) => id.length % 2 === 1 || id.startsWith('0') || id.startsWith('1'));
    covers(some);
  });

  it('chooses the same for two views at one place as for one, and it does not matter who is first', () => {
    const [a, b] = [at(-2500, 0), at(2500, 300, 40, 2)];
    assert.deepEqual(ids(selectTerrain(tree, [a, a], o, all)), ids(selectTerrain(tree, [a], o, all)));
    assert.deepEqual(ids(selectTerrain(tree, [a, b], o, all)), ids(selectTerrain(tree, [b, a], o, all)));
  });

  it('keeps the tiles round one view as they are when another one joins and leaves', () => {
    const [a, b] = [at(-2500, 0), at(2500, 0)];
    const near = (s: Selection) => s.display.filter((t) => t.box.maxX <= 0).map((t) => t.id);
    let previous: ReadonlySet<string> = new Set();
    let shown: string[] | undefined;
    for (const views of [[a], [a, b], [a, b], [a], [b, a], [a]]) {
      const sel = selectTerrain(tree, views, o, all, previous);
      previous = sel.refined;
      const now = near(sel);
      // (what the second one needs on this side may be finer, never coarser)
      if (views.length === 1) assert.deepEqual(now, (shown ??= now));
      for (const t of selectTerrain(tree, [a], o, all).refined) assert.ok(sel.refined.has(t), t);
    }
  });

  it('stays inside the budget with two views 5 km apart', () => {
    const two = [at(-2500, 0), at(2500, 0)];
    const free = selectTerrain(tree, two, o, all);
    assert.ok(bytes(free) <= o.budgetBytes);
    assert.equal(free.tau, o.tau, 'no detail is lost');
    const tight = selectTerrain(tree, two, { ...o, budgetBytes: bytes(free) * 0.85 }, all);
    assert.ok(bytes(tight) <= bytes(free) * 0.85 && tight.tau > o.tau);
    covers(tight);
  });

  it('loads first what is urgent for either view', () => {
    const want = selectTerrain(tree, [at(-2500, 0), at(2500, 0)], o, all).want.filter((t) => t.level === 5).slice(0, 4);
    assert.ok(want.some((t) => t.box.maxX < 0) && want.some((t) => t.box.minX > 0));
  });

  it('takes the nearest point for the layers', () => {
    const m = manifest();
    const tiles = layerTiles(m, m.buildings);
    const [p, q] = [{ x: -500, y: 420, z: -500 }, { x: 400, y: 420, z: 500 }];
    assert.deepEqual(selectLayer(tiles, [p, q], 100, 1.5, () => false).map((t) => t.id).sort(), ['0_0', '1_1']);
    assert.deepEqual(selectLayer(tiles, [], 100, 1.5, () => false), []);
  });
});

describe('world tiles: budgets', () => {
  const tree = new TileTree(manifest());

  it('raises the error threshold until the wanted tiles fit the budget', () => {
    const free = selectTerrain(tree, [above(300, -800, -800)], opts, all);
    const bytes = (s: typeof free) => s.want.reduce((t, n) => t + n.bytes, 0);
    const budget = bytes(free) / 2;
    const tight = selectTerrain(tree, [above(300, -800, -800)], { ...opts, budgetBytes: budget }, all);
    assert.ok(bytes(tight) <= budget);
    assert.ok(tight.tau > opts.tau);
    assert.ok(tight.display.length > 0);
  });

  it('estimates a tile texture with mipmaps', () => {
    assert.equal(textureBytes(1024), Math.round((1024 * 1024 * 4 * 4) / 3));
  });

  it('unloads the least recently used tiles first, the farthest among equals, never the kept ones', () => {
    const loaded = [
      { id: 'a', bytes: 10, lastUsed: 5, distance: 100 },
      { id: 'b', bytes: 10, lastUsed: 1, distance: 50 },
      { id: 'c', bytes: 10, lastUsed: 1, distance: 900 },
      { id: 'd', bytes: 10, lastUsed: 0, distance: 10 },
    ];
    assert.deepEqual(planUnload(loaded, new Set(), 40), []);
    assert.deepEqual(planUnload(loaded, new Set(), 25), ['d', 'c']);
    assert.deepEqual(planUnload(loaded, new Set(['d']), 25), ['c', 'b']);
    assert.deepEqual(planUnload(loaded, new Set(['a', 'b', 'c', 'd']), 5), [], 'kept tiles stay over budget');
  });

  it('chooses layer tiles by distance with hysteresis', () => {
    const m = manifest();
    const tiles = layerTiles(m, m.buildings);
    assert.equal(tiles.length, 4);
    assert.deepEqual(tiles[0]!.box, { minX: -1000, maxX: 0, minZ: -1000, maxZ: 0, minY: 400, maxY: 430 });
    const p = { x: -500, y: 420, z: -500 };
    assert.deepEqual(selectLayer(tiles, [p], 100, 1.5, () => false).map((t) => t.id), ['0_0']);
    // 600 m from the next two tiles, 849 m from the diagonal one: loaded tiles stay within 1.5 × 550 m
    const q = { x: -600, y: 420, z: -600 };
    assert.deepEqual(selectLayer(tiles, [q], 550, 1.5, () => false).map((t) => t.id), ['0_0']);
    assert.deepEqual(selectLayer(tiles, [q], 550, 1.5, () => true).map((t) => t.id).sort(), ['0_0', '0_1', '1_0']);
    // it is asked only of those between the two distances: this runs in every frame for all tiles of the open blocks
    const asked: string[] = [];
    selectLayer(tiles, [q], 550, 1.5, (id) => asked.push(id) > 0);
    assert.deepEqual(asked.sort(), ['0_1', '1_0']);
  });
});

describe('world package', () => {
  it('tells world manifests apart from other manifests', () => {
    const world = manifest();
    assert.ok(isWorldManifest(world));
    assert.equal(checkWorld(world).grid.rootSize, 2000);
    const other = { format: 'village-twin-village', version: 1, origin: { e0: E, n0: N }, size: 100, chunks: [] };
    assert.ok(!isWorldManifest(other), 'the single-square package of old versions is no longer read');
    assert.throws(() => checkWorld(other), /not a world manifest/);
    assert.throws(() => checkWorld({ ...world, terrain: { ...world.terrain, tiles: world.terrain.tiles.filter((t) => t[0] > 0) } }), /no root/);
  });

  it('reads terrain heights from a tile as the build triangulates it', () => {
    // 2 × 2 cells of 10 m from (0, 0); heights = x + 2 z on the posts (a plane, so the triangles agree)
    const n = 2;
    const pos: number[] = [];
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) pos.push(i * 10, i * 10 + 2 * j * 10, j * 10);
    pos.push(0, -20, 0); // a skirt vertex after the posts is ignored
    const f = HeightField.fromPositions(pos, n);
    assert.equal(f.at(5, 5), 15);
    assert.equal(f.at(17, 3), 23);
    assert.equal(f.at(20, 20), 60);
    assert.equal(f.at(21, 5), undefined);
    // a ridge: only the middle post is high; the diagonal runs from (i + 1, j) to (i, j + 1)
    const h = new Float32Array(9);
    h[4] = 10;
    const ridge = new HeightField(0, 0, 10, 10, 2, h);
    assert.equal(ridge.at(5, 5), 0, 'on the diagonal of the first cell, away from the middle post');
    assert.equal(ridge.at(7.5, 7.5), 5);
  });

  it('adds and removes collision parts; subsets see the current parts', () => {
    const w = new CompositeWorld();
    const flat = (y: number) => ({ groundAt: () => y, pushOut: () => undefined });
    const box = { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 10 } };
    const buildings = w.subset((n) => n.startsWith('buildings/'));
    assert.equal(buildings.groundAt(5, 5, 20, 30), undefined);
    w.add({ name: 'buildings/0_0/0', box, make: () => flat(3) });
    w.add({ name: 'terrain', box, make: () => flat(1) });
    assert.equal(buildings.groundAt(5, 5, 20, 30), 3, 'a part added after the subset was made');
    assert.equal(w.groundAt(5, 5, 20, 30), 3);
    assert.equal(w.remove('buildings/0_0/0'), 1);
    assert.equal(buildings.groundAt(5, 5, 20, 30), undefined);
    assert.equal(w.groundAt(5, 5, 20, 30), 1);
    assert.equal(buildings.size, 0);
  });
});

describe('world tiles: imagery of a version 2 package', () => {
  // the root and its children have low images, the leaves under the north-west child high ones
  const m = manifest();
  const v2: WorldManifest = {
    ...m,
    version: 2,
    terrain: {
      files: 'terrain/{level}/{x}_{y}.bin',
      tiles: m.terrain.tiles.map((t): WorldTerrainTile => [t[0], t[1], t[2], t[3], t[4], t[5] | TILE_FLAG_GROUND | (t[0] < 2 ? TILE_FLAG_IMAGERY_LOW : t[1] < 2 && t[2] < 2 ? TILE_FLAG_IMAGERY_HIGH : 0)]),
    },
    imagery: { files: 'imagery/{set}/{level}/{x}_{y}.jpg', sets: { low: { levels: [0, 1], tiles: 5, bytes: 0 }, high: { levels: [2], tiles: 4, bytes: 0 } } },
    ground: { files: 'ground/{level}/{x}_{y}.bin', size: 64, tiles: 21 },
  };
  const tree = new TileTree(v2);

  it('finds the image a tile shows: its own, else the nearest ancestor of the set', () => {
    const leafNw = tree.byId.get('2/0_0')!;
    const leafSe = tree.byId.get('2/3_3')!;
    assert.deepEqual(imageryOwner(leafNw, 'high'), { node: leafNw, set: 'high' });
    assert.deepEqual(imageryOwner(leafNw, 'low'), { node: tree.byId.get('1/0_0')!, set: 'low' });
    assert.deepEqual(imageryOwner(leafSe, 'high'), { node: tree.byId.get('1/1_1')!, set: 'low' }, 'no high image there: the low one');
    assert.deepEqual(imageryOwner(tree.byId.get('0/0_0')!, 'high'), { node: tree.byId.get('0/0_0')!, set: 'low' });
  });

  it('counts the memory of the images a tile owns in the look shown, and only its positions otherwise', () => {
    const leaf = tree.byId.get('2/0_0')!;
    const mid = tree.byId.get('1/0_0')!;
    tree.setLook('high');
    assert.equal(leaf.bytes, terrainPositionBytes(100, false) + textureBytes(1024));
    assert.equal(mid.bytes, terrainPositionBytes(100, false) + textureBytes(1024));
    tree.setLook('low');
    assert.equal(leaf.bytes, terrainPositionBytes(100, false), 'it shows its parent\'s image');
    assert.equal(mid.bytes, terrainPositionBytes(100, false) + textureBytes(1024));
    tree.setLook('game');
    assert.equal(leaf.bytes, terrainPositionBytes(100, true) + 2 * textureBytes(64), 'the land cover instead');
  });
});

it('the ground takes fewer triangles with the distance, without going back and forth at a step', () => {
  assert.equal(thinLevel(0, -1), -1);
  assert.equal(thinLevel(0.019, -1), -1);
  assert.equal(thinLevel(0.026, -1), 0);
  assert.equal(thinLevel(1e6, -1), 8);
  // just past a step: coarser only once well beyond it, finer at once
  assert.equal(thinLevel(0.041, 0), 0);
  assert.equal(thinLevel(0.041, 1), 1);
  assert.equal(thinLevel(0.051, 0), 1);
  assert.equal(thinLevel(0.039, 1), 0);
});

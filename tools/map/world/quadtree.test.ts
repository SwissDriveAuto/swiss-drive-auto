/** Quadtree addressing, bounds and the build plan, at fictional coordinates. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { planWorld } from './plan.ts';
import { regionCells, regionTest } from './region.ts';
import { ancestorAt, childIndex, childrenOf, extendGrid, gridFor, gridRect, parentOf, parseTileId, tileAt, tileFile, tileId, tileRect, tilesIn, tileXz } from './quadtree.ts';

const E = 2600000;
const N = 1200000;

describe('world quadtree', () => {
  const area = { minE: E + 300, minN: N - 700, maxE: E + 20300, maxN: N + 19300 };
  const g = gridFor(area, 500, 6);

  it('snaps the grid to whole kilometres and covers the area with roots', () => {
    assert.equal(g.rootSize, 16000);
    assert.equal(g.originE, E);
    assert.equal(g.originN, N + 20000);
    assert.ok(g.originE + g.cols * g.rootSize >= area.maxE);
    assert.ok(g.originN - g.rows * g.rootSize <= area.minN);
    assert.deepEqual([g.cols, g.rows], [2, 2]);
  });

  it('gives tiles their LV95 and world-frame bounds', () => {
    assert.deepEqual(tileRect(g, { level: 0, x: 0, y: 0 }), { minE: E, maxE: E + 16000, minN: N + 4000, maxN: N + 20000 });
    assert.deepEqual(tileRect(g, { level: 5, x: 3, y: 1 }), { minE: E + 1500, maxE: E + 2000, minN: N + 19000, maxN: N + 19500 });
    // x = E - E0, z = -(N - N0)
    assert.deepEqual(tileXz(g, { level: 5, x: 3, y: 1 }, { e0: E + 1000, n0: N + 19000 }), { minX: 500, maxX: 1000, minZ: -500, maxZ: 0 });
  });

  it('addresses parents, children and ancestors consistently', () => {
    const t = { level: 3, x: 5, y: 6 };
    const kids = childrenOf(t);
    assert.deepEqual(kids.map(tileId), ['4/10_12', '4/11_12', '4/10_13', '4/11_13']);
    assert.deepEqual(kids.map(childIndex), [0, 1, 2, 3]);
    for (const k of kids) assert.deepEqual(parentOf(k), t);
    // children tile their parent exactly
    const r = tileRect(g, t);
    const area4 = kids.map((k) => tileRect(g, k)).reduce((s, k) => s + (k.maxE - k.minE) * (k.maxN - k.minN), 0);
    assert.equal(area4, (r.maxE - r.minE) * (r.maxN - r.minN));
    assert.deepEqual(ancestorAt({ level: 5, x: 47, y: 13 }, 2), { level: 2, x: 5, y: 1 });
    assert.equal(parentOf({ level: 0, x: 1, y: 1 }), undefined);
    assert.deepEqual(parseTileId('4/10_13'), { level: 4, x: 10, y: 13 });
    assert.equal(parseTileId('nonsense'), undefined);
    assert.equal(tileFile('terrain/{level}/{x}_{y}.glb', { level: 4, x: 10, y: 13 }), 'terrain/4/10_13.glb');
  });

  it('finds the tile at a point and the tiles over a rectangle', () => {
    assert.deepEqual(tileAt(g, 5, E + 1700, N + 19200), { level: 5, x: 3, y: 1 });
    assert.equal(tileAt(g, 5, E - 1, N + 19200), undefined);
    const list = tilesIn(g, 4, { minE: E + 500, minN: N + 18500, maxE: E + 2500, maxN: N + 19500 });
    assert.deepEqual(list.map(tileId).sort(), ['4/0_0', '4/0_1', '4/1_0', '4/1_1', '4/2_0', '4/2_1'].sort());
  });
});

describe('world plan', () => {
  const area = { minE: E, minN: N, maxE: E + 4000, maxN: N + 4000 };
  const origin = { e0: E + 1000, n0: N + 1000 };
  // data only in the south-west 2 × 2 km
  const coverage = (r: { minE: number; minN: number; maxE: number; maxN: number }) => {
    const inside = r.maxE <= E + 2000 && r.maxN <= N + 2000;
    const touches = r.minE < E + 2000 && r.minN < N + 2000;
    return inside ? 'all' : touches ? 'part' : 'none';
  };
  const shape = { leafSize: 500, levels: 4, posts: 50, texture: 256, rootTexture: 256, emptyTexture: 16, roadsFitSpacing: 20, layerSize: 1000, farSize: 2000, ground: 64 };
  const plan = planWorld(area, origin, coverage as never, shape);

  it('stops the tree one level below the last data', () => {
    // a 4 km root, 2 km, 1 km, 500 m
    assert.equal(plan.grid.rootSize, 4000);
    const at = (level: number) => [...plan.terrain.values()].filter((t) => t.t.level === level);
    assert.equal(at(0).length, 1);
    assert.equal(at(1).length, 4, 'the root has data: all its children exist');
    // only the south-west 2 km tile has data: its four children exist, the other 2 km tiles have none
    assert.equal(at(2).length, 4);
    assert.ok(at(2).every((t) => t.data));
    assert.equal(at(3).length, 16);
  });

  it('marks tiles without data and lists children', () => {
    const empty = [...plan.terrain.values()].filter((t) => !t.data);
    assert.equal(empty.length, 3, 'the three 2 km tiles without data are artificial ground');
    const root = plan.terrain.get('0/0_0')!;
    assert.equal(root.children.length, 4);
    assert.equal(root.full, false);
  });

  it('orders the build: coarse levels first, then outward from the origin', () => {
    const sorted = [...plan.terrain.values()].sort((a, b) => a.priority - b.priority);
    const levels = sorted.map((t) => t.t.level);
    assert.deepEqual(levels.slice(0, 5), [0, 1, 1, 1, 1]);
    const fine = sorted.filter((t) => t.t.level >= 2);
    // the first fine tiles are the 1 km tile with the origin (its corner) and its children
    assert.equal(fine[0]!.t.level, 2);
    const first = fine[0]!.rect;
    assert.ok(Math.hypot((first.minE + first.maxE) / 2 - origin.e0, (first.minN + first.maxN) / 2 - origin.n0) < 800);
    assert.equal(plan.cells.length, 16);
    assert.equal(plan.far.length, 4);
  });

  it('refines only inside a region, keeping all four children of a refined tile', () => {
    // a triangle over the south-west 2 km, its corner cut off: the region meets three of the four 1 km cells there
    const cells = regionCells([[[[E, N], [E + 1990, N], [E, N + 1990], [E, N]]]]);
    assert.deepEqual(cells.sort(), [`${E / 1000},${N / 1000}`, `${E / 1000 + 1},${N / 1000}`, `${E / 1000},${N / 1000 + 1}`].sort());
    const regional = planWorld(area, origin, coverage as never, shape, regionTest(cells));
    const at = (level: number) => [...regional.terrain.values()].filter((t) => t.t.level === level);
    assert.equal(at(2).length, 4, 'the 2 km tile with data meets the region: all four children');
    // only the three 1 km tiles in the region are refined, each into four
    assert.equal(at(3).length, 12);
    for (const t of at(2)) assert.equal(t.children.length, regionTest(cells)(t.rect) ? 4 : 0);
    assert.equal(regional.cells.length, 3, 'building and road tiles only in the region');
  });
});

describe('national base', () => {
  const area = { minE: E, minN: N, maxE: E + 4000, maxN: N + 4000 };
  const origin = { e0: E + 1000, n0: N + 1000 };
  const coverage = (r: { minE: number; minN: number; maxE: number; maxN: number }) => (r.minE >= E && r.maxE <= E + 4000 && r.minN >= N && r.maxN <= N + 4000 ? 'all' : r.minE < E + 4000 && r.maxE > E && r.minN < N + 4000 && r.maxN > N ? 'part' : 'none');
  const shape = { leafSize: 500, levels: 4, posts: 50, texture: 256, rootTexture: 256, emptyTexture: 16, roadsFitSpacing: 20, layerSize: 1000, farSize: 2000, ground: 64 };
  // a fictional country around the area: 4 km to the west, 8 km to the south and east, nothing to the north
  const extent = { minE: E - 4000, minN: N - 8000, maxE: E + 12000, maxN: N + 4000 };
  const country = regionCells([[[[extent.minE, extent.minN], [extent.maxE, extent.minN], [extent.maxE, extent.maxN], [extent.minE, extent.maxN], [extent.minE, extent.minN]]]]);
  const own = planWorld(area, origin, coverage as never, shape);
  const plan = planWorld(area, origin, coverage as never, shape, () => true, { extent, inside: regionTest(country), levels: 2 });

  it('grows the grid by whole roots without renumbering a tile', () => {
    const g = extendGrid(own.grid, extent);
    assert.deepEqual([g.x0, g.y0, g.cols, g.rows], [-1, 0, 3, 3]);
    assert.deepEqual(gridRect(g), { minE: E - 4000, maxE: E + 12000, maxN: N + 4000, minN: N - 8000 });
    for (const t of own.terrain.values()) assert.deepEqual(plan.terrain.get(t.id)?.rect, t.rect, t.id);
    assert.deepEqual(parseTileId('1/-2_3'), { level: 1, x: -2, y: 3 });
    assert.deepEqual(tileAt(plan.grid, 0, E - 100, N + 100), { level: 0, x: -1, y: 0 });
    assert.equal(tilesIn(plan.grid, 0, extent).length, 12);
  });

  it('adds the roots over the country and refines them to the national levels only', () => {
    const at = (level: number) => [...plan.terrain.values()].filter((t) => t.t.level === level);
    assert.equal(at(0).length, 12);
    // the area's root keeps its four children; each of the eleven national roots gets four 2 km tiles, none finer
    assert.equal(at(1).length, 4 + 11 * 4);
    assert.equal(at(2).length, 16, 'level 2 only in the area');
    assert.equal(at(3).length, 64);
    assert.deepEqual(plan.extent, extent);
    assert.equal(plan.cells.length, own.cells.length, 'building and road tiles only in the area');
  });
});


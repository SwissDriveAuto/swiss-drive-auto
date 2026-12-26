import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FINISHED_VIEW, neededForView, type ViewItem } from './finished-view.ts';
import type { Box3Like, TileNode } from './tiles.ts';

/** Tiles of 4 km, 2 km, 1 km and 500 m over a square of 4 km; the player is near its middle. */
function world(o: { x?: number; z?: number; y?: number; other?: { x: number; y: number; z: number }; inView?: (b: Box3Like) => boolean; refine?: (t: TileNode) => boolean } = {}) {
  const [x, y, z] = [o.x ?? 2100, o.y ?? 2, o.z ?? 2100];
  const byId = new Map<string, TileNode>();
  const make = (level: number, i: number, j: number, parent?: TileNode): TileNode => {
    const size = 4000 / 2 ** level;
    const t: TileNode = { id: `${level}/${i}_${j}`, level, x: i, y: j, box: { minX: i * size, maxX: (i + 1) * size, minZ: j * size, maxZ: (j + 1) * size, minY: 0, maxY: 0 }, texel: size / 512, file: '', bytes: 0, parent, children: [], refinable: level < 3, empty: 'none', flags: 0 };
    byId.set(t.id, t);
    if (level < 3) for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) t.children.push(make(level + 1, 2 * i + a, 2 * j + b, t));
    return t;
  };
  const root = make(0, 0, 0);
  const wanted = new Map<string, ViewItem>();
  const refined = new Set<string>();
  const add = (kind: ViewItem['kind'], id: string, box: Box3Like) => wanted.set(`${kind}:${id}`, { kind, id, box });
  const visit = (t: TileNode) => {
    add('terrain', t.id, t.box);
    add('ground', t.id, t.box);
    if (!t.children.length || o.refine?.(t) === false) return;
    refined.add(t.id);
    t.children.forEach(visit);
  };
  visit(root);
  const needed = () => neededForView({ wanted, tile: (id) => byId.get(id), refined, views: [{ x, y, z, focal: 500, ...(o.inView ? { inView: o.inView } : {}) }, ...(o.other ? [{ ...o.other, focal: 500, ...(o.inView ? { inView: o.inView } : {}) }] : [])], fittedLevel: 2, looks: (t) => [`ground:${t.id}`] });
  return { add, needed, wanted };
}
const box = (minX: number, minZ: number, size: number): Box3Like => ({ minX, minZ, maxX: minX + size, maxZ: minZ + size, minY: 0, maxY: 0 });
const nothing = () => false;

test('the ground near the player: the tiles that will be drawn, with all that they wait for', () => {
  const needed = world({ inView: nothing }).needed();
  // under the player, its land cover, and the others of the same parent: a tile is drawn only together with them
  for (const id of ['3/4_4', '3/5_4', '3/4_5', '3/5_5']) assert.ok(needed.has(`terrain:${id}`) && needed.has(`ground:${id}`), id);
  // the tiles of 1 km beside it are drawn whole
  assert.ok(needed.has('terrain:2/3_3'));
  // the root makes the place a part of the world; what is hidden under finer tiles is not waited for
  assert.ok(needed.has('terrain:0/0_0'));
  assert.ok(!needed.has('ground:0/0_0') && !needed.has('terrain:1/1_1') && !needed.has('terrain:2/2_2'));
  // far away behind the player
  assert.ok(!needed.has('terrain:3/0_0'));
});

test('a road waits for all the ground under its tile, also far from the player', () => {
  const w = world({ x: 2400, z: 2400, inView: nothing });
  assert.ok(!w.needed().has('terrain:2/0_2'));
  w.add('roads', 'a', box(0, 2000, 2200));
  w.add('roads', 'far', box(0, 0, 500));
  const needed = w.needed();
  assert.ok(needed.has('roads:a') && needed.has('terrain:2/0_2') && needed.has('terrain:2/1_3'));
  assert.ok(!needed.has('roads:far'));
});

test('in view the wait reaches farther than behind the player', () => {
  const ahead = (b: Box3Like) => b.maxX > 2100;
  const w = world({ inView: ahead });
  w.add('buildings', 'ahead', box(2100 + FINISHED_VIEW.buildings - 10, 2100, 500));
  w.add('buildings', 'behind', box(2100 - FINISHED_VIEW.buildings - 490, 2100, 500));
  w.add('buildings', 'beside', box(1900, 2100, 100));
  w.add('buildings', 'too far', box(2100 + FINISHED_VIEW.buildings + 10, 2100, 500));
  w.add('far', 'boxes', box(0, 0, 4000));
  assert.deepEqual([...w.needed()].filter((k) => /^(buildings|far):/.test(k)), ['buildings:ahead', 'buildings:beside']);
});

test('high above the ground nothing small is waited for, only the ground in view', () => {
  const w = world({ y: 900 });
  w.add('roads', 'a', box(2000, 2000, 500));
  w.add('objects', 'a', box(2000, 2000, 500));
  w.add('lines', 'a', box(2000, 2000, 500));
  w.add('buildings', 'a', box(2000, 2000, 500));
  const needed = w.needed();
  assert.deepEqual([...needed].filter((k) => !/^(terrain|ground):/.test(k)), []);
  assert.ok(needed.size > 0);
  assert.ok(![...needed].some((k) => k.startsWith('terrain:3/')), 'the finest ground is too small to see');
});

test('only files that the view wants are waited for', () => {
  const w = world({ refine: (t) => t.level < 1 });
  const needed = w.needed();
  for (const key of needed) assert.ok(w.wanted.has(key), key);
  assert.ok(needed.has('terrain:1/1_1') && needed.has('ground:1/1_1'));
});

test('with two views the picture of both is waited for, and nothing else', () => {
  const [a, b] = [{ x: 600, y: 2, z: 600 }, { x: 3400, y: 2, z: 3400 }];
  const both = world({ ...a, other: b, inView: nothing }).needed();
  const alone = [a, b].map((p) => world({ ...p, inView: nothing }).needed());
  assert.deepEqual([...both].sort(), [...new Set(alone.flatMap((s) => [...s]))].filter((key) => both.has(key)).sort());
  for (const id of ['3/1_1', '3/6_6']) assert.ok(both.has(`terrain:${id}`) && both.has(`ground:${id}`), id);
  assert.ok(!both.has('terrain:3/4_4'));
});

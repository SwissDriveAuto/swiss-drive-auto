import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { InstancedBufferGeometry, Mesh } from 'three';
import { GROUND_SIZE, type GroundTile } from '../../tools/map/world/ground-format.ts';
import { ImpostorLayer } from './tree-impostors.ts';
import { LOD_BAND, LOD_DISTANCE, STEP } from './tree-near.ts';
import { fbm } from './procedural.ts';
import { coverMips, sameMips, shrink, type TreePictures } from './tree-pictures.ts';
import { PICTURE_BUDGETS, PICTURED, TREE_BUDGETS, TreeLayer, cardsFrom, treeDensity, type TreeSource, type TreeView } from './trees.ts';

test('a picture is made smaller from what is covered alone, and what is empty has its mean colour', () => {
  // one pixel out of 2 × 2, twice: the left one half covered by two colours, the right one empty
  const [cell, finer] = [2, 2];
  const side = cell * finer;
  const colour = new Uint8Array(side * side * 4);
  const normal = new Uint8Array(side * side * 4).fill(128);
  const put = (x: number, y: number, c: number[], n: number[]) => {
    colour.set([...c, 255], (y * side + x) * 4);
    normal.set(n, (y * side + x) * 4);
  };
  put(0, 0, [40, 80, 20], [255, 128, 128, 100]);
  put(1, 1, [60, 120, 40], [128, 255, 128, 200]);
  const to = { colour: new Uint8Array(4 * 4 * 4), normal: new Uint8Array(4 * 4 * 4), width: 4 };
  shrink(colour, normal, finer, to, cell, 2, 0);
  const at = (x: number, y: number) => (y * 4 + x) * 4;
  assert.deepEqual([...to.colour.subarray(at(2, 0), at(2, 0) + 4)], [50, 100, 30, 128]);
  assert.deepEqual([...to.colour.subarray(at(3, 1), at(3, 1) + 4)], [50, 100, 30, 0]);
  // halfway between the two, as long as each of them
  const [nx, ny, nz, sky] = to.normal.subarray(at(2, 0), at(2, 0) + 4);
  assert.ok(Math.abs(nx! - 218) <= 1 && Math.abs(ny! - 218) <= 1 && Math.abs(nz! - 128) <= 1);
  assert.equal(sky, 150);
  assert.deepEqual([...to.colour.subarray(0, 8)], new Array(8).fill(0), 'nothing beside its place');
});

test('the smaller copies keep how much of each picture is covered, down to one pixel', () => {
  const [cell, width, height] = [64, 256, 128];
  const colour = new Uint8Array(width * height * 4);
  const normal = new Uint8Array(width * height * 4).fill(200);
  // in each picture a round crown full of holes, larger from one to the next
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const k = Math.floor(y / cell) * 4 + Math.floor(x / cell);
      const d = Math.hypot((x % cell) - 32, (y % cell) - 32);
      const leaf = d < 14 + 2 * k && fbm(x / 64, y / 64, 12, 2, 5) > 0.42;
      colour.set(leaf ? [90, 180, 45, 255] : [0, 0, 0, 0], (y * width + x) * 4);
    }
  const { levels, covers } = coverMips(colour, width, height, cell);
  const turned = sameMips(normal, covers, width, height);
  assert.equal(levels.length, 9);
  assert.deepEqual(turned.map((l) => l.length), levels.map((l) => l.length));
  assert.equal(levels[8]!.length, 4);
  const share = (level: number, k: number): number => {
    const side = cell >> level;
    const w = width >> level;
    let n = 0;
    for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) if (levels[level]![((Math.floor(k / 4) * side + y) * w + (k % 4) * side + x) * 4 + 3]! > 127) n++;
    return n / side ** 2;
  };
  for (let k = 0; k < 8; k++) for (const level of [1, 2, 3]) assert.ok(Math.abs(share(level, k) - share(0, k)) < 0.05, `picture ${k}, level ${level}: ${share(level, k)} of ${share(0, k)}`);
  // the holes do not make the leaves darker
  const level = levels[2]!;
  for (let i = 0; i < level.length; i += 4) if (level[i + 3]! > 127) assert.ok(Math.abs(level[i + 1]! - 180) <= 2);
  assert.ok(turned[3]!.every((v) => Math.abs(v - 200) <= 1));
});

const n = GROUND_SIZE;
const wood = (): GroundTile => {
  const a = new Uint8Array(n * n * 4);
  for (let i = 0; i < a.length; i += 4) a[i] = 255;
  return { size: n, a, b: new Uint8Array(n * n * 4), trees: new Uint16Array() };
};
const box = { minX: 0, maxX: 800, minZ: 0, maxZ: 800 };
const src: TreeSource = { cellsNear: () => [{ id: 'c', box, ground: [{ box, ground: wood() }], groundLevel: 5 }], heights: () => ({ at: () => 500, level: 5 }), version: () => 0 };
const view = (now: number): TreeView => ({ eyes: [{ x: 400, z: 400, ahead: { x: 400, z: 400 } }], now, covered: true });

test('with such pictures no tree is missing that stood there without, but only those close by are in 3D; the others there throw their shadows', () => {
  for (const q of ['low', 'medium', 'high'] as const) for (let d = 0; d < 8000; d += 37) assert.ok(treeDensity(d, PICTURE_BUDGETS[q]) >= treeDensity(d, TREE_BUDGETS[q]), `${q}, ${d} m`);
  const layer = new TreeLayer();
  for (let i = 0; i < 3; i++) layer.update(view(i * 1000), PICTURE_BUDGETS.high, src, Infinity);
  assert.equal(layer.uniforms.vtTreeSolidTo.value, PICTURED);
  assert.equal(layer.count, 0, 'none in the shape of the cells');
  const middle = layer.root.children.find((m) => m.name === 'trees-near/broadleaf/middle') as Mesh<InstancedBufferGeometry>;
  // what one sees has its twigs, out to the cards: a tree changes its shape once
  const close = layer.root.children.find((m) => m.name === 'trees-near/broadleaf/close') as Mesh<InstancedBufferGeometry>;
  assert.ok(close.geometry.instanceCount > 100 && middle.geometry.instanceCount === 0, `${close.geometry.instanceCount} and ${middle.geometry.instanceCount}`);
  assert.ok(layer.uniforms.vtTreeLods.value.x - LOD_BAND[0] >= PICTURED + STEP);
  const list = (middle.geometry.getAttribute('vtTree') as unknown as { data: { array: Float32Array } }).data.array;
  const far = (i: number) => Math.hypot(list[i * 9]! - 400, list[i * 9 + 2]! - 400);
  const seen = middle.geometry.instanceCount;
  let all = 0;
  while (list[all * 9 + 3]! > 0 && all * 9 < list.length) all++;
  assert.ok(all > 400, `${all}`);
  // every tree that a step of the camera can bring into the 3D part is there
  for (let i = seen; i < all; i++) assert.ok(far(i) >= PICTURED + STEP);
  const args = [undefined, undefined, undefined, { left: -400, right: 400 }] as unknown as Parameters<Mesh['onBeforeShadow']>;
  middle.onBeforeShadow(...args);
  assert.equal(middle.geometry.instanceCount, all);
  assert.ok(far(all - 1) > LOD_DISTANCE - 15);
  middle.onAfterShadow(...(args as unknown as Parameters<Mesh['onAfterShadow']>));
  assert.equal(middle.geometry.instanceCount, seen);
  // the trunks do not depend on it
  let trunks = 0;
  layer.trunksNear(400, 400, 30, () => trunks++);
  assert.ok(trunks > 20);
  layer.dispose();
});

test('the cards begin where the 3D trees end, with the pictures of the near trees or, in winter and without them, the painted ones', () => {
  const layer = new TreeLayer();
  layer.update(view(0), PICTURE_BUDGETS.high, src, Infinity);
  const cards = new ImpostorLayer(layer.uniforms);
  const material = () => (cards.root.children[0] as Mesh).material as { customProgramCacheKey(): string };
  assert.equal(cards.likeNear, false);
  cards.update(view(0), TREE_BUDGETS.high, src, Infinity);
  assert.equal(cards.count, 0, 'all of this wood is near enough for 3D trees');
  const pictures = { colour: {}, normal: {} } as unknown as TreePictures;
  cards.setPictures(pictures);
  assert.equal(cards.likeNear, true);
  cards.update(view(1), PICTURE_BUDGETS.high, src, Infinity);
  assert.equal(material().customProgramCacheKey(), 'vt-tree-cards-photo');
  assert.ok(cardsFrom(PICTURE_BUDGETS.high) < 100 && cards.count > 1000, `${cards.count} cards`);
  cards.setBare(true);
  assert.equal(cards.likeNear, false, 'bare trees have their own');
  assert.equal(material().customProgramCacheKey(), 'vt-tree-cards-bare');
  cards.setBare(false);
  assert.equal(cards.likeNear, true);
  cards.setPictures(undefined);
  assert.equal(cards.likeNear, false);
  assert.equal(material().customProgramCacheKey(), 'vt-tree-cards');
  cards.dispose();
  layer.dispose();
});

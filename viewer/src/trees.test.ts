import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GROUND_SIZE, type GroundTile } from '../../tools/village/world/ground-format.ts';
import { TREE_BUDGETS, coniferShare, plantTrees, visibleCount } from './trees.ts';

/** A 200 m ground tile: forest in the west half, with a strip of water in it, open grass in the east. */
function tile(): GroundTile {
  const n = GROUND_SIZE;
  const a = new Uint8Array(n * n * 4);
  const b = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n / 2; x++) {
      const k = (y * n + x) * 4;
      if (y >= n / 2 && y < n / 2 + 16) b[k] = 255;
      else a[k] = 255;
    }
  return { size: n, a, b, trees: new Uint16Array([49152, 16384]) };
}

const box = { minX: 0, maxX: 200, minZ: 0, maxZ: 200 };

test('plantTrees fills the forest only, deterministically, and keeps the single trees', () => {
  const plant = () => plantTrees({ box, ground: tile(), heightAt: () => 500 })!;
  const p = plant();
  const all = [...p.broadleaf, ...p.conifer];
  assert.deepEqual(plant(), p);
  const xs: number[] = [];
  const zs: number[] = [];
  for (const list of [p.broadleaf, p.conifer])
    for (let i = 0; i < list.length; i += 6) {
      xs.push(list[i]!);
      zs.push(list[i + 2]!);
      assert.equal(list[i + 1], 500);
    }
  assert.ok(all.length / 6 > 300, `${all.length / 6} trees`);
  // in the east only the single tree at (150, 50)
  const east = xs.map((x, i) => [x, zs[i]!]).filter(([x]) => x! > 100);
  assert.equal(east.length, 1);
  assert.ok(Math.abs(east[0]![0]! - 150) < 0.01 && Math.abs(east[0]![1]! - 50) < 0.01);
  // none in the water
  assert.ok(!xs.some((x, i) => x < 100 && zs[i]! > 101 && zs[i]! < 112));
  // sorted by rank
  for (const list of [p.broadleaf, p.conifer]) for (let i = 6; i < list.length; i += 6) assert.ok(list[i + 5]! >= list[i - 1]!);
});

test('plantTrees waits for the terrain and keeps out of blocked ground', () => {
  assert.equal(plantTrees({ box, ground: tile(), heightAt: () => undefined }), undefined);
  const p = plantTrees({ box, ground: tile(), heightAt: () => 500, blocked: (x) => x < 50 })!;
  for (const list of [p.broadleaf, p.conifer]) for (let i = 0; i < list.length; i += 6) assert.ok(list[i]! >= 50);
});

test('conifers grow higher up, and trees thin out with distance', () => {
  assert.ok(coniferShare(400) < 0.1 && coniferShare(1600) > 0.9);
  const p = plantTrees({ box, ground: tile(), heightAt: () => 500 })!;
  const b = TREE_BUDGETS.high;
  const n = p.broadleaf.length / 6;
  assert.equal(visibleCount(p.broadleaf, 10, b), n);
  assert.ok(visibleCount(p.broadleaf, b.full * 2, b) < n / 2);
  assert.equal(visibleCount(p.broadleaf, b.radius, b), 0);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GROUND_SIZE, type GroundTile } from '../../tools/village/world/ground-format.ts';
import { impostorAtlas } from './tree-impostors.ts';
import { BAND, TREE_BUDGETS, coniferShare, countBelow, plantTrees, representative, treeDensity, visibleCount, type Planted } from './trees.ts';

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

/** The trees of a planting as "x,z,rank" strings. */
const keys = (p: Planted): string[] =>
  [p.broadleaf, p.conifer]
    .flatMap((list) => Array.from({ length: list.length / 6 }, (_, i) => `${list[i * 6]!.toFixed(3)},${list[i * 6 + 2]!.toFixed(3)},${list[i * 6 + 5]!.toFixed(6)}`))
    .sort();

test('a sparse planting is exactly the low ranks of the full one, and cells split anywhere plant the same trees', () => {
  const full = plantTrees({ box, ground: tile(), heightAt: () => 500 })!;
  for (const r of [0.25, 0.05, 0.004]) {
    const sparse = plantTrees({ box, ground: tile(), heightAt: () => 500, maxRank: r })!;
    const want = keys(full).filter((k) => Number(k.split(',')[2]) < r);
    assert.deepEqual(keys(sparse), want, `rank ${r}`);
    assert.equal(countBelow(full.broadleaf, r) + countBelow(full.conifer, r), want.length);
  }
  // the same square as pieces of land cover, and as two cells: the same trees
  const g = tile();
  const halves = [
    { minX: 0, maxX: 200, minZ: 0, maxZ: 73 },
    { minX: 0, maxX: 200, minZ: 73, maxZ: 200 },
  ].map((b) => plantTrees({ box: b, ground: [{ box, ground: g }], heightAt: () => 500 })!);
  assert.deepEqual([...keys(halves[0]!), ...keys(halves[1]!)].sort(), keys(full));
});

test('the ranks are spread evenly: a block of 4 × 4 grid points holds at most one tree of the top two bands', () => {
  const full = plantTrees({ box, ground: tile(), heightAt: () => 500 })!;
  const seen = new Map<string, number>();
  for (const list of [full.broadleaf, full.conifer])
    for (let i = 0; i < list.length; i += 6) {
      if (list[i + 5]! >= 1 / 16) continue;
      const k = `${Math.floor(list[i]! / 6.3 / 4)},${Math.floor(list[i + 2]! / 6.3 / 4)}`;
      seen.set(k, (seen.get(k) ?? 0) + 1);
    }
  assert.ok(seen.size > 10);
  assert.ok([...seen.values()].every((n) => n === 1));
  // the representative of a block lies inside it
  const [gx, gz] = representative(3, -5, 7);
  assert.ok(gx >= -40 && gx < -32 && gz >= 56 && gz < 64);
});

test('the density continues smoothly from the 3D trees into the cards and ends at the cards\' radius', () => {
  const b = TREE_BUDGETS.high;
  const at = (d: number) => treeDensity(d, b);
  assert.equal(at(10), 1);
  assert.ok(Math.abs(at(b.radius - 0.01) - at(b.radius + 0.01)) < 1e-4);
  assert.ok(at(b.radius * 2) > at(b.radius) / 2 - 1e-9 && at(b.radius * 2) < at(b.radius));
  assert.equal(at(b.impostors), 0);
  // without cards the 3D trees thin out to nothing at their radius, as before
  const none = { ...b, impostors: 0 };
  assert.equal(treeDensity(b.radius, none), 0);
  assert.ok(treeDensity(b.radius * BAND, none) > 0);
});

test('the card pictures cover their trees, at every mip level', () => {
  const atlas = impostorAtlas(32);
  assert.equal(atlas.size, 64);
  assert.equal(atlas.colour.length, 7);
  for (const level of atlas.colour.slice(0, 4)) {
    const s = Math.sqrt(level.length / 4);
    const c = s / 2;
    for (const [cx, cy] of [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ]) {
      let covered = 0;
      for (let j = 0; j < c; j++) for (let i = 0; i < c; i++) if (level[((cy! * c + j) * s + cx! * c + i) * 4 + 3]! > 127) covered++;
      const share = covered / (c * c);
      assert.ok(share > 0.08 && share < 0.95, `cell ${cx},${cy} at ${s} px: ${share}`);
    }
  }
});

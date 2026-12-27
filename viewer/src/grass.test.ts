import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Texture, Vector3 } from 'three';
import { detailLevel } from './graphics.ts';
import { bareGround, Grass, GRASS, GRASS_BY_QUALITY, PATCH, plantPatch, tuftGeometry, type GrassGround } from './grass.ts';

const lawn: GrassGround = { grass: 1, forest: 0, clear: 5, y: 12 };

test('a lawn is planted evenly, always the same way', () => {
  const { tufts, complete } = plantPatch(3, -2, 6, () => lawn);
  assert.ok(complete);
  const n = tufts.length / 4;
  assert.ok(Math.abs(n - 6 * PATCH * PATCH) < 20, `${n} tufts`);
  for (let k = 0; k < tufts.length; k += 4) {
    assert.ok(tufts[k]! >= 3 * PATCH && tufts[k]! <= 4 * PATCH);
    assert.ok(tufts[k + 2]! >= -2 * PATCH && tufts[k + 2]! <= -PATCH);
    assert.equal(tufts[k + 1], 12);
    assert.ok(tufts[k + 3]! >= 0 && tufts[k + 3]! < 1);
  }
  assert.deepEqual(plantPatch(3, -2, 6, () => lawn).tufts, tufts);
});

test('the tufts of a mown lawn are marked, and stand where they would stand unmown', () => {
  const [wild, mown] = [undefined, true as const].map((l) => plantPatch(3, -2, 6, () => (l ? { ...lawn, lawn: l } : lawn)).tufts);
  assert.ok(mown!.length > 0);
  assert.deepEqual([...mown!].map((v, i) => (i % 4 === 3 ? Math.floor(v) : Math.round(v * 100))), [...wild!].map((v, i) => (i % 4 === 3 ? 2 : Math.round(v * 100))));
});

test('no grass on paving and at walls, shaded grass under trees, and a patch without its ground is not complete', () => {
  assert.equal(plantPatch(0, 0, 6, () => ({ ...lawn, grass: 0 })).tufts.length, 0);
  assert.equal(plantPatch(0, 0, 6, () => ({ ...lawn, clear: 0.1 })).tufts.length, 0);
  const wood = plantPatch(0, 0, 6, () => ({ ...lawn, grass: 0, forest: 1 })).tufts;
  assert.ok(wood.length > 0);
  for (let k = 3; k < wood.length; k += 4) assert.ok(wood[k]! >= 1);
  const half = plantPatch(0, 0, 6, (x) => (x < PATCH / 2 ? lawn : undefined));
  assert.ok(!half.complete && half.tufts.length > 0);
});

test('as the quality level, low and lowest have none; the levels grow, and a tuft is one unit high', () => {
  assert.equal(detailLevel(0, 'low', false, GRASS_BY_QUALITY), 'off');
  assert.equal(detailLevel(0, 'lowest', false, GRASS_BY_QUALITY), 'off');
  assert.equal(detailLevel(0, 'medium', false, GRASS_BY_QUALITY), 'medium');
  for (const [a, b] of [['lowest', 'low'], ['low', 'medium'], ['medium', 'high']] as const) {
    assert.ok(GRASS[a].reach > 0 && GRASS[a].reach < GRASS[b].reach && GRASS[a].density <= GRASS[b].density, `${a} < ${b}`);
  }
  const p = tuftGeometry().getAttribute('position');
  let top = 0;
  for (let i = 0; i < p.count; i++) top = Math.max(top, p.getY(i));
  assert.ok(top > 0.9 && top <= 1);
});

test('the grass beside a track stays while the camera is over its ballast, high above the sea', () => {
  const grass = new Grass();
  const src = { detail: () => new Texture(), version: () => 1, ground: (x: number) => (Math.abs(x) < 2.4 ? bareGround(500) : { ...lawn, y: 500 }) };
  for (let i = 0; i < 100; i++) grass.update([new Vector3(0, 502, 0)], 'high', src);
  assert.ok(grass.count > 1000, `${grass.count} tufts`);
});

test('a lower level plants fewer tufts, and off none', () => {
  const src = { detail: () => new Texture(), version: () => 1, ground: () => lawn };
  const counts = (['lowest', 'low', 'medium', 'high', 'off'] as const).map((level) => {
    const grass = new Grass();
    for (let i = 0; i < 300; i++) grass.update([new Vector3(0, 13, 0)], level, src);
    return grass.count;
  });
  assert.equal(counts[4], 0);
  for (let k = 0; k < 3; k++) assert.ok(counts[k]! > 0 && counts[k]! < counts[k + 1]!, `${counts}`);
});

test('behind a loading screen the grass is planted at once, and says when it is done', () => {
  const src = { detail: () => new Texture(), version: () => 1, ground: () => lawn };
  const eye = new Vector3(0, 13, 0);
  const slow = new Grass();
  slow.update([eye], 'high', src);
  assert.equal(slow.planting, true);
  const quick = new Grass();
  quick.update([eye], 'high', src, 60_000);
  assert.equal(quick.planting, false);
  for (let i = 0; i < 300; i++) slow.update([eye], 'high', src);
  assert.equal(slow.planting, false);
  assert.equal(quick.count, slow.count);
  // nothing to wait for without grass, or high above it
  slow.update([eye], 'off', src);
  assert.equal(slow.planting, false);
  const high = new Grass();
  high.update([new Vector3(0, 500, 0)], 'high', src);
  assert.equal(high.planting, false);
});

test('grass far from the camera is forgotten: its ground may have loaded again meanwhile', () => {
  let y = 0;
  const src = { detail: () => new Texture(), version: () => 1, ground: () => ({ ...lawn, y }) };
  const grass = new Grass();
  const height = () => (grass.mesh.geometry.getAttribute('vtTuft').array as Float32Array)[1];
  grass.update([new Vector3(0, 13, 0)], 'high', src, 60_000);
  assert.equal(height(), 0);
  y = 3;
  // high above the ground no grass is drawn, on the way there and back
  grass.update([new Vector3(400, 500, 0)], 'high', src, 60_000);
  grass.update([new Vector3(0, 13, 0)], 'high', src, 60_000);
  assert.equal(height(), 3);
});

test('two cameras have the grass of both, each patch once, and one of them high above has none', () => {
  const src = { detail: () => new Texture(), version: () => 1, ground: () => lawn };
  const count = (...eyes: [number, number][]) => {
    const grass = new Grass();
    grass.update(eyes.map(([x, y]) => new Vector3(x, y, 0)), 'high', src, 60_000);
    const { count: n } = grass;
    grass.dispose();
    return n;
  };
  const one = count([0, 13]);
  assert.equal(count([0, 13], [0, 13]), one);
  assert.equal(count([0, 13], [2000 * PATCH, 13]), one + count([2000 * PATCH, 13]));
  const beside = count([0, 13], [2 * PATCH, 13]);
  assert.ok(beside > one && beside < 1.5 * one, `${beside} of ${one}`);
  assert.equal(count([0, 500], [0, 13]), one);
  // the patches of the second are kept while the first drives
  const grass = new Grass();
  let asked = 0;
  const counting = { ...src, ground: () => (asked++, lawn) };
  const far = new Vector3(2000 * PATCH, 13, 0);
  grass.update([new Vector3(0, 13, 0), far], 'high', counting, 60_000);
  asked = 0;
  grass.update([new Vector3(1000 * PATCH, 500, 0), far], 'high', counting, 60_000);
  assert.ok(asked <= 2, `${asked}`);
  grass.dispose();
});

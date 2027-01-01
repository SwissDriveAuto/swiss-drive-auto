import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PerspectiveCamera, Texture, Vector3 } from 'three';
import { detailLevel } from './graphics.ts';
import { BUNCH, BUNCHES, grassPicture } from './grass-picture.ts';
import { bareGround, Grass, GRASS, GRASS_BY_QUALITY, PATCH, plantPatch, shareAt, tuftGeometry, type GrassGround } from './grass.ts';
import { StreamView } from './stream-view.ts';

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

test('the tufts of a mown lawn are marked, and there are more of them', () => {
  const [wild, mown] = [undefined, true as const].map((l) => plantPatch(3, -2, 6, () => (l ? { ...lawn, lawn: l } : lawn)).tufts);
  assert.ok(mown!.length > 1.5 * wild!.length);
  // (the first of them stand where they would stand unmown)
  assert.deepEqual([...mown!.slice(0, wild!.length)].map((v, i) => (i % 4 === 3 ? Math.floor(v) : v)), [...wild!].map((v, i) => (i % 4 === 3 ? 2 : v)));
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

test('every first part of a patch is spread evenly, in the order of the ranks: fewer tufts far away leave no holes', () => {
  const { tufts } = plantPatch(8, 5, 12, () => lawn);
  const n = tufts.length / 4;
  for (let k = 1; k < n; k++) assert.ok(tufts[k * 4 + 3]! > tufts[k * 4 - 1]!);
  for (const share of [0.15, 0.4, 1]) {
    const quarters = [0, 0, 0, 0];
    for (let k = 0; k < Math.round(share * n); k++) quarters[(tufts[k * 4]! > 8.5 * PATCH ? 1 : 0) + (tufts[k * 4 + 2]! > 5.5 * PATCH ? 2 : 0)]!++;
    for (const q of quarters) assert.ok(Math.abs(q - (share * n) / 4) < 0.3 * ((share * n) / 4), `${share}: ${quarters}`);
  }
  assert.equal(shareAt(0), 1);
  assert.ok(shareAt(12) < 1 && shareAt(12) > shareAt(30) && shareAt(30) > 0.04);
});

test('between the places where it asks, the ground is even: the tufts stand on a slope, and the edge of a lawn is sharp', () => {
  let asked = 0;
  const slope = plantPatch(0, 0, 12, (x, z) => (asked++, { ...lawn, y: 0.3 * x - 0.1 * z, grass: x < 3 ? 1 : 0 })).tufts;
  assert.ok(asked < 60, `${asked} questions`);
  assert.ok(slope.length > 100);
  for (let k = 0; k < slope.length; k += 4) {
    assert.ok(Math.abs(slope[k + 1]! - (0.3 * slope[k]! - 0.1 * slope[k + 2]!)) < 1e-4);
    assert.ok(slope[k]! < 3);
  }
});

test('only what the camera sees is drawn, and again when it has turned', () => {
  const src = { detail: () => new Texture(), version: () => 1, ground: () => lawn };
  const all = new Grass();
  all.update([new Vector3(0, 13.6, 0)], 'high', src, 60_000);
  const camera = new PerspectiveCamera(60, 1.8, 0.1, 1000);
  camera.position.set(0, 13.6, 0);
  const view = new StreamView(camera);
  const look = (yaw: number): void => {
    camera.rotation.y = yaw;
    camera.updateMatrixWorld(true);
    view.aim({ camera, focus: camera.position }, 800, 0);
  };
  const grass = new Grass();
  const tufts = () => (grass.mesh.geometry.getAttribute('vtTuft').array as Float32Array).slice(0, grass.count * 4);
  look(0);
  grass.update([view], 'high', src, 60_000);
  assert.ok(grass.count > 0.2 * all.count && grass.count < 0.75 * all.count, `${grass.count} of ${all.count}`);
  const north = tufts();
  // what is far behind is not there; a small turn changes nothing
  for (let k = 0; k < north.length; k += 4) assert.ok(north[k + 2]! < 15, `${north[k + 2]}`);
  look(0.05);
  grass.update([view], 'high', src, 60_000);
  assert.deepEqual(tufts(), north);
  look(Math.PI);
  grass.update([view], 'high', src, 60_000);
  const south = tufts();
  for (let k = 0; k < south.length; k += 4) assert.ok(south[k + 2]! > -15);
});

test('the picture has four bunches of blades with room around each, and flowers in the last one alone', () => {
  const p = grassPicture();
  assert.equal(p.length, BUNCH * BUNCHES * BUNCH * 4);
  for (let k = 0; k < BUNCHES; k++) {
    const at = (x: number, y: number, c: number) => p[(y * BUNCH * BUNCHES + k * BUNCH + x) * 4 + c]!;
    let [cover, petals] = [0, 0];
    for (let y = 0; y < BUNCH; y++) {
      for (let x = 0; x < BUNCH; x++) {
        cover += at(x, y, 3) / 255;
        if (at(x, y, 2) > 200) petals++;
      }
      assert.ok(at(0, y, 3) < 40 && at(BUNCH - 1, y, 3) < 40, 'nothing of it is seen beside its card');
    }
    assert.ok(cover > 0.12 * BUNCH * BUNCH && cover < 0.7 * BUNCH * BUNCH, `${k}: ${cover / BUNCH / BUNCH}`);
    assert.equal(petals > 500, k === 3);
    assert.equal(at(100, BUNCH - 1, 3), 0);
  }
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

test('flowers stand in the grass, unless the trees are bare', () => {
  const grass = new Grass();
  const shader = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: '', fragmentShader: '' };
  grass.mesh.material.onBeforeCompile(shader as never, { getContext: () => ({ getContextAttributes: () => ({ antialias: true }) }) } as never);
  const blooms = shader.uniforms.vtBlooms!;
  assert.equal(blooms.value, 1);
  grass.blooms = false;
  assert.equal(blooms.value, 0);
  grass.blooms = true;
  assert.equal(blooms.value, 1);
  grass.dispose();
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

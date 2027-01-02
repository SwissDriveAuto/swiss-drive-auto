import assert from 'node:assert/strict';
import { test } from 'node:test';
import { InstancedBufferGeometry, Vector3, type Mesh } from 'three';
import { GROUND_SIZE, type GroundTile } from '../../tools/map/world/ground-format.ts';
import { SPRAY_SIZE, bareCrown, bareTwigTexture, crownStrokes, paintStrokes } from './bare-trees.ts';
import { impostorAtlas } from './tree-impostors.ts';
import { CROWN_LOBES, TREE_BUDGETS, TreeLayer, bareBroadleafGeometry, broadleafGeometry, type TreeSource, type TreeView } from './trees.ts';

const DETAILS = [0, 1, 2] as const;

test('a bare broadleaf keeps the trunk of the summer tree at every detail', () => {
  for (const detail of DETAILS) {
    const trunk = (detail === 2 ? 4 : 6) * 6 * 3;
    const [bare, leafy] = [bareBroadleafGeometry(detail), broadleafGeometry(detail)];
    for (const name of ['position', 'normal', 'color', 'uv']) {
      const n = name === 'uv' ? (trunk / 3) * 2 : trunk;
      assert.deepEqual(bare.getAttribute(name).array.slice(0, n), leafy.getAttribute(name).array.slice(0, n), `${name}, detail ${detail}`);
    }
  }
});

test('the bare crown stays in the outline of the summer crown and covers about the same at every detail', () => {
  const cover = DETAILS.map((detail) => {
    const crown = bareCrown(CROWN_LOBES, detail);
    for (const { base, axis, length } of crown.sprays) {
      assert.ok(Math.abs(axis.length() - 1) < 1e-6);
      const tip = base.clone().addScaledVector(axis, length);
      assert.ok(CROWN_LOBES.some(([x, y, z, r]) => tip.distanceTo(new Vector3(x, y, z)) < r * 1.55), `a spray of detail ${detail} ends at ${tip.toArray().map((v) => v.toFixed(1))}`);
      assert.ok(tip.y > 3.5 && tip.y < 14.5);
    }
    return paintStrokes(crownStrokes(crown, false), 64, 13.6, 0, 8).cover.reduce((a, b) => a + b, 0);
  });
  for (const c of cover) assert.ok(Math.abs(c / cover[0]! - 1) < 0.12, `cover ${cover.map((v) => v.toFixed(0))}`);
});

test('the painter draws the nearest stroke with the share of each pixel it covers', () => {
  // a line 1 m wide up the middle of a 4 m picture, with a darker one behind it and a thinner one in front
  const stroke = (r: number, z: number, shade: number) => ({ a: [0, -1, z, r], b: [0, 5, z, r], shade, normal: [0, 0, 1] }) as const;
  const p = paintStrokes([stroke(0.5, 0, 1), stroke(0.75, -1, 0.5)], 4, 4, 0, 16);
  assert.deepEqual([...p.cover.slice(4, 8)].map((v) => Math.round(v * 100)), [0, 75, 75, 0]);
  assert.ok(Math.abs(p.shade[5]! - (0.5 * 1 + 0.25 * 0.5) / 0.75) < 1e-6);
});

test('the bare pictures keep their mean alpha in every mip level, so twigs fade instead of flickering; the conifers are the same', () => {
  const [bare, leafy] = [impostorAtlas(32, true), impostorAtlas(32)];
  const mean = (level: Uint8Array, cy: number) => {
    const s = Math.sqrt(level.length / 4);
    let sum = 0;
    for (let j = 0; j < s / 2; j++) for (let i = 0; i < s / 2; i++) sum += level[((cy * (s / 2) + j) * s + i) * 4 + 3]!;
    return sum / 255 / (s / 2) ** 2;
  };
  for (const cy of [0, 1]) {
    const first = mean(bare.colour[0]!, cy);
    assert.ok(first > 0.1 && first < 0.5, `${first}`);
    for (const level of bare.colour.slice(1, 6)) assert.ok(Math.abs(mean(level, cy) - first) < 0.01);
  }
  for (const kind of ['colour', 'normal'] as const)
    bare[kind].slice(0, 6).forEach((level, m) => {
      const s = 64 >> m;
      for (let j = 0; j < s; j++) for (let i = s / 2; i < s; i++) for (let k = 0; k < 4; k++) assert.equal(level[(j * s + i) * 4 + k], leafy[kind][m]![(j * s + i) * 4 + k]);
    });
});

test('the spray stays inside its card', () => {
  const { data } = bareTwigTexture().image as unknown as { data: Uint8Array };
  const n = SPRAY_SIZE;
  for (let y = 0; y < n; y++) for (const x of [0, n - 1]) assert.equal(data[(y * n + x) * 4 + 3], 0);
  for (let x = 0; x < n; x++) assert.equal(data[((n - 1) * n + x) * 4 + 3], 0);
  // its foot is at uv y = 0, in the middle
  assert.ok(data[(n / 2) * 4 + 3]! > 0);
});

test('a change of season keeps every planted tree, what is drawn, the fades and the trunks', () => {
  const n = GROUND_SIZE;
  const ground: GroundTile = { size: n, a: new Uint8Array(n * n * 4).map((_, i) => (i % 4 ? 0 : 255)), b: new Uint8Array(n * n * 4), trees: new Uint16Array() };
  const box = { minX: 0, maxX: 200, minZ: 0, maxZ: 200 };
  const src: TreeSource = { cellsNear: () => [{ id: 'c', box, ground: [{ box, ground }], groundLevel: 5 }], heights: () => ({ at: () => 500, level: 5 }), levelOver: () => 5, version: () => 0 };
  const view = (now: number): TreeView => ({ eyes: [{ x: 50, z: 100, ahead: { x: 50, z: 100 } }], now });
  // winter chosen before anything is planted (or while no trees show) makes nothing yet
  const layer = new TreeLayer();
  const inside = layer as unknown as { cells: { cells: Map<string, { planted: unknown; fade: Float32Array }> }; winter: unknown };
  const state = () => {
    const trunks: number[][] = [];
    layer.trunksNear(50, 100, 30, (...t) => trunks.push(t));
    const cell = inside.cells.cells.get('c')!;
    const meshes = layer.root.children as Mesh[];
    const fades = meshes.filter((m) => m.name.startsWith('trees/')).map((m) => [...m.geometry.getAttribute('vtCell').array.slice(0, 2)]);
    return { planted: cell.planted, trunks, count: layer.count, fades: fades.length, fade: fades[0], drawn: meshes.map((m) => `${m.name} ${(m.geometry as InstancedBufferGeometry).instanceCount}`).sort() };
  };
  const materials = () => new Set((layer.root.children as Mesh[]).filter((m) => m.name.includes('/broadleaf')).map((m) => (m.material as { name: string }).name));
  layer.setBare(true);
  assert.equal(inside.winter, undefined);
  layer.setBare(false);
  layer.update(view(0), TREE_BUDGETS.high, src, Infinity);
  layer.update(view(300), TREE_BUDGETS.high, src, Infinity);
  const summer = state();
  assert.ok(summer.count > 100 && summer.trunks.length > 0);
  assert.equal(inside.winter, undefined, 'summer makes nothing for the winter');
  assert.deepEqual([...materials()], ['trees']);
  layer.setBare(true);
  layer.update(view(300), TREE_BUDGETS.high, src, Infinity);
  assert.deepEqual([...materials()], ['trees-bare']);
  const winter = state();
  assert.equal(winter.planted, summer.planted, 'not planted again');
  assert.deepEqual(winter, summer);
  layer.setBare(false);
  layer.update(view(300), TREE_BUDGETS.high, src, Infinity);
  assert.deepEqual([...materials()], ['trees']);
  assert.deepEqual(state(), summer);
  layer.dispose();
});

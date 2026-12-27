import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vector3 } from 'three';
import { DIRECTIONS, encodeClearance, ROW_SPACING, rowAt, type GroundTile } from '../../tools/map/world/ground-format.ts';
import { VINE_PIECE, vinePiece } from './vine-model.ts';
import { rowTexels } from './vine-rows.ts';
import { CELL, plantCell, VINE_REACH, Vines, type Box, type VineSource, type VineTile } from './vines.ts';

const SIZE = 50;
const origin = { e0: 2_600_000, n0: 1_200_000 };
/** A tile of 100 m whose vineyard lies where `planted` says, in world metres. */
function tile(x: number, z: number, direction: number, planted: (x: number, z: number) => boolean = () => true, clear?: (x: number, z: number) => number): VineTile {
  const vines = new Uint8Array(SIZE * SIZE * 2);
  const clearance = new Uint8Array(SIZE * SIZE * 2);
  for (let r = 0; r < SIZE; r++)
    for (let c = 0; c < SIZE; c++) {
      const [px, pz] = [x + c * 2 + 1, z + r * 2 + 1];
      if (planted(px, pz)) {
        vines[r * SIZE + c] = 255;
        vines[SIZE * SIZE + r * SIZE + c] = direction;
      }
      clearance.fill(encodeClearance(clear?.(px, pz) ?? 20), (r * SIZE + c) * 2, (r * SIZE + c) * 2 + 2);
    }
  const ground: GroundTile = { size: SIZE, a: new Uint8Array(SIZE * SIZE * 4), b: new Uint8Array(SIZE * SIZE * 4), trees: new Uint16Array(), vines, ...(clear ? { clearance } : {}) };
  return { ground, box: { minX: x, maxX: x + 100, minZ: z, maxZ: z + 100 } };
}
const square = (x: number, z: number, side: number): Box => ({ minX: x, maxX: x + side, minZ: z, maxZ: z + side });
/** The pieces as places of the national grid, in one order. */
const pieces = (list: Float32Array[], o = origin): number[][] =>
  list
    .flatMap((p) => Array.from({ length: p.length / 5 }, (_, i) => p.slice(i * 5, i * 5 + 5)))
    .map(([x, z, dx, dz, seed]) => [seed!, o.e0 + x!, o.n0 - z!, dx!, dz!])
    .sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]!);
const same = (a: number[][], b: number[][]): void => {
  assert.equal(a.length, b.length);
  a.forEach((p, i) => p.forEach((v, k) => assert.ok(Math.abs(v - b[i]![k]!) < 0.01, `${p} ${b[i]}`)));
};

test('the rows are the same however the ground is cut into cells, tiles and blocks', () => {
  for (const direction of [0, 37, 128, 201]) {
    const tiles = [tile(-100, 0, direction), tile(0, 0, direction)];
    const whole = pieces([plantCell(square(-40, 10, 80), tiles, origin)]);
    assert.ok(whole.length > (80 * 80) / ROW_SPACING / VINE_PIECE - 30, `${whole.length} pieces`);
    const parts = [[-40, 10], [0, 10], [-40, 50], [0, 50]].map(([x, z]) => plantCell(square(x!, z!, 40), tiles, origin));
    same(pieces(parts), whole);
    // the same ground in a block with another origin
    const moved = { e0: origin.e0 - 16_000, n0: origin.n0 + 16_000 };
    const there = tiles.map(({ ground, box: b }) => ({ ground, box: { minX: b.minX + 16_000, maxX: b.maxX + 16_000, minZ: b.minZ + 16_000, maxZ: b.maxZ + 16_000 } }));
    same(pieces([plantCell(square(-40 + 16_000, 10 + 16_000, 80), there, moved)], moved), whole);
    for (const [, e, n] of whole) {
      const at = rowAt(direction, e!, n!);
      assert.ok(Math.abs(at - Math.round(at)) < 0.01, `on a row: ${at}`);
    }
  }
});

test('no vine stands outside the vineyard, near a road or on what is laid on the ground', () => {
  const t = tile(0, 0, 0, (x) => x < 60, (x, z) => Math.abs(z - 30) - 3);
  const p = plantCell(square(0, 0, 100), [t], origin, (x, z) => Math.hypot(x - 30, z - 70) < 10);
  assert.ok(p.length > 0);
  for (let i = 0; i < p.length; i += 5)
    for (const s of [0, 0.5, 1]) {
      const [x, z] = [p[i]! + p[i + 2]! * s, p[i + 1]! + p[i + 3]! * s];
      assert.ok(x > -0.01 && x < 61 && Math.abs(z - 30) > 3.7 && Math.hypot(x - 30, z - 70) > 9, `${x} ${z}`);
    }
  assert.equal(plantCell(square(0, 0, 100), [{ ...t, ground: { ...t.ground, vines: undefined } }], origin).length, 0);
});

test('the bands of the ground lie on the same rows, also far from the origin of the grid, in numbers of 32 bits', () => {
  for (const [x0, z0] of [[0, 0], [16_000, -16_000], [131_500, 87_000]] as const)
    for (const direction of [1, 77, 140, 254]) {
      const { ground } = tile(x0, z0, direction);
      const texels = rowTexels(ground, { e0: origin.e0 + x0, n0: origin.n0 - z0 });
      const f = Math.fround;
      for (const [u, v] of [[0.1, 0.2], [0.9, 0.35], [0.5, 0.99]] as const) {
        const k = (Math.floor(v * SIZE) * SIZE + Math.floor(u * SIZE)) * 2;
        // (as the shader counts)
        const angle = f(f(Math.floor((texels[k]! / 255) * 255 + 0.5)) * f(Math.PI / DIRECTIONS));
        const t = f(f(f(f(u * 100) * f(-Math.sin(angle))) + f(f(v * 100) * f(-Math.cos(angle)))) / ROW_SPACING) + texels[k + 1]! / 256;
        const real = rowAt(direction, origin.e0 + x0 + u * 100, origin.n0 - z0 - v * 100);
        const off = Math.abs(((((t - real) % 1) + 1.5) % 1) - 0.5) * ROW_SPACING;
        assert.ok(off < 0.02, `${off} m beside the row`);
      }
    }
});

test('at the edge of a vineyard a pixel without vines knows the rows beside it', () => {
  const { ground } = tile(0, 0, 99, (x) => x > 50);
  const texels = rowTexels(ground, { e0: origin.e0, n0: origin.n0 });
  assert.deepEqual([26, 25, 24, 23].map((c) => texels[(10 * SIZE + c) * 2]), [99, 99, 99, 0]);
});

test('the vines stand on the terrain that is drawn, and again on the next one', () => {
  const tiles = [tile(0, 0, 0), tile(-100, 0, 0), tile(0, -100, 0), tile(-100, -100, 0)];
  let level = 'coarse';
  let rise = 0;
  let loaded = false;
  const src: VineSource = {
    tiles: (b) => (loaded ? tiles.filter((t) => t.box.minX < b.maxX && t.box.maxX > b.minX && t.box.minZ < b.maxZ && t.box.maxZ > b.minZ) : undefined),
    drawn: () => [{ id: level, heights: { at: (x) => 500 + rise + 0.1 * x } }],
    blocked: () => false,
    version: () => `${loaded},${level}`,
    blockedVersion: () => 0,
    origin,
  };
  const vines = new Vines({ value: 0 });
  const eye = new Vector3(5, 502, 5);
  const settle = () => {
    do vines.update([eye], 'lowest', src);
    while (vines.count.waiting);
  };
  settle();
  assert.equal(vines.count.pieces, 0, 'nothing while the land cover loads');
  loaded = true;
  settle();
  const { pieces: stood } = vines.count;
  assert.ok(stood > 300, `${stood}`);
  const check = () => {
    for (const m of vines.group.children) {
      const g = (m as unknown as { geometry: { getAttribute(n: string): { count: number; getX(i: number): number; getY(i: number): number } } }).geometry;
      const [from, to] = [g.getAttribute('vtFrom'), g.getAttribute('vtTo')];
      for (let i = 0; i < from.count; i++) {
        assert.ok(Math.abs(from.getY(i) - (500 + rise + 0.1 * from.getX(i))) < 1e-3);
        assert.ok(Math.abs(to.getY(i) - 0.1 * to.getX(i)) < 1e-3);
      }
    }
  };
  check();
  level = 'fine';
  rise = 1.5;
  settle();
  check();
  assert.equal(vines.count.pieces, stood);
  assert.equal(vines.reach.value, VINE_REACH.lowest);
  // out of reach from above, and none when switched off
  vines.update([new Vector3(5, 700, 5)], 'lowest', src);
  assert.equal(vines.count.pieces, 0);
  vines.update([eye], 'off', src);
  assert.deepEqual([vines.group.children.length, vines.reach.value], [0, 0]);
  vines.dispose();
});

test('the vine is light: a wall of leaves from afar, a post, stems and twigs close by', () => {
  const triangles = (close: boolean): number => vinePiece(close).getAttribute('position').count / 3;
  assert.deepEqual([triangles(false), triangles(true)], [12, 106]);
  const p = vinePiece(true).getAttribute('position');
  for (let i = 0; i < p.count; i++) assert.ok(p.getX(i) > -0.15 && p.getX(i) < 1.15 && p.getY(i) >= 0 && p.getY(i) < 2.1 && Math.abs(p.getZ(i)) < 0.8);
  assert.equal(CELL % VINE_PIECE, 0);
});

test('two cameras have the vines around both, each once', () => {
  const tiles = Array.from({ length: 14 }, (_, i) => [tile((i - 2) * 100, 0, 0), tile((i - 2) * 100, -100, 0)]).flat();
  const src: VineSource = {
    tiles: (b) => tiles.filter((t) => t.box.minX < b.maxX && t.box.maxX > b.minX && t.box.minZ < b.maxZ && t.box.maxZ > b.minZ),
    drawn: () => [{ id: 'a', heights: { at: () => 500 } }],
    blocked: () => false,
    version: () => 'a',
    blockedVersion: () => 0,
    origin,
  };
  const pieces = (...xs: number[]) => {
    const vines = new Vines({ value: 0 });
    do vines.update(xs.map((x) => new Vector3(x, 502, 5)), 'lowest', src);
    while (vines.count.waiting);
    const { pieces: n } = vines.count;
    const places = vines.group.children.flatMap((m) => {
      const from = (m as unknown as { geometry: { getAttribute(n: string): { count: number; getX(i: number): number; getZ(i: number): number } } }).geometry.getAttribute('vtFrom');
      return Array.from({ length: from.count }, (_, i) => `${from.getX(i)} ${from.getZ(i)}`);
    });
    vines.dispose();
    return { n, places: new Set(places) };
  };
  const [one, other] = [pieces(5), pieces(905)];
  assert.ok(one.n > 300 && other.n > 300);
  assert.equal(pieces(5, 5).n, one.n);
  assert.equal(pieces(5, 905).n, one.n + other.n);
  const [beside, next] = [pieces(5, 45), pieces(45)];
  assert.deepEqual([...beside.places].sort(), [...new Set([...one.places, ...next.places])].sort());
  assert.ok(beside.n < one.n + next.n);
});

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import jpeg from 'jpeg-js';
import { Vector3, type BufferGeometry } from 'three';
import { gatherLeaves, LEAF_CELL, leafMips, leafyBroadleaf, leafyConifer, OUTLINES, skyShare } from './leafy-trees.ts';
import { CROWN_LOBES } from './trees.ts';

const SIDE = 2 * LEAF_CELL;
const image = jpeg.decode(readFileSync(new URL('../public/textures/leaves.jpg', import.meta.url)), { useTArray: true, maxMemoryUsageInMB: 1024 });
const level0 = gatherLeaves(image.data, SIDE);

/** The share of a cell that is covered, and the mean of a channel where it is. */
function cell(data: Uint8Array, side: number, column: number, row: number, channel = 0): { cover: number; mean: number } {
  let [covered, sum] = [0, 0];
  const half = side / 2;
  for (let y = row * half; y < (row + 1) * half; y++)
    for (let x = column * half; x < (column + 1) * half; x++) {
      const at = (y * side + x) * 4;
      if (data[at + 3]! < 128) continue;
      covered++;
      sum += data[at + channel]!;
    }
  return { cover: covered / half ** 2, mean: sum / covered };
}

test('the file holds three branches and a square of bark, each as bright as the game expects', () => {
  assert.deepEqual([image.width, image.height], [2 * SIDE, 2 * SIDE]);
  for (const [column, row] of [[0, 0], [1, 0], [0, 1]] as const) {
    const { cover, mean } = cell(level0, SIDE, column, row);
    assert.ok(cover > 0.4 && cover < 0.85, `cell ${column} ${row} covers ${cover}`);
    assert.ok(Math.abs(mean - 127) < 14, `cell ${column} ${row} is ${mean} bright`);
  }
  const bark = cell(level0, SIDE, 1, 1);
  assert.ok(bark.cover > 0.995 && Math.abs(bark.mean - 127) < 14, JSON.stringify(bark));
});

test('nothing of a branch lies outside the outline that its card is cut to', () => {
  const inside = (outline: readonly (readonly [number, number])[], u: number, v: number) =>
    outline.every(([x, y], i) => {
      const [p, q] = outline[(i + 1) % outline.length]!;
      return (p - x) * (v - y) - (q - y) * (u - x) >= -0.012;
    });
  for (const [column, row, outline] of [[0, 0, OUTLINES.leafy], [1, 0, OUTLINES.leafy], [0, 1, OUTLINES.fir]] as const) {
    let [out, all] = [0, 0];
    for (let y = 0; y < LEAF_CELL; y++)
      for (let x = 0; x < LEAF_CELL; x++) {
        if (level0[((row * LEAF_CELL + y) * SIDE + column * LEAF_CELL + x) * 4 + 3]! < 128) continue;
        all++;
        if (!inside(outline, (x + 0.5) / LEAF_CELL, 1 - (y + 0.5) / LEAF_CELL)) out++;
      }
    assert.ok(out / all < 0.002, `cell ${column} ${row}: ${out} of ${all} px`);
  }
});

test('the smaller copies cover as much as the first, down to a few pixels', () => {
  const mips = leafMips(level0, SIDE);
  assert.equal(mips.length, Math.log2(SIDE) + 1);
  for (const [column, row] of [[0, 0], [1, 0], [0, 1]] as const) {
    const want = cell(level0, SIDE, column, row).cover;
    for (let i = 1; SIDE >> i >= 32; i++) {
      const { cover, mean } = cell(mips[i]!, SIDE >> i, column, row);
      assert.ok(Math.abs(cover - want) < 0.05, `cell ${column} ${row}, copy ${i}: ${cover}, not ${want}`);
      assert.ok(Math.abs(mean - 127) < 20);
    }
  }
});

/** The corners of a shape with their cards spread out as far as they reach. */
function* corners(g: BufferGeometry): Generator<{ at: Vector3; reach: number; color: number[]; normal: Vector3; uv: number[] }> {
  const [p, n, c, uv, twig] = ['position', 'normal', 'color', 'uv', 'twig'].map((name) => g.getAttribute(name)!);
  for (let i = 0; i < p!.count; i++)
    yield { at: new Vector3().fromBufferAttribute(p!, i), reach: Math.hypot(twig!.getX(i), twig!.getY(i)), color: [c!.getX(i), c!.getY(i), c!.getZ(i)], normal: new Vector3().fromBufferAttribute(n!, i), uv: [uv!.getX(i), uv!.getY(i)] };
}

test('the shapes are whole, as large as the painted trees, and simpler farther away', () => {
  const shapes = { broadleaf: [0, 1].map((d) => leafyBroadleaf(CROWN_LOBES, d as 0 | 1)), conifer: [0, 1].map((d) => leafyConifer(d as 0 | 1)) };
  for (const [name, list] of Object.entries(shapes)) {
    const [high, wide] = name === 'broadleaf' ? [13.5, 6] : [18.6, 4.6];
    for (const g of list) {
      let top = 0;
      for (const { at, reach, color, normal, uv } of corners(g)) {
        assert.ok([...at.toArray(), ...normal.toArray(), ...color, ...uv, reach].every(Number.isFinite), name);
        assert.ok(Math.abs(normal.length() - 1) < 1e-4);
        assert.ok(color[0]! > 0 && color[0]! <= 1 && color[1]! > 0.4 && color[1]! < 1.6 && [0, 1, 2, 3].includes(color[2]!), `${name}: ${color.join(' ')}`);
        assert.ok(uv.every((v) => v >= 0 && v <= 1));
        assert.ok(Math.hypot(at.x, at.z) + (color[2] === 3 ? 0 : reach) < wide + 1.6 && at.y > -1, `${name} at ${at.toArray().join(' ')}`);
        top = Math.max(top, at.y);
      }
      assert.ok(top < high && top > high - 5, `${name} is ${top} m high`);
      assert.ok(Array.from(g.index!.array).every((i) => i < g.getAttribute('position').count));
    }
    assert.ok(list[1]!.index!.count < 0.55 * list[0]!.index!.count, `${name}: ${list.map((g) => g.index!.count / 3).join(' and ')} triangles`);
  }
});

test('the middle of a crown sees less of the sky than its rim, and its top more than its underside', () => {
  const [middle, rim, top, below] = [new Vector3(0, 8.4, 0), new Vector3(4, 8.4, 0), new Vector3(0, 12.6, 0), new Vector3(0, 4.6, 0)].map((p) => skyShare(p, CROWN_LOBES));
  assert.ok(middle! < 0.25 && rim! > 2 * middle! && top! > below! && top! <= 1, [middle, rim, top, below].join(' '));
});

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { readBlocks, StitchedWorld } from '../../viewer/stitch.ts';
import type { NavGraphFile } from '../map/world/nav-format.ts';
import { buildCornerBlocks, CORNER_BLOCKS, type CornerBlocks } from './test-blocks.ts';

let out: string;
let res: CornerBlocks;
before(async () => {
  out = mkdtempSync(path.join(tmpdir(), 'yourmap-corner-'));
  res = await buildCornerBlocks(out, { publish: true });
});
after(() => rmSync(out, { recursive: true, force: true }));

test('the four corner blocks are built and published', () => {
  assert.deepEqual(res.blocks, CORNER_BLOCKS.map((b) => b.id));
  assert.deepEqual(readBlocks(res.mapDir).map((b) => b.id), CORNER_BLOCKS.map((b) => b.id));
  assert.deepEqual(res.published?.map((b) => b.block), res.blocks);
  for (const b of res.published!) assert.ok(b.revision && b.files > 0 && b.bytes > 0, b.block);
});

test('the stitch places them around the corner and the roads cross both boundaries', () => {
  const w = new StitchedWorld(readBlocks(path.join(out, 'ch')), '2608-1184');
  assert.deepEqual(w.skipped, []);
  const at = Object.fromEntries(w.blocks.map((b) => [b.id, `${b.col},${b.row}`]));
  assert.deepEqual(at, { '2608-1184': '0,0', '2592-1184': '-1,0', '2608-1200': '0,-1', '2592-1200': '-1,-1' });

  // the stitched frame is the start block's: the corner of the four blocks is at x = -8000, z = -8000
  const level = Math.max(...w.manifest.terrain.tiles.map((t) => t[0]));
  const tiles = w.manifest.terrain.tiles.filter((t) => t[0] === level);
  for (const x of [-2, -1, 0, 1])
    for (const y of [-2, -1, 0, 1]) {
      const t = tiles.find((q) => q[1] === x && q[2] === y);
      assert.ok(t, `terrain tile ${x}:${y} on both sides of the boundaries`);
      const route = w.route(w.manifest.terrain.files.replace('{level}', String(level)).replace('{x}', String(x)).replace('{y}', String(y)));
      assert.ok(route && w.read(route)!.byteLength > 0, `terrain file ${x}:${y}`);
    }

  const route = w.route('nav/graph.json');
  assert.ok(route);
  const g = JSON.parse(w.read(route)!.toString()) as NavGraphFile;
  // the main road is one edge across both boundary lines: its points lie on both sides of each
  let o = 0;
  const lines: [number, number][][] = [];
  for (const n of g.counts) {
    const pts: [number, number][] = [];
    let x = 0;
    let z = 0;
    for (let k = 0; k < n; k++) {
      x = k === 0 ? g.geom[o]! : x + g.geom[o + 3 * k]!;
      z = k === 0 ? g.geom[o + 1]! : z + g.geom[o + 3 * k + 1]!;
      pts.push([x / 10, z / 10]);
    }
    o += 3 * n;
    lines.push(pts);
  }
  const crosses = (axis: 0 | 1) => lines.some((l) => l.some((p) => p[axis] < -8000) && l.some((p) => p[axis] > -8000));
  assert.ok(crosses(0), 'a road across E 2608 km');
  assert.ok(crosses(1), 'a road across N 1200 km');
});

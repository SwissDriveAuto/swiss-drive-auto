import assert from 'node:assert/strict';
import { test } from 'node:test';
import { treeHeights } from './tree-heights.ts';

const tile = (id: string, level: number, x: number, z: number, side: number, children: ReturnType<typeof node>[] = []) => node(id, level, { minX: x, maxX: x + side, minZ: z, maxZ: z + side }, children);
function node(id: string, level: number, box: { minX: number; maxX: number; minZ: number; maxZ: number }, children: unknown[]) {
  return { id, level, box, children } as { id: string; level: number; box: typeof box; children: never[] };
}
const fine = [tile('a', 5, 0, 0, 500), tile('b', 5, 500, 0, 500), tile('c', 5, 0, 500, 500), tile('d', 5, 500, 500, 500)];
const roots = [tile('whole', 4, 0, 0, 1000, fine)];
/** Each tile has its own height, so one sees which was asked. */
const HEIGHTS: Record<string, number> = { whole: 100, a: 101, b: 102, c: 103, d: 104 };
const loaded = (ids: string) => (id: string) => (ids.split(' ').includes(id) ? { at: () => HEIGHTS[id] } : undefined);
const square = roots[0]!.box;

test('a large cell takes its heights from the same fine tiles as the small cells of the 3D trees', () => {
  const large = treeHeights(roots, square, loaded('whole a b c d'))!;
  assert.deepEqual([large.level, large.fineQuarters], [5, 15]);
  for (const t of fine) {
    const small = treeHeights(roots, t.box, loaded('whole a b c d'))!;
    assert.deepEqual([small.level, small.fineQuarters], [5, 0]);
    for (const [u, v] of [[0, 0], [250, 250], [499.9, 499.9]] as const) assert.equal(large.at(t.box.minX + u, t.box.minZ + v), small.at(t.box.minX + u, t.box.minZ + v));
  }
});

test('where a fine tile is not there yet, the coarse one counts, and the cell knows which quarters are fine', () => {
  const h = treeHeights(roots, square, loaded('whole b c'))!;
  assert.deepEqual([h.level, h.fineQuarters], [4, 6]);
  assert.deepEqual([h.at(10, 10), h.at(510, 10), h.at(10, 510), h.at(510, 510)], [100, 102, 103, 100]);
  assert.equal(treeHeights(roots, square, loaded('b c')), undefined);
  assert.equal(treeHeights(roots, square, loaded('a b c d'))!.at(510, 510), 104);
  assert.equal(treeHeights(roots, { minX: 2000, maxX: 3000, minZ: 0, maxZ: 1000 }, loaded('whole')), undefined);
});

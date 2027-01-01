/** Which invented buildings an object stands on. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BoxGeometry } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildingBoxes, buildingPlan, type TileBuilding } from './building-plans.ts';
import { mostlyUnder, shareUnder, type ObjectGround } from './buildings-under.ts';

/** The share under the object of a building made of blocks: the middle x, z and the size w, d of each. */
function share(blocks: readonly (readonly [number, number, number, number])[], g: Partial<ObjectGround> = {}): number | undefined {
  const walls = mergeGeometries(blocks.map(([x, z, w, d]) => new BoxGeometry(w, 8, d).translate(x, 4, z)))!;
  const b: TileBuilding = { id: 'b', walls: [0, 12 * blocks.length], roofs: [0, 0] };
  return shareUnder(() => buildingPlan(walls, undefined, b), buildingBoxes(walls, undefined, [b]), 0, { x: 0, z: 0, width: 10, length: 10, heading: 0, ...g });
}
const about = (is: number | undefined, wanted: number): void => assert.ok(is !== undefined && Math.abs(is - wanted) < 0.02, `${is} is not about ${wanted}`);

test('a small model in a large building, a large one over a shed, and one half beside it stand on it', () => {
  about(share([[0, 0, 40, 50]], { width: 20, length: 30 }), (20 * 30) / (40 * 50));
  about(share([[2, 2, 3, 3]]), 1);
  about(share([[5, 0, 10, 10]]), 0.5);
});

test('a neighbour that touches the object, or that it reaches into a little, stays', () => {
  assert.equal(share([[10, 0, 10, 10]]), undefined, 'wall to wall');
  assert.equal(share([[8, 0, 10, 10]]), undefined, 'a fifth of it');
  about(share([[7, 0, 10, 10]]), 0.3);
  assert.equal(share([[40, 0, 10, 10]]), undefined, 'far away');
});

test('the object is turned, and its width and length are not mixed up', () => {
  const long = { width: 4, length: 30 };
  assert.equal(share([[12, 0, 6, 6]], long), undefined, 'it goes from north to south');
  about(share([[12, 0, 6, 6]], { ...long, heading: 90 }), 4 / 6);
  // from the south-west to the north-east
  assert.ok(share([[8, -8, 4, 4]], { ...long, heading: 45 })! > 0.7);
  assert.equal(share([[8, 8, 4, 4]], { ...long, heading: 45 }), undefined);
});

test('a long and narrow object counts, however it is turned', () => {
  for (const heading of [0, 30, 45, 90]) about(share([[0, 0, 200, 200]], { width: 2, length: 150, heading }), 300 / 40_000);
  about(share([[0, 0, 2, 2]], { width: 300, length: 300, heading: 30 }), 1);
});

test('the outline counts, not the box or the hull around it: in a yard or in the corner of an L it stands on nothing', () => {
  const yard = [[0, -15, 40, 10], [0, 15, 40, 10], [-15, 0, 10, 20], [15, 0, 10, 20]] as const;
  assert.equal(share(yard, { width: 18, length: 18 }), undefined);
  about(share(yard, { x: 15, width: 8, length: 8 }), 64 / 1200);
  const corner = [[0, -15, 40, 10], [-15, 5, 10, 30]] as const;
  assert.equal(share(corner, { x: 5, z: 5 }), undefined);
  // (parts that lie over each other count once)
  about(share([[0, 0, 10, 10], [0, 0, 10, 10], [2, 0, 6, 10]], { x: 5 }), 0.5);
});

test('a building without a roof or a floor counts by its outline, and one that is gone does not', () => {
  const g = new BoxGeometry(10, 8, 10);
  // (the sides of a BoxGeometry: ±x, ±y, ±z)
  g.setIndex([...g.index!.array].filter((_, k) => Math.floor(k / 12) !== 1));
  const b: TileBuilding = { id: 'b', walls: [0, 8], roofs: [0, 0] };
  about(shareUnder(() => buildingPlan(g, undefined, b), buildingBoxes(g, undefined, [b]), 0, { x: 5, z: 0, width: 10, length: 10, heading: 0 }), 0.5);
  assert.equal(share([[0, 0, 0, 0]]), undefined);
});

test('an object is mostly under another one: more than half of its rectangle, however both are turned', () => {
  const g = (x: number, z: number, width: number, length: number, heading = 0): ObjectGround => ({ x, z, width, length, heading });
  for (const heading of [0, 30, 90, 200]) {
    assert.ok(mostlyUnder(g(0, 0, 20, 12, heading), g(0, 0, 20, 12, heading)), 'the same place');
    assert.ok(mostlyUnder(g(0, 0, 4, 4, heading), g(0, 0, 40, 40)), 'a small one under a large one');
    assert.ok(!mostlyUnder(g(0, 0, 40, 40, heading), g(0, 0, 4, 4)), 'a large one under a small one');
  }
  assert.ok(mostlyUnder(g(4, 0, 10, 10), g(0, 0, 10, 10)));
  assert.ok(!mostlyUnder(g(6, 0, 10, 10), g(0, 0, 10, 10)));
  assert.ok(!mostlyUnder(g(10, 0, 10, 10), g(0, 0, 10, 10)), 'wall to wall');
  // (narrow ones, from the south-west to the north-east)
  assert.ok(mostlyUnder(g(8, -8, 2, 10, 45), g(0, 0, 4, 40, 45)));
  assert.ok(!mostlyUnder(g(8, -8, 2, 10, 45), g(0, 0, 4, 40, 315)));
});

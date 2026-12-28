import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BufferAttribute, BufferGeometry, Mesh, Vector3 } from 'three';
import { cutWalls, goneWalls } from './gone-walls.ts';
import { WallBarriers } from './walls.ts';

/** A wall of 20 m along x, 0.4 m thick and 1.1 m high, on ground that rises: both sides, then the top. */
function wall(): BufferGeometry {
  const foot = (x: number) => 100 + x * 0.05;
  const p = [
    ...[[0, 0.2], [20, 0.2]].flatMap(([x, z]) => [[x!, foot(x!), z!], [x!, foot(x!) + 1.1, z!]]),
    ...[[20, -0.2], [0, -0.2]].flatMap(([x, z]) => [[x!, foot(x!), z!], [x!, foot(x!) + 1.1, z!]]),
  ];
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(p.flat()), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(p.flatMap(([x, y]) => [x!, y!])), 2));
  g.setAttribute('_wall', new BufferAttribute(new Uint8Array(p.flatMap(() => [51, 255])), 2, true));
  const quad = (a: number, b: number, c: number, d: number) => [a, b, c, a, c, d];
  g.setIndex([...quad(0, 2, 3, 1), ...quad(4, 6, 7, 5), ...quad(1, 3, 5, 7)]);
  return g;
}
const node = (geometry: BufferGeometry, sides: number) => ({ extras: { kind: 'walls' as const, tile: 't', walls: 'wall' as const, sides }, mesh: new Mesh(geometry) });

test('a part of a wall is gone, for the eye and as an obstacle, and the rest stays', () => {
  // (not convex: a piece with a corner to the inside)
  const area = goneWalls([[8, -3], [12, -3], [12, 3], [10, 1], [8, 3]]);
  const cut = cutWalls(wall(), 2, [area])!;
  assert.ok(cut);
  const at = cut.geometry.getAttribute('position');
  const index = cut.geometry.index!;
  let length = 0;
  for (let i = 0; i < index.count; i += 3) {
    const t = [0, 1, 2].map((k) => new Vector3().fromBufferAttribute(at, index.getX(i + k)));
    const x = (t[0]!.x + t[1]!.x + t[2]!.x) / 3;
    assert.ok(x < 8.001 || x > 11.999, `something at ${x}`);
    if (i < cut.sides * 6 && Math.abs(t[0]!.x - t[1]!.x) > 1e-3) length += t[0]!.distanceTo(t[1]!) * (i % 6 ? 0 : 1);
  }
  assert.ok(Math.abs(length - 2 * 16 * Math.hypot(1, 0.05)) < 1e-3, `${length}`);
  assert.deepEqual([cut.geometry.getAttribute('_wall').getX(0), cut.geometry.getAttribute('_wall').normalized], [51 / 255, true]);
  const uv = cut.geometry.getAttribute('uv');
  for (let i = 0; i < at.count; i++) assert.ok(Math.abs(uv.getX(i) - at.getX(i)) < 1e-4);

  const walls = new WallBarriers();
  walls.addTile('t', [node(cut.geometry, cut.sides)]);
  for (const side of [1, -1]) {
    for (const x of [1, 4, 6.9, 13.1, 16, 19]) assert.ok(walls.push(x, 100 + x * 0.05, side * 0.5, 0.9), `${x} ${side}: nothing stops`);
    for (const x of [9, 10, 11]) assert.equal(walls.push(x, 100 + x * 0.05, side * 0.5, 0.9), undefined, `${x} ${side}: something stops`);
  }
});

test('the open end of a cut wall stops a car, and a wall along a line inside the area is gone', () => {
  const cut = cutWalls(wall(), 2, [goneWalls([[8, -3], [12, -3], [12, 3], [8, 3]])])!;
  const walls = new WallBarriers();
  walls.addTile('t', [node(cut.geometry, cut.sides)]);
  assert.ok(walls.push(11.5, 100.6, 0, 0.9)!.x < 0);
  assert.ok(walls.push(8.5, 100.4, 0, 0.9)!.x > 0);
  assert.equal(walls.push(10, 100.5, 0, 0.9), undefined);
  // (its two halves share the line z = 0.2, where one side of the wall is)
  const all = cutWalls(wall(), 2, [goneWalls([[-5, 0.2], [10, -15], [25, 0.2], [10, 15]])])!;
  assert.deepEqual([all.sides, all.geometry.index!.count], [0, 0]);
});

test('a wall beside the area is not touched, and one inside is gone', () => {
  assert.equal(cutWalls(wall(), 2, [goneWalls([[0, 1], [20, 1], [20, 5], [0, 5]])]), undefined);
  assert.equal(cutWalls(wall(), 2, []), undefined);
  const all = cutWalls(wall(), 2, [goneWalls([[-1, -1], [21, -1], [21, 1], [-1, 1]])])!;
  assert.deepEqual([all.sides, all.geometry.index!.count], [0, 0]);
});

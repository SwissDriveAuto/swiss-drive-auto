import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Vector3 } from 'three';
import type { CollisionWorld } from './collider.ts';
import { CompositeWorld } from './world.ts';

/** A flat floor at height `y` with a wall pushing +x. */
const fake = (y: number, push?: { x: number; z: number }): CollisionWorld => ({
  groundAt: (_x, _z, fromY, depth) => (y <= fromY && y >= fromY - depth ? y : undefined),
  pushOut: () => push,
});

describe('composite world', () => {
  it('builds a part only when a query reaches its box, and takes the highest ground', () => {
    const world = new CompositeWorld();
    world.add({ name: 'low', box: { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 10 } }, make: () => fake(1) });
    world.add({ name: 'high', box: { min: { x: 5, y: 0, z: 0 }, max: { x: 10, y: 10, z: 10 } }, make: () => fake(3) });
    world.add({ name: 'far', box: { min: { x: 100, y: 0, z: 100 }, max: { x: 110, y: 10, z: 110 } }, make: () => fake(9) });
    assert.deepEqual(world.built, []);
    assert.equal(world.groundAt(2, 2, 5, 10), 1);
    assert.deepEqual(world.built, ['low']);
    assert.equal(world.groundAt(7, 2, 5, 10), 3);
    assert.equal(world.groundAt(50, 50, 5, 10), undefined);
    assert.deepEqual(world.built, ['low', 'high']);
  });

  it('sees parts that come and go where it has looked before, also through a view of some of them', () => {
    const world = new CompositeWorld();
    const box = (x: number) => ({ min: { x, y: 0, z: 0 }, max: { x: x + 10, y: 10, z: 10 } });
    const houses = world.subset((n) => n.startsWith('house'));
    const both = (x: number): (number | undefined)[] => [world, houses].map((w) => w.groundAt(x, 5, 9, 9));
    assert.deepEqual(both(5), [undefined, undefined]);
    world.add({ name: 'house 1', box: box(0), make: () => fake(3) });
    world.add({ name: 'street', box: box(0), make: () => fake(4) });
    assert.deepEqual(both(5), [4, 3]);
    houses.add({ name: 'house 2', box: box(20), make: () => fake(5) });
    assert.deepEqual([...both(25), ...both(5)], [5, 5, 4, 3]);
    world.remove('street');
    world.remove('house 2');
    assert.deepEqual([...both(25), ...both(5)], [undefined, undefined, 3, 3]);
    // and all along a line that is longer than what is kept, and at more places than are kept
    for (let k = 1; k < 9; k++) world.add({ name: `house ${k + 2}`, box: box(100 * k), make: () => ({ ...fake(k), blocks: () => k === 8 }) });
    assert.ok(world.blocks(new Vector3(-50, 5, 5), new Vector3(900, 5, 5)));
    assert.ok(!world.blocks(new Vector3(-50, 5, 5), new Vector3(790, 5, 5)));
    for (let turn = 0; turn < 2; turn++) for (let k = 1; k < 9; k++) assert.equal(world.groundAt(100 * k + 5, 5, 9, 9), k);
  });

  it('combines pushes from the parts the capsule touches', () => {
    const world = new CompositeWorld();
    const box = { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 10 } };
    world.add({ name: 'a', box, make: () => fake(0, { x: 0.1, z: 0 }) });
    world.add({ name: 'b', box, make: () => fake(0, { x: -0.05, z: 0.2 }) });
    world.add({ name: 'c', box: { min: { x: 50, y: 0, z: 50 }, max: { x: 60, y: 10, z: 60 } }, make: () => fake(0, { x: 5, z: 5 }) });
    assert.deepEqual(world.pushOut(new Vector3(5, 1, 5), new Vector3(5, 2, 5), 0.25), { x: 0.1, z: 0.2 });
    assert.equal(world.pushOut(new Vector3(30, 1, 30), new Vector3(30, 2, 30), 0.25), undefined);
  });
});

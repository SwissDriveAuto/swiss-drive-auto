import { BoxGeometry } from 'three';
import { Collider } from './collider.ts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeSpawn, stairPath } from './spawn.ts';
import { samplePlan, sampleCollider } from './test-helpers.ts';
import { followPath, Walker } from './walker.ts';

const plan = samplePlan();
const world = sampleCollider(plan);

const near = (a: number, b: number, eps = 0.02) => Math.abs(a - b) <= eps;

describe('collider', () => {
  it('finds the floor and the stair treads', () => {
    assert.ok(near(world.groundAt(2, 3, 1, 3)!, 0));
    assert.ok(near(world.groundAt(2, 3, 4, 3)!, 2.8)); // upper floor seen from above
    // lower flight: 12 risers of 0.175 from z = 5 to z = 2, treads 0.25 deep
    assert.ok(near(world.groundAt(7.35, 4.9, 1, 2)!, 0.175));
    assert.ok(near(world.groundAt(7.35, 2.1, 3, 3)!, 12 * 0.175));
  });

  it('pushes a capsule out of a wall horizontally', () => {
    const w = new Walker(world);
    w.teleport(1, 0, 3); // west outer wall face at x = 0.15
    w.step(1 / 60, -1, 0);
    assert.ok(w.position.x >= 0.15 + 0.25 - 0.01, `stopped by the wall at x = ${w.position.x}`);
    assert.ok(near(w.position.y, 0));
  });
});

describe('walker', () => {
  it('does not fly below the fly floor', () => {
    const w = new Walker(world);
    w.fly = true;
    w.position.set(0, 5, 0);
    w.flyFloor = (x) => (x > 100 ? undefined : 2);
    w.step(1 / 60, 0, 0, -10);
    assert.equal(w.position.y, 2);
    w.step(1 / 60, 200, 0, -10);
    assert.equal(w.position.y, -8);
  });

  it('stands on the spawn floor', () => {
    const s = computeSpawn(plan);
    const w = new Walker(world);
    w.teleport(s.x, s.y, s.z);
    for (let i = 0; i < 60; i++) w.step(1 / 60, 0, 0);
    assert.ok(w.onGround);
    assert.ok(near(w.position.y, 0));
  });

  it('walks up the stair to the upper floor and back down', () => {
    const stair = plan.stairs![0]!;
    const path = stairPath(stair);
    const w = new Walker(world);
    w.teleport(path[0]![0], 0, path[0]![1]);
    assert.ok(followPath(w, path), `arrived at the top, stuck at ${w.position.toArray().map((v) => v.toFixed(2)).join(', ')}`);
    assert.ok(near(w.position.y, 2.8), `upper floor height, got ${w.position.y}`);
    assert.ok(followPath(w, [...path].reverse()), 'arrived at the bottom');
    assert.ok(near(w.position.y, 0), `ground floor height, got ${w.position.y}`);
  });

  it('is stopped by the railings of the stair and the stairwell', () => {
    const w = new Walker(world);
    // from the upper floor towards the stairwell (its edge at x = 6.85)
    w.teleport(6, 2.8, 3);
    assert.ok(!followPath(w, [[7.35, 3]], { maxTime: 4 }));
    assert.ok(near(w.position.y, 2.8) && w.position.x < 6.7);
    // half way up, towards the open side of the lower flight
    w.teleport(7.35, 1.2, 3.4);
    const y = w.position.y;
    assert.ok(!followPath(w, [[6, 3.4]], { maxTime: 4 }));
    assert.ok(near(w.position.y, y) && w.position.x > 6.9);
  });

  it('walks through the inner door but not through a window', () => {
    const w = new Walker(world);
    // inner wall at x = 5, door centred at z = 0.15 + 4.35
    w.teleport(3, 0, 4.5);
    assert.ok(followPath(w, [[6.2, 4.5]], { maxTime: 10 }), `through the door, stuck at ${w.position.x.toFixed(2)}`);
    w.teleport(5.75, 0, 5);
    assert.ok(followPath(w, [[5.75, 7]], { maxTime: 10 }), 'out of the front door');
    // north window L0-o4 at x = 2.5, sill 0.9: the wall below it blocks
    w.teleport(2.5, 0, 1);
    assert.ok(!followPath(w, [[2.5, -1]], { maxTime: 5 }));
    assert.ok(w.position.z > 0.15);
  });

  it('falls with gravity and lands', () => {
    const w = new Walker(world);
    w.teleport(2, 0, 3);
    w.position.y = 1.5;
    w.onGround = false;
    for (let i = 0; i < 120; i++) w.step(1 / 60, 0, 0);
    assert.ok(w.onGround && near(w.position.y, 0));
  });

  it('flies through walls when fly is on', () => {
    const w = new Walker(world);
    w.teleport(1, 0, 3);
    w.fly = true;
    w.step(1 / 60, -2, 0, 1);
    assert.ok(near(w.position.x, -1) && near(w.position.y, 1));
  });
});

describe('low openings', () => {
  function passage(sill: number, head: number): Walker {
    const w = new Walker(new Collider([
      new BoxGeometry(8, 0.2, 4).translate(0, -0.1, 0),
      new BoxGeometry(0.5, 1, 4).translate(0, head + 0.5, 0),
      new BoxGeometry(0.5, 1, 4).translate(0, sill - 0.5, 0),
    ]));
    w.teleport(-1, 0, 0);
    return w;
  }

  it('walks through a low doorway at full height', () => {
    const w = passage(0, 1.65);
    assert.equal(w.height, 1.6);
    assert.ok(followPath(w, [[1, 0]]));
  });

  it('requires crouching under a lintel and refuses to stand or jump through it', () => {
    const w = passage(0, 1);
    assert.ok(!followPath(w, [[0, 0]], { maxTime: 1 }));
    w.toggleCrouch();
    assert.ok(followPath(w, [[0, 0]], { tolerance: 0.01 }));
    assert.ok(!w.toggleCrouch());
    w.jump();
    for (let i = 0; i < 60; i++) {
      w.step(1 / 60, 0, 0);
      assert.ok(w.position.y + w.height <= 1);
    }
    assert.ok(followPath(w, [[1, 0]]));
    assert.ok(w.toggleCrouch());
    assert.ok(!w.crouched);
  });

  it('jumps onto a sill and crosses a window while crouched', () => {
    const w = passage(0.9, 2);
    w.toggleCrouch();
    w.jump();
    for (let i = 0; i < 120; i++) w.step(1 / 60, 0.02, 0);
    assert.ok(w.position.x > 0.6);
    assert.ok(w.onGround && near(w.position.y, 0));
  });
});

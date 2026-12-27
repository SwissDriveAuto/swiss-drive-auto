import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { placeBeside, type PlaceWorld } from './split-place.ts';

/** A straight road along z, `half` m to each side of x = 0. */
const road = (half: number, over: Partial<PlaceWorld> = {}): PlaceWorld => ({ road: (x, z) => ({ x: 0, z, yaw: 0, distance: Math.abs(x), half }), ground: () => 100, free: () => true, ...over });
const at = { x: 1.5, y: 100, z: 0, yaw: 0 };

describe('the place of the second vehicle', () => {
  it('is in the other lane of a wide road', () => {
    assert.deepEqual(placeBeside(at, road(3)), { x: -1.5, y: 100, z: 0, yaw: 0 });
  });

  it('is behind the first one on a narrow road, in its lane', () => {
    assert.deepEqual(placeBeside({ ...at, x: 0.5 }, road(1.5)), { x: 0.5, y: 100, z: 8, yaw: 0 });
  });

  it('is not in a wall, nor on the other side of one', () => {
    const wall = road(3, { free: (p) => p.x > 0 && p.z < 1 });
    assert.deepEqual(placeBeside(at, wall), { x: 1.5, y: 100, z: -8, yaw: 0 });
    assert.equal(placeBeside(at, road(3, { free: () => false })), undefined);
  });

  it('is on the same level', () => {
    const p = placeBeside(at, road(3, { ground: (x) => (x < 0 ? 96 : 100) }));
    assert.equal(p?.z, 8);
  });

  it('is beside the first one off the road, too', () => {
    const p = placeBeside(at, road(3, { road: () => undefined }));
    assert.deepEqual(p, { x: -1.5, y: 100, z: 0, yaw: 0 });
  });
});

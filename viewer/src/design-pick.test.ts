import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { pickNearest, rampBox, rayBox, rayGate, rayGround, type XYZ } from './design-pick.ts';
import { DEFAULT_RAMP, type Ramp } from './ramp.ts';

const down = { x: 0, y: -1, z: 0 };

describe('picking the designer objects along a ray', () => {
  it('hits a gate on its arch and its ground line, not through its opening', () => {
    // a gate 10 m wide at the origin facing north (yaw 0: forward is −z), the eye 20 m south
    const fwd = { x: 0, y: 0, z: -1 };
    const gate = (eye: { x: number; y: number; z: number }) => rayGate(eye, fwd, { x: 0, z: 0, yaw: 0 }, 10, 0);
    assert.equal(gate({ x: 0, y: 5, z: 20 }), 20, 'the top of the arch');
    assert.equal(gate({ x: 5, y: 0.5, z: 20 }), 20, 'a foot of the arch');
    assert.equal(gate({ x: 2, y: 0.2, z: 20 }), 20, 'the line on the ground');
    assert.equal(gate({ x: 0, y: 2, z: 20 }), undefined, 'through the opening');
    assert.equal(gate({ x: 8, y: 2, z: 20 }), undefined, 'beside the arch');
    assert.equal(rayGate({ x: 0, y: 5, z: 20 }, { x: 0, y: 0, z: 1 }, { x: 0, z: 0, yaw: 0 }, 10, 0), undefined, 'behind the eye');
  });

  it('turns the gate with the yaw', () => {
    // yaw 90°: forward is −x, the arch spans z −2…2
    const fwd = { x: -1, y: 0, z: 0 };
    assert.equal(rayGate({ x: 10, y: 2, z: 0 }, fwd, { x: 0, z: 0, yaw: Math.PI / 2 }, 4, 0), 10, 'the top');
    assert.equal(rayGate({ x: 10, y: 1, z: 0 }, fwd, { x: 0, z: 0, yaw: Math.PI / 2 }, 4, 0), undefined, 'the opening');
  });

  it('covers a ramp from its foot to its top edge', () => {
    const ramp: Ramp = { ...structuredClone(DEFAULT_RAMP), x: 0, z: 0, yaw: 0, length: 10, width: 4 } as Ramp;
    const box = rampBox(ramp, 100);
    assert.ok(rayBox({ x: 0, y: 150, z: -9 }, down, box) !== undefined, 'over the top end (forward is −z)');
    assert.equal(rayBox({ x: 0, y: 150, z: 3 }, down, box), undefined, 'behind the foot');
  });

  it('picks the nearest hit within the range', () => {
    const items = [-40, -10].map((z) => ({ item: z === -10 ? 'near' : 'far', hit: (o: XYZ, d: XYZ) => rayGate(o, d, { x: 0, z, yaw: 0 }, 10, 0) }));
    const eye = { x: 0, y: 5, z: 0 };
    const fwd = { x: 0, y: 0, z: -1 };
    assert.equal(pickNearest(eye, fwd, items, 100)?.item, 'near');
    assert.equal(pickNearest(eye, fwd, items, 5), undefined);
  });
});

describe('the ground under a ray', () => {
  const s = Math.SQRT1_2;
  it('is found near and far, on a slope, and not beyond the range or where there is none', () => {
    const near = rayGround({ x: 0, y: 12, z: 0 }, { x: 0, y: -s, z: -s }, () => 10, 500)!;
    assert.ok(Math.abs(near.z + 2) < 0.01 && Math.abs(near.y - 10) < 0.01);
    // a hill that rises as fast as one goes: the ray looks straight ahead
    const hill = rayGround({ x: 0, y: 50, z: 0 }, { x: 1, y: 0, z: 0 }, (x) => x / 2, 500)!;
    assert.ok(Math.abs(hill.x - 100) < 0.01);
    assert.equal(rayGround({ x: 0, y: 50, z: 0 }, { x: 1, y: 0, z: 0 }, (x) => x / 2, 90), undefined);
    assert.equal(rayGround({ x: 0, y: 12, z: 0 }, { x: 0, y: 1, z: 0 }, () => 10, 500), undefined, 'the sky');
    assert.equal(rayGround({ x: 0, y: 12, z: 0 }, { x: 0, y: -1, z: 0 }, () => undefined, 500), undefined);
  });
});

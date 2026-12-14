import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BODY_SHELL, CABIN_SHELL, curve, loft } from './car.ts';
import { CAR } from './vehicle.ts';

describe('car model', () => {
  it('draws a smooth curve through its knots and holds the end values', () => {
    const c = curve([
      [0, 1],
      [1, 3],
      [3, 2],
    ]);
    assert.equal(c(-1), 1);
    assert.equal(c(0), 1);
    assert.ok(Math.abs(c(1) - 3) < 1e-9);
    assert.equal(c(5), 2);
    assert.ok(c(0.5) > 1 && c(0.5) < 3.2);
  });

  it('lofts a closed shell within the car size', () => {
    const g = loft(BODY_SHELL, 10, 12);
    const p = g.getAttribute('position');
    assert.equal(p.count, 11 * 12 + 2);
    assert.equal(g.getIndex()!.count, (10 * 12 * 2 + 2 * 12) * 3);
    g.computeBoundingBox();
    const b = g.boundingBox!;
    assert.ok(b.max.x <= CAR.width / 2 + 0.05 && b.min.x >= -CAR.width / 2 - 0.05, 'about as wide as the car');
    assert.ok(Math.abs(b.max.z - CAR.length / 2) < 1e-6 && Math.abs(b.min.z + CAR.length / 2) < 1e-6, 'as long as the car');
    assert.ok(b.min.y > 0.1 && b.max.y < 1, 'clear of the ground, below the roof');
    for (let i = 0; i < p.count * 3; i++) assert.ok(Number.isFinite(p.array[i]));
  });

  it('keeps the roof under 1.3 m', () => {
    const g = loft(CABIN_SHELL, 10, 12);
    g.computeBoundingBox();
    assert.ok(g.boundingBox!.max.y < 1.3 && g.boundingBox!.max.y > 1.1);
  });
});

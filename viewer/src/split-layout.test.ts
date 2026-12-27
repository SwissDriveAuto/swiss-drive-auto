import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { partsOf, VIEW_ANGLE, viewAngle } from './split-layout.ts';

describe('the parts of the screen', () => {
  it('gives one person all of it', () => {
    assert.deepEqual(partsOf(1, 1281, 720), [{ x: 0, y: 0, width: 1281, height: 720 }]);
  });

  it('puts two people side by side on a wide screen, else one above the other, without a gap', () => {
    assert.deepEqual(partsOf(2, 1281, 720), [
      { x: 0, y: 0, width: 641, height: 720 },
      { x: 641, y: 0, width: 640, height: 720 },
    ]);
    assert.deepEqual(partsOf(2, 1000, 801), [
      { x: 0, y: 0, width: 1000, height: 401 },
      { x: 0, y: 401, width: 1000, height: 400 },
    ]);
  });

  it('keeps the angle of the camera, but never looks wider than a usual screen', () => {
    assert.ok(Math.abs(viewAngle(0.9) - VIEW_ANGLE) < 1e-9);
    const across = (aspect: number) => Math.tan((viewAngle(aspect) * Math.PI) / 360) * aspect;
    assert.ok(Math.abs(across(3) - across(16 / 9)) < 1e-9);
  });
});

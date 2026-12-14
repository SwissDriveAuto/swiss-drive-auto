import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BEHIND, newPlace, placeGuide, type GuideFrame } from './guide.ts';

const FRAME: GuideFrame = { left: 0.06, right: 0.94, top: 0.1, bottom: 0.7 };
const TAN = Math.tan((70 * Math.PI) / 360);
const ASPECT = 16 / 9;
const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

describe('the guide to the next gate', () => {
  it('sits on the gate when it is on screen', () => {
    const p = placeGuide(0, 0, -50, TAN, ASPECT, FRAME, newPlace());
    assert.equal(p.on, true);
    near(p.x, 0.5);
    near(p.y, 0.5);
    const right = placeGuide(10, 5, -50, TAN, ASPECT, FRAME, newPlace());
    assert.equal(right.on, true);
    assert.ok(right.x > 0.5 && right.y < 0.5, 'right and up');
  });

  it('is pinned to the frame edge, pointing at it, when it is ahead but off screen', () => {
    // far to the right, a little ahead
    const p = placeGuide(100, 0, -20, TAN, ASPECT, FRAME, newPlace());
    assert.equal(p.on, false);
    near(p.x, FRAME.right);
    assert.ok(p.y >= FRAME.top && p.y <= FRAME.bottom);
    assert.ok(p.angle > 0 && p.angle < Math.PI, `points right: ${p.angle}`);
    // high above (a gate up a steep slope)
    const up = placeGuide(0, 100, -20, TAN, ASPECT, FRAME, newPlace());
    near(up.y, FRAME.top);
    near(up.angle, 0);
  });

  it('points left or right and back when it is behind to one side', () => {
    const l = placeGuide(-30, 0, 20, TAN, ASPECT, FRAME, newPlace());
    assert.equal(l.on, false);
    near(l.x, FRAME.left);
    assert.ok(l.angle < -Math.PI / 2 && l.angle > -Math.PI, `left and back: ${l.angle}`);
    const r = placeGuide(30, 0, 20, TAN, ASPECT, FRAME, newPlace());
    near(r.x, FRAME.right);
    assert.ok(r.angle > Math.PI / 2 && r.angle < Math.PI);
    assert.ok(r.y >= (FRAME.top + FRAME.bottom) / 2 && r.y <= FRAME.bottom, 'lower half of the frame');
  });

  it('sits at the bottom pointing down when it is straight behind', () => {
    const p = placeGuide(1, 0, 50, TAN, ASPECT, FRAME, newPlace());
    assert.equal(p.on, false);
    near(p.x, (FRAME.left + FRAME.right) / 2);
    near(p.y, FRAME.bottom);
    near(p.angle, Math.PI);
    assert.ok(Math.atan2(1, -50) > BEHIND);
  });

  it('moves smoothly from the side edge ahead to the side edge behind', () => {
    const a = placeGuide(50, 0, -0.01, TAN, ASPECT, FRAME, newPlace());
    const b = placeGuide(50, 0, 0.01, TAN, ASPECT, FRAME, newPlace());
    near(a.x, b.x);
    near(a.y, b.y, 0.01);
    near(a.angle, b.angle, 0.01);
  });

  it('writes into the object it is given', () => {
    const out = newPlace();
    assert.equal(placeGuide(0, 0, -10, TAN, ASPECT, FRAME, out), out);
  });
});

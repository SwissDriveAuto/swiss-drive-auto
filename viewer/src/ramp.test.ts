import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BoostTracker, boostTarget, checkRamp, isPad, MAX_BOOST_SPEED, rampGround, rampRise, rampSurface, type Ramp } from './ramp.ts';
import { Problems } from './race-model.ts';

/** An invented ramp: foot at (0, 0), rising northwards (−z) over 10 m at 15°. */
const ramp: Ramp = { x: 0, z: 0, yaw: 0, length: 10, width: 4, angle: 15, boost: { mode: 'off', value: 50 } };
const flat = { foot: 100, top: 100 };

describe('ramps', () => {
  it('rise from the foot to the top edge', () => {
    const rise = rampRise(ramp);
    assert.ok(Math.abs(rise - 10 * Math.tan((15 * Math.PI) / 180)) < 1e-9);
    assert.equal(rampSurface(ramp, flat, 0, 0), 100);
    assert.ok(Math.abs(rampSurface(ramp, flat, 0, -5)! - (100 + rise / 2)) < 1e-9);
    assert.ok(Math.abs(rampSurface(ramp, flat, 1.9, -10)! - (100 + rise)) < 1e-9);
    assert.equal(rampSurface(ramp, flat, 0, 0.1), undefined, 'behind the foot');
    assert.equal(rampSurface(ramp, flat, 0, -10.1), undefined, 'beyond the top edge: the car flies');
    assert.equal(rampSurface(ramp, flat, 2.1, -5), undefined, 'beside it');
  });

  it('follow sloping ground under them', () => {
    assert.ok(Math.abs(rampSurface(ramp, { foot: 100, top: 98 }, 0, -10)! - (98 + rampRise(ramp))) < 1e-9);
  });

  it('are ground for wheels driving up, not for a car beside the high part', () => {
    const atTop = 100 + rampRise(ramp);
    assert.ok(rampGround(ramp, flat, 0, -1, 100) !== undefined, 'at the foot from the road');
    assert.ok(rampGround(ramp, flat, 0, -9, atTop - 0.3) !== undefined, 'on it near the top');
    assert.equal(rampGround(ramp, flat, 0, -9.9, 100), undefined, 'the high back from the road: a wall, not a step');
  });

  it('boost by a percentage, to a target speed or by an added speed', () => {
    const kmh = (v: number) => v / 3.6;
    assert.ok(Math.abs(boostTarget({ mode: 'percent', value: 50 }, kmh(40)) - kmh(60)) < 1e-9);
    assert.ok(Math.abs(boostTarget({ mode: 'target', value: 100 }, kmh(40)) - kmh(100)) < 1e-9);
    assert.ok(Math.abs(boostTarget({ mode: 'target', value: 100 }, kmh(120)) - kmh(120)) < 1e-9, 'never slower');
    assert.ok(Math.abs(boostTarget({ mode: 'add', value: 50 }, kmh(40)) - kmh(90)) < 1e-9);
    assert.equal(boostTarget({ mode: 'off', value: 50 }, kmh(40)), kmh(40));
    assert.equal(boostTarget({ mode: 'add', value: 2000 }, kmh(200)), MAX_BOOST_SPEED, 'capped at 2000 km/h');
  });

  it('boost once per pass, only driving up', () => {
    const r: Ramp = { ...ramp, boost: { mode: 'add', value: 50 } };
    const t = new BoostTracker();
    const on = () => true;
    // driving north (vz < 0) up the ramp
    assert.ok(t.update([r], 0, -1, 0, -10, 10, on));
    assert.equal(t.update([r], 0, -3, 0, -10, 10, on), undefined, 'once per pass');
    assert.equal(t.update([r], 0, -30, 0, -10, 10, on), undefined, 'left it');
    assert.ok(t.update([r], 0, -1, 0, -10, 10, on), 'the next pass boosts again');
    t.reset();
    assert.equal(t.update([r], 0, -1, 0, 10, 10, on), undefined, 'driving down it');
    assert.equal(t.update([r], 0, -1, 0, -10, 10, () => false), undefined, 'wheels not on it (flying over)');
  });

  it('at 0° are a flat boost pad: on the ground all along, boosting once when driven over', () => {
    const pad: Ramp = { ...ramp, angle: 0, boost: { mode: 'add', value: 50 } };
    const p = new Problems();
    checkRamp(pad, 'ramps[0]', p);
    assert.equal(p.list.length, 0, p.list.join('; '));
    assert.ok(isPad(pad) && !isPad(ramp));
    assert.equal(rampRise(pad), 0);
    assert.equal(rampSurface(pad, flat, 0, -9.9), 100, 'no lip at the end: nothing to jump from');
    assert.equal(rampGround(pad, flat, 0, -9.9, 100), undefined, 'the road under it stays the ground');
    const t = new BoostTracker();
    assert.ok(t.update([pad], 0, -1, 0, -10, 10, () => true), 'driven over in its direction');
    t.reset();
    assert.equal(t.update([pad], 0, -1, 0, 10, 10, () => true), undefined, 'not against it');
  });
});

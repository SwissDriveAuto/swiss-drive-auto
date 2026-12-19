import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BoostTracker, boostTarget, checkRamp, isPad, LaunchTracker, MAX_BOOST_SPEED, RAMP_LIP, RAMP_REACH, rampGround, rampPush, rampReach, rampRise, rampSurface, type Ramp } from './ramp.ts';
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

  it('are walls for vehicles only where the surface is out of reach above the wheels', () => {
    const steep: Ramp = { ...ramp, angle: 45 };
    const top = 100 + rampRise(steep);
    // beyond the high back, on the road: pushed away from it (north, −z)
    const back = rampPush(steep, flat, 0, 100, -10.5, 0.9);
    assert.ok(back && back.z < -0.3 && Math.abs(back.x) < 1e-9, 'the back is a wall');
    // beside the high part: pushed out sideways (east, +x)
    const side = rampPush(steep, flat, 2.5, 100, -8, 0.9);
    assert.ok(side && side.x > 0.3 && Math.abs(side.z) < 1e-9, 'the high side is a wall');
    // driving up it, at the lip with the body past the top edge, and beside the low part near the foot
    assert.equal(rampPush(steep, flat, 0, 100, 0.5, 0.9), undefined, 'at the foot');
    assert.equal(rampPush(steep, flat, 0, 100 + 5, -5, 0.9), undefined, 'on it');
    assert.equal(rampPush(steep, flat, 0, top - 0.2, -10.4, 0.9), undefined, 'leaving the top edge');
    assert.equal(rampPush(steep, flat, 2.5, 100, -1, 0.9), undefined, 'beside the low part (it can be driven onto)');
    // fallen inside the high part: out through the nearest edge (here the east side)
    const inside = rampPush(steep, flat, 1.8, 100, -8, 0.9);
    assert.ok(inside && inside.x > 0.9, 'out of the wedge');
    // under it (a road below), far from it, and a flat pad: nothing
    assert.equal(rampPush(steep, flat, 0, 90, -10.5, 0.9), undefined, 'under it');
    assert.equal(rampPush(steep, flat, 5, 100, -8, 0.9), undefined, 'clear of it');
    assert.equal(rampPush({ ...steep, angle: 0 }, flat, 0, 100, -5, 0.9), undefined, 'a pad');
    // turned: the push turns with it
    const turned = rampPush({ ...steep, yaw: Math.PI / 2 }, flat, -10.5, 100, 0, 0.9);
    assert.ok(turned && turned.x < -0.3 && Math.abs(turned.z) < 1e-9, 'a ramp rising west pushes a car beyond its back further west');
  });

  it('reach further up when steeper, and go on past the top edge only for wheels on them', () => {
    assert.ok(Math.abs(rampReach({ ...ramp, angle: 0 }) - RAMP_REACH) < 1e-9);
    assert.ok(rampReach({ ...ramp, angle: 70 }) > rampReach({ ...ramp, angle: 45 }) && rampReach({ ...ramp, angle: 45 }) > rampReach(ramp));
    const steep: Ramp = { ...ramp, angle: 70 };
    const grade = Math.tan((70 * Math.PI) / 180);
    // driving onto it: the middle on the road, the front wheels 1.3 m up it
    assert.ok(rampGround(steep, flat, 0, -1.3, 100) !== undefined, 'the front wheels find it from the road');
    // at the lip: the plane goes on for wheels on it, not for a car flying over or one on the road
    const top = 100 + 10 * grade;
    assert.ok(Math.abs(rampGround(steep, flat, 0, -10 - RAMP_LIP / 2, top)! - (100 + (10 + RAMP_LIP / 2) * grade)) < 1e-9, 'past the lip, on it');
    assert.equal(rampGround(steep, flat, 0, -10 - RAMP_LIP / 2, top + 5), undefined, 'flying over the lip');
    assert.equal(rampGround(steep, flat, 0, -10 - RAMP_LIP - 0.1, top), undefined, 'beyond the lip');
  });

  it('launch vehicles off the top edge at their angle, with any boost in progress', () => {
    const steep: Ramp = { ...ramp, angle: 60 };
    const set = [{ ramp: steep, base: flat }];
    const grade = Math.tan((60 * Math.PI) / 180);
    const t = new LaunchTracker();
    // on it near the top, going north at 20 m/s and 3 m/s east
    assert.equal(t.update(set, { x: 0, y: 100 + 9.5 * grade, z: -9.5, vx: 3, vz: -20, grounded: true }), undefined, 'not while on it');
    const l = t.update(set, { x: 0, y: 100 + 10.2 * grade, z: -10.2, vx: 3, vz: -20, grounded: false });
    assert.ok(l, 'leaving the top edge');
    assert.ok(Math.abs(l.vz + 20 * Math.cos(Math.PI / 3)) < 1e-9 && Math.abs(l.vy - 20 * Math.sin(Math.PI / 3)) < 1e-9, 'its speed up the ramp along the ramp');
    assert.equal(l.vx, 3, 'its speed across kept');
    assert.equal(t.update(set, { x: 0, y: 120, z: -12, vx: 3, vz: -20, grounded: false }), undefined, 'once');
    // a boost to 50 m/s in progress: reached at once
    t.update(set, { x: 0, y: 100 + 9.5 * grade, z: -9.5, vx: 0, vz: -20, grounded: true });
    const b = t.update(set, { x: 0, y: 100 + 10.2 * grade, z: -10.2, vx: 0, vz: -20, grounded: false, boost: 50 });
    assert.ok(b && Math.abs(Math.hypot(b.vz, b.vy) - 50) < 1e-9, 'with the whole boost');
    // off a side halfway up, going down it, or a pad: no launch
    t.update(set, { x: 1.9, y: 100 + 5 * grade, z: -5, vx: 5, vz: -20, grounded: true });
    assert.equal(t.update(set, { x: 2.1, y: 100 + 5 * grade, z: -5, vx: 5, vz: -20, grounded: false }), undefined, 'over a side');
    t.update(set, { x: 0, y: 100 + 0.5 * grade, z: -0.5, vx: 0, vz: 20, grounded: true });
    assert.equal(t.update(set, { x: 0, y: 100, z: 0.2, vx: 0, vz: 20, grounded: false }), undefined, 'down it');
    const pad = [{ ramp: { ...ramp, angle: 0 }, base: flat }];
    t.update(pad, { x: 0, y: 100, z: -9.9, vx: 0, vz: -20, grounded: true });
    assert.equal(t.update(pad, { x: 0, y: 100, z: -10.1, vx: 0, vz: -20, grounded: false }), undefined, 'a pad');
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

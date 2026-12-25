import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { newRace, type PackageStamp } from './race-model.ts';
import { carLimits, estimateLine, isDetour, estimateRace, formatEstimate } from './race-time.ts';

const stamp: PackageStamp = { format: 'test', version: 1, data: '' };

/** A straight line of `m` metres along x. */
const straight = (m: number): number[] => [0, 0, m, 0];

/** A square of side `m`, corner to corner (sharp 90° bends). */
const square = (m: number, laps = 1): number[] => {
  const out = [0, 0];
  for (let l = 0; l < laps; l++) out.push(m, 0, m, m, 0, m, 0, 0);
  return out;
};

describe('race time estimate', () => {
  it('accelerates towards the top speed on a long straight', () => {
    const car = carLimits(300);
    assert.ok(car.accel(0) > 5);
    const e = estimateLine(straight(10_000), 300);
    assert.ok(Math.abs(e.length - (10_000)) < 0.5);
    assert.ok(e.top * 3.6 > 260);
    assert.ok(e.top * 3.6 < 330);
    // slower than flat out at the top speed all the way, faster than at 200 km/h
    assert.ok(e.seconds > 10_000 / (300 / 3.6));
    assert.ok(e.seconds < 10_000 / (200 / 3.6));
  });

  it('a lower top speed takes longer', () => {
    assert.ok(estimateLine(straight(5000), 150).seconds > estimateLine(straight(5000), 300).seconds);
  });

  it('brakes for sharp bends: a square takes longer than a straight of the same length', () => {
    const sq = estimateLine(square(500), 300);
    const st = estimateLine(straight(2000), 300);
    assert.ok(Math.abs(sq.length - (2000)) < 0.5);
    assert.ok(sq.seconds > st.seconds * 1.3);
  });

  it('a U-turn is taken at a crawl', () => {
    const there = estimateLine([0, 0, 400, 0], 300).seconds;
    const back = estimateLine([0, 0, 400, 0, 0, 0], 300).seconds;
    assert.ok(back > 2 * there);
  });

  it('a race: every lap along the legs, straight lines without routes', () => {
    const r = newRace('Loop', stamp);
    r.start = { x: 0, z: 0, yaw: 0 };
    r.checkpoints = [
      { x: 500, z: 0, yaw: 0 },
      { x: 500, z: 500, yaw: 0 },
      { x: 0, z: 500, yaw: 0 },
    ];
    r.kind = 'circuit';
    r.laps = 3;
    const e = estimateRace(r, 300)!;
    assert.ok(Math.abs(e.length - (6000)) < 0.5);
    assert.ok(Math.abs(e.seconds - (estimateLine(square(500, 3), 300).seconds)) < 0.5);
  });

  it('the length: along the gates in order, all laps', () => {
    const r = newRace('L', stamp, new Date(0), () => 0.5);
    r.start = { x: 0, z: 0, yaw: 0 };
    r.checkpoints = [
      { x: 0, z: -100, yaw: 0 },
      { x: 100, z: -100, yaw: 0 },
    ];
    r.finish = { x: 100, z: 0, yaw: 0 };
    assert.ok(Math.abs(estimateRace(r, 300)!.length - 300) < 1e-6);
    r.kind = 'circuit';
    r.laps = 2;
    assert.ok(Math.abs(estimateRace(r, 300)!.length - 2 * (100 + 100 + Math.hypot(100, 100))) < 1e-6);
  });

  it('nothing to estimate without a start or a gate', () => {
    const r = newRace('Empty', stamp);
    assert.equal(estimateRace(r, 300), undefined);
    r.start = { x: 0, z: 0, yaw: 0 };
    assert.equal(estimateRace(r, 300), undefined);
  });

  it('the go-kart has its own top speed, and is faster than the car where one bend follows the other', () => {
    const e = estimateLine(straight(10_000), 130, 'kart');
    assert.ok(e.top * 3.6 > 125 && e.top * 3.6 < 137, `${e.top * 3.6} km/h`);
    assert.ok(e.seconds > estimateLine(straight(10_000), 300).seconds * 1.5);
    assert.ok(estimateLine(square(40, 5), 130, 'kart').seconds < estimateLine(square(40, 5), 300).seconds);
  });

  it('a route far longer than the gap between the gates is a detour', () => {
    assert.equal(isDetour(224, 121), false);
    assert.equal(isDetour(1131, 208), true);
  });

  it('formats rounded times', () => {
    assert.equal(formatEstimate(12), 'about 10 s');
    assert.equal(formatEstimate(184), 'about 3:05');
    assert.equal(formatEstimate(3725), 'about 1:02:05');
  });
});

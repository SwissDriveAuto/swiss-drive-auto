import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_RAMP, type Ramp } from './ramp.ts';
import { drivesTo, Landings, LONGEST_WAIT, type Lander } from './split-landing.ts';

const DT = 0.02;
/** Everybody drives north (−z), the way of a gate and a ramp with yaw 0. */
const ramp: Ramp = { ...DEFAULT_RAMP, x: 0, z: -20, yaw: 0 };
const at = (z: number, over: Partial<Lander> = {}): Lander => ({ finished: true, out: false, drives: true, grounded: true, x: 0, z, vx: 0, vz: -20, ...over });
const racing = at(200, { finished: false });

/** Looks for `s` seconds; the time when the result can come. */
function run(l: Landings, s: number, people: (time: number) => Lander[]): number | undefined {
  for (let i = 1; i * DT <= s + 1e-9; i++) {
    l.look(DT, people(i * DT));
    if (l.done) return i * DT;
  }
  return undefined;
}

describe('the result of a race on the split screen', () => {
  it('comes at once without a ramp and with the wheels on the ground', () => {
    assert.equal(run(new Landings([]), 1, () => [at(-1), at(5, { finished: false, out: true })]), DT);
  });

  it('waits for who still races, and then not again for a jump long over', () => {
    const l = new Landings([ramp]);
    // the first one jumps between 1 and 2 s, the second one is at the finish after 5 s, on the ground, and past the ramp
    const first = (t: number) => at(-20 * t, { grounded: t < 1 || t > 2 });
    assert.equal(run(l, 4.9, (t) => [first(t), racing]), undefined);
    assert.deepEqual(l.waitsFor, [1]);
    assert.equal(run(l, 1, () => [at(-120), at(-40)]), DT);
  });

  it('waits for the landing, and a bounce is none', () => {
    const l = new Landings([]);
    const done = run(l, 5, (t) => [at(-1), at(-1, { grounded: t > 1 && !(t > 1.1 && t < 1.2) })]);
    assert.ok(done && done > 1.45 && done < 1.55, String(done));
  });

  it('a small bump at the line costs a moment only, and the result never goes away again', () => {
    const l = new Landings([]);
    const done = run(l, 5, (t) => [at(-1, { grounded: t > 0.1 }), at(-1)]);
    assert.ok(done && done < 0.45, String(done));
    l.look(DT, [at(-1, { grounded: false }), at(-1, { grounded: false })]);
    assert.equal(l.done, true);
  });

  it('waits for the jump on a ramp behind the line', () => {
    const l = new Landings([ramp]);
    // 20 m/s: on the ramp after 1 s, in the air from 1.5 to 2.5 s
    const done = run(l, 5, (t) => [at(-20 * t, { grounded: t < 1.5 || t > 2.5 }), at(-100)]);
    assert.ok(done && done > 2.7 && done < 2.9, String(done));
  });

  it('does not wait any more when they stop, turn away or drive past the ramp', () => {
    assert.equal(run(new Landings([ramp]), 5, (t) => [at(-10, { vz: t < 1 ? -10 : -1 })])! > 0.9, true);
    assert.equal(run(new Landings([ramp]), 5, () => [at(-10, { vz: -1 })]), DT);
    assert.equal(run(new Landings([ramp]), 5, () => [at(-10, { vx: 20, vz: -5 })]), DT);
    const past = run(new Landings([ramp]), 5, (t) => [at(-20 * t, { x: 6 })]);
    assert.ok(past && past < 1, String(past));
  });

  it('has a limit for a ramp that nobody reaches, and one for everything', () => {
    const slow = run(new Landings([ramp]), 30, () => [at(-10)]);
    assert.ok(slow && slow > 5.9 && slow < 6.1, String(slow));
    const falls = run(new Landings([]), 60, () => [at(0, { grounded: false })]);
    assert.ok(falls && Math.abs(falls - LONGEST_WAIT) < 0.05, String(falls));
  });

  it('does not wait for who is not in the vehicle', () => {
    assert.equal(run(new Landings([ramp]), 1, () => [at(-10, { drives: false, grounded: false })]), DT);
  });
});

describe('the way to a ramp', () => {
  it('counts from in front of it to its top edge, in its direction', () => {
    assert.deepEqual([50, 39, -10, -19, -25, -32, -34].map((z) => drivesTo(ramp, at(z))), [false, true, true, true, true, true, false]);
    assert.equal(drivesTo(ramp, at(-60, { vz: 20 })), false, 'from behind');
    assert.equal(drivesTo(ramp, at(-25, { x: 4 })), false, 'beside it');
    assert.equal(drivesTo({ ...ramp, angle: 0 }, at(-10)), false, 'a boost pad is no jump');
  });

  it('also for a turned ramp', () => {
    const east = { ...ramp, x: 100, z: 5, yaw: -Math.PI / 2 };
    assert.equal(drivesTo(east, { x: 70, z: 5, vx: 20, vz: 0 }), true);
    assert.equal(drivesTo(east, { x: 70, z: 5, vx: -20, vz: 0 }), false);
  });
});

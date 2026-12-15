import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BIKE_VOICE, CAR_VOICE, SoundModel } from './engine-sound.ts';
import { SURFACES, type DriveVehicle, type VehicleInput } from './vehicle.ts';

/** A vehicle heading north (yaw 0: forward is −z) at `speed` m/s, sliding sideways at `side` m/s. */
function vehicle(speed: number, opts: Partial<DriveVehicle> & { side?: number } = {}): DriveVehicle {
  const { side = 0, ...rest } = opts;
  return { kind: 'car', yaw: 0, vx: side, vz: -speed, vy: 0, grounded: true, braking: false, surface: 'paved', topSpeedScale: 1, ...rest } as DriveVehicle;
}
const gas: VehicleInput = { throttle: 1, steer: 0, handbrake: false };
const coast: VehicleInput = { throttle: 0, steer: 0, handbrake: false };

describe('engine sound', () => {
  it('revs up through the gears while accelerating and stays between idle and redline', () => {
    const m = new SoundModel(CAR_VOICE);
    const top = SURFACES.paved.topSpeed;
    const gears: number[] = [];
    const revs: number[] = [];
    let drops = 0;
    for (let t = 0; t < 30; t += 1 / 60) {
      const f = m.step(1 / 60, vehicle((t / 30) * top), gas);
      assert.ok(m.rpm >= CAR_VOICE.idle * 0.9 && m.rpm <= CAR_VOICE.redline * 1.02);
      revs.push(f.rev);
      if (revs.length > 20 && f.rev < revs.at(-21)! - 0.15 && !(revs.at(-2)! < revs.at(-22)! - 0.15)) drops++;
      if (gears.at(-1) !== m.gear) gears.push(m.gear);
    }
    assert.deepEqual(gears, [1, 2, 3, 4, 5, 6], 'shifts up one gear at a time');
    assert.ok(drops >= 4, 'the revs fall back at each shift');
  });

  it('pulls hard with the throttle and idles quietly when stopped', () => {
    const m = new SoundModel(CAR_VOICE);
    let f = m.step(0.1, vehicle(0), coast);
    for (let i = 0; i < 60; i++) f = m.step(1 / 60, vehicle(0), coast);
    assert.ok(f.rev < 0.05 && f.load < 0.2, 'idle');
    for (let i = 0; i < 30; i++) f = m.step(1 / 60, vehicle(15), gas);
    assert.ok(f.load > 0.9 && f.rev > 0.3, 'pulling');
  });

  it('revs freely in the air and thumps on landing', () => {
    const m = new SoundModel(BIKE_VOICE);
    let f = m.step(1 / 60, vehicle(10, { kind: 'bike' }), gas);
    for (let i = 0; i < 60; i++) f = m.step(1 / 60, vehicle(10, { kind: 'bike', grounded: false, vy: -8 }), gas);
    assert.ok(f.rev > 0.85, 'near the redline in the air');
    assert.equal(f.thump, 0);
    f = m.step(1 / 60, vehicle(10, { kind: 'bike' }), gas);
    assert.ok(f.thump > 0.4, 'a landing from 8 m/s');
    f = m.step(1 / 60, vehicle(10, { kind: 'bike' }), gas);
    assert.equal(f.thump, 0, 'one thump');
  });

  it('squeals in a drift on a paved road and crunches on gravel', () => {
    const m = new SoundModel(CAR_VOICE);
    assert.equal(m.step(1 / 60, vehicle(20), gas).skid, 0, 'straight: no squeal');
    assert.ok(m.step(1 / 60, vehicle(20, { side: 6 }), gas).skid > 0.6, 'sliding sideways');
    assert.ok(m.step(1 / 60, vehicle(20, { braking: true }), { throttle: 0, steer: 0, handbrake: true }).skid > 0.8, 'the handbrake');
    const g = m.step(1 / 60, vehicle(15, { surface: 'track', side: 6 }), gas);
    assert.equal(g.skid, 0);
    assert.ok(g.crunch > 0.5, 'gravel');
    assert.ok(m.step(1 / 60, vehicle(35), gas).wind > m.step(1 / 60, vehicle(10), gas).wind, 'more wind faster');
  });
});

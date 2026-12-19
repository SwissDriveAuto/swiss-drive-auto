import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LIMITS, addResult, checkRace, checkResult, crossGate, formatRaceTime, frameShift, inFrame, isSlug, newRace, playable, RaceRun, runGateLook, runGates, slugFor, stampDiffers, classResults, type PackageStamp, type RaceDoc, type RaceEvent } from './race-model.ts';

import { validateDoc } from './user-store.ts';

const STAMP: PackageStamp = { format: 'yourmap-world', version: 2, origin: { e0: 100000, n0: 200000 }, data: 'invented 2026' };
const NORTH = 0; // forward is −z

/** An invented straight road going north from z = 0 to z = −400: start at z 0, gates every 100 m, finish at −400. */
function sprint(): RaceDoc {
  const r = newRace('Test sprint', STAMP, new Date('2026-01-01T00:00:00Z'), () => 0.5);
  r.start = { x: 0, z: 0, yaw: NORTH };
  r.checkpoints = [100, 200, 300].map((d) => ({ x: 0, z: -d, yaw: NORTH }));
  r.finish = { x: 0, z: -400, yaw: NORTH };
  r.gateWidth = 10;
  return r;
}

/** Drives a straight path in steps of `step` m at `speed` m/s from (x, z0) to (x, z1); returns the events. */
function drive(run: RaceRun, x: number, z0: number, z1: number, t0: number, speed = 20, step = 0.5, xs?: (z: number) => number) {
  const events = [];
  let z = z0;
  let t = t0;
  const dir = Math.sign(z1 - z0);
  while ((z1 - z) * dir > 1e-9) {
    const nz = z + dir * Math.min(step, Math.abs(z1 - z));
    const nt = t + Math.abs(nz - z) / speed;
    events.push(...run.update(xs ? xs(z) : x, z, t, xs ? xs(nz) : x, nz, nt, dir < 0 ? 0 : Math.PI, speed));
    z = nz;
    t = nt;
  }
  return { events, t };
}

describe('gates', () => {
  const g = { x: 0, z: -100, yaw: NORTH, width: 10 };
  it('count a move that crosses the line forwards within the width', () => {
    assert.equal(crossGate(g, 0, -99, 0, -101), 0.5);
    assert.ok(crossGate(g, 4.9, -99, 4.9, -101) !== undefined);
    assert.equal(crossGate(g, 5.1, -99, 5.1, -101), undefined, 'outside the gate: a shortcut beside it');
    assert.equal(crossGate(g, 0, -101, 0, -99), undefined, 'backwards');
    assert.equal(crossGate(g, 0, -100, 0, -101), undefined, 'a move that starts on the line');
    assert.equal(crossGate(g, 0, -95, 0, -99), undefined, 'not reached');
  });

  it('work in any heading', () => {
    // a gate facing east (yaw −π/2: forward (1, 0))
    const east = { x: 50, z: 50, yaw: -Math.PI / 2, width: 6 };
    assert.ok(crossGate(east, 49, 52, 51, 52) !== undefined);
    assert.equal(crossGate(east, 49, 54, 51, 54), undefined);
  });
});

describe('a race run', () => {
  it('starts the clock when the car first moves and counts gates in order', () => {
    const run = new RaceRun(sprint());
    assert.equal(run.state, 'armed');
    assert.deepEqual(run.update(0, 0, 5, 0, -0.1, 5.1), [], 'creeping less than the start move');
    const { events, t } = drive(run, 0, -0.1, -410, 10);
    assert.equal(events[0]!.type, 'start');
    assert.equal(run.startedAt, 10);
    assert.deepEqual(
      events.map((e) => e.type),
      ['start', 'gate', 'gate', 'gate', 'finish'],
    );
    assert.equal(run.state, 'finished');
    // 400 m at 20 m/s from the first move at z −0.1 (the clock started at its beginning, z 0)
    assert.ok(Math.abs(run.finishedIn! - 400 / 20) < 0.01, String(run.finishedIn));
    assert.ok(t > 10);
    assert.equal(run.splits.length, 4);
  });

  it('does not count a skipped gate: the next one stays the skipped one', () => {
    const run = new RaceRun(sprint());
    // past gate 1 beside it (x 20), then back on the road through gates 2, 3 and the finish
    const { events } = drive(run, 0, 0, -410, 0, 20, 0.5, (z) => (z > -150 && z < -50 ? 20 : 0));
    const types = events.map((e) => e.type);
    assert.ok(!types.includes('finish'), 'no finish with a missed gate');
    assert.ok(types.includes('missed'), 'the HUD is told');
    assert.equal(run.next, 0, 'still waiting for checkpoint 1');
    // drive back and through it, then on: it counts in order
    drive(run, 0, -160, -90, 30, 20);
    const again = drive(run, 0, -90, -410, 40);
    assert.deepEqual(
      again.events.map((e) => e.type),
      ['gate', 'gate', 'gate', 'finish'],
    );
  });

  it('counts laps of a circuit at the start line', () => {
    const r = sprint();
    r.kind = 'circuit';
    r.laps = 2;
    delete r.finish;
    // a square loop: start at (0, 0) facing north, gates on the other sides
    r.checkpoints = [
      { x: 0, z: -100, yaw: 0 },
      { x: 100, z: -100, yaw: Math.PI },
    ];
    const gates = runGates(r);
    assert.equal(gates.length, 6);
    assert.deepEqual(
      gates.map((g) => [g.ref, g.lap, g.lapEnd]),
      [
        [0, 0, false],
        [1, 0, false],
        [-1, 0, true],
        [0, 1, false],
        [1, 1, false],
        [-1, 1, true],
      ],
    );
    const run = new RaceRun(r);
    const events: RaceEvent[] = [];
    let t = 0;
    const leg = (x0: number, z0: number, x1: number, z1: number) => {
      const n = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 0.5);
      for (let i = 0; i < n; i++) {
        const a = i / n;
        const b = (i + 1) / n;
        events.push(...run.update(x0 + (x1 - x0) * a, z0 + (z1 - z0) * a, t, x0 + (x1 - x0) * b, z0 + (z1 - z0) * b, t + 0.025));
        t += 0.025;
      }
    };
    for (let lap = 0; lap < 2; lap++) {
      // the first lap from the start line, then from just behind it
      leg(0, lap ? 0.01 : 0, 0, -150);
      leg(0, -150, 100, -150);
      leg(100, -150, 100, 50);
      leg(100, 50, 0, 50);
      leg(0, 50, 0, 0.01);
    }
    leg(0, 0.01, 0, -5);
    assert.deepEqual(
      events.map((e) => e.type),
      ['start', 'gate', 'gate', 'lap', 'gate', 'gate', 'finish'],
    );
  });

  it('gives split deltas against the best run and says when it is a record', () => {
    const first = new RaceRun(sprint());
    drive(first, 0, 0, -410, 0, 20);
    const best = { time: first.finishedIn!, splits: first.splits };
    const second = new RaceRun(sprint(), best);
    const { events } = drive(second, 0, 0, -410, 0, 25);
    const gate = events.find((e) => e.type === 'gate');
    assert.ok(gate && gate.type === 'gate' && gate.delta! < 0, 'faster at the first gate');
    const fin = events.find((e) => e.type === 'finish');
    assert.ok(fin && fin.type === 'finish' && fin.record && fin.delta! < 0);
  });

  it('hints when driving away from the next gate', () => {
    const run = new RaceRun(sprint());
    drive(run, 0, 0, -50, 0);
    // turn round: drive south for 5 s at 20 m/s
    const { events } = drive(run, 0, -50, 60, 10, 20);
    assert.ok(events.some((e) => e.type === 'wrong-way'));
  });
});

describe('race files', () => {
  it('accept a new race and refuse bad ones with every problem', () => {
    const r = sprint();
    assert.equal(checkRace(JSON.parse(JSON.stringify(r))).name, 'Test sprint');
    assert.throws(() => checkRace({ ...r, id: '../x' }), /id/);
    assert.throws(() => checkRace({ ...r, gateWidth: 500 }), /gateWidth/);
    assert.throws(() => checkRace({ ...r, checkpoints: [{ x: 'a', z: 0, yaw: 0 }] }), /checkpoints\[0\]\.x/);
    assert.throws(() => checkRace({ ...r, ramps: [{ x: 0, z: 0, yaw: 0, length: 10, width: 5, angle: 80, boost: { mode: 'off', value: 0 } }] }), /ramps\[0\]\.angle/);
    assert.throws(() => checkRace({ ...r, format: 'other' }), /format/);
    assert.throws(() => checkRace([]), /not an object/);
  });

  it('keep the colour of a checkpoint (warning, danger) and refuse others', () => {
    const r = sprint();
    r.checkpoints[0]!.tone = 'warning';
    r.checkpoints[1]!.tone = 'danger';
    assert.equal(checkRace(JSON.parse(JSON.stringify(r))).checkpoints[1]!.tone, 'danger');
    assert.throws(() => checkRace({ ...r, checkpoints: [{ x: 0, z: 0, yaw: 0, tone: 'pink' }] }), /checkpoints\[0\]\.tone/);
    const gates = runGates(r);
    assert.deepEqual(
      gates.map((_, i) => runGateLook(gates, i)),
      ['warning', 'danger', 'checkpoint', 'finish'],
    );
  });

  it('move into the frame of a map with another origin, by the same LV95 positions', () => {
    const r = sprint();
    r.ramps = [{ x: 0, z: -150, yaw: NORTH, length: 10, width: 5, angle: 10, boost: { mode: 'off', value: 0 } }];
    // a map whose origin lies 3 km east and 2 km north of the race's
    const now: PackageStamp = { ...STAMP, origin: { e0: 103000, n0: 202000 }, data: 'other 2027' };
    const moved = inFrame(r, now);
    // the start at E 100000, N 200000 is x −3000, z 2000 in the new frame
    assert.deepEqual(moved.start, { x: -3000, z: 2000, yaw: NORTH });
    assert.deepEqual(moved.finish, { x: -3000, z: 1600, yaw: NORTH });
    assert.deepEqual(moved.checkpoints.map((c) => c.z), [1900, 1800, 1700]);
    assert.equal(moved.ramps[0]!.z, 1850);
    assert.equal(moved.ramps[0]!.length, 10);
    assert.deepEqual(moved.package.origin, now.origin);
    assert.equal(moved.package.data, 'invented 2026', 'the data stamp stays: the gates may need a check');
    assert.equal(stampDiffers(moved.package, now), 'data');
    // back again, and nothing to do in the same frame
    assert.deepEqual(inFrame(moved, STAMP).start, r.start);
    assert.equal(inFrame(r, STAMP), r);
    assert.equal(frameShift(STAMP, { ...STAMP, origin: undefined }), undefined);
  });

  it('say when a race can be driven', () => {
    const r = sprint();
    assert.equal(playable(r), '');
    delete r.start;
    assert.match(playable(r), /start/);
  });

  it('make slugs from names', () => {
    assert.equal(slugFor('Über die Brücke!', () => 0), 'uber-die-brucke-00000');
    assert.ok(isSlug(slugFor('', () => 0.99)));
    for (const bad of ['', '-a', 'a-', 'A', 'a--b', '../x', 'a/b', 'a.json', 'x'.repeat(65)]) assert.equal(isSlug(bad), false, bad);
  });

  it('detect a different package', () => {
    assert.equal(stampDiffers(STAMP, { ...STAMP }), '');
    assert.equal(stampDiffers(STAMP, { ...STAMP, origin: { e0: 1, n0: 2 } }), 'origin');
    assert.equal(stampDiffers(STAMP, { ...STAMP, data: 'other' }), 'data');
  });

  it('a world of fewer or other blocks is the same data; a new year of a dataset is not', () => {
    const made = { ...STAMP, data: 'swissALTI3D 2021/2022/2023, SWISSIMAGE 2021/2023, swissTLM3D 2026, Building addresses 2026' };
    // two blocks of the twenty-two the race was made with: fewer years
    assert.equal(stampDiffers(made, { ...STAMP, data: 'swissALTI3D 2022, SWISSIMAGE 2023, swissTLM3D 2026' }), '');
    // a dataset the race was not made with does not count
    assert.equal(stampDiffers(made, { ...STAMP, data: 'swissALTI3D 2022, swissTLM3D 2026, swissBUILDINGS3D 3.0 Beta 2024' }), '');
    // a dataset without years in the loaded blocks (no imagery there) is no new data
    assert.equal(stampDiffers({ ...STAMP, data: 'swissALTI3D 2021/2022, SWISSIMAGE ' }, { ...STAMP, data: 'swissALTI3D 2022, SWISSIMAGE ' }), '');
    // the roads rebuilt from a newer release
    assert.equal(stampDiffers(made, { ...STAMP, data: 'swissALTI3D 2022, swissTLM3D 2027' }), 'data');
  });

  it('keep the best result and the last runs', () => {
    const a = addResult(undefined, 'r-1', STAMP, 60, [20, 40, 60], new Date('2026-01-01T00:00:00Z'));
    assert.ok(a.record);
    const b = addResult(a.doc, 'r-1', STAMP, 65, [21, 41, 65]);
    assert.ok(!b.record);
    assert.equal(b.doc.best!.time, 60);
    assert.equal(b.doc.recent.length, 2);
    const c = addResult(b.doc, 'r-1', STAMP, 55, [19, 38, 55]);
    assert.ok(c.record);
    assert.equal(checkResult(c.doc).best!.time, 55);
  });

  it('keep times to the millisecond, so every class of a longest race fits the store', () => {
    const n = LIMITS.checkpoints * LIMITS.laps.max + LIMITS.laps.max;
    const splits = Array.from({ length: n }, (_, i) => 1000 + i * 1.234567891234 + 0.000123456789);
    let doc = addResult(undefined, 'r-1', STAMP, splits[n - 1]!, splits).doc;
    assert.equal(doc.best!.splits[1], 1001.235, 'milliseconds');
    for (const c of [{ vehicle: 'bike', trees: true }, { vehicle: 'car', trees: false }, { vehicle: 'bike', trees: false }] as const) doc = addResult(doc, 'r-1', STAMP, splits[n - 1]!, splits, new Date(), c).doc;
    for (let i = 0; i < 25; i++) doc = addResult(doc, 'r-1', STAMP, 9999.999, splits).doc;
    assert.doesNotThrow(() => validateDoc('results', 'r-1', doc));
  });

  it('compare against another best when the class changes (its splits only when the gates match)', () => {
    const race = newRace('Invented sprint', STAMP);
    race.start = { x: 0, z: 0, yaw: 0 };
    race.checkpoints.push({ x: 0, z: -100, yaw: 0 }, { x: 0, z: -200, yaw: 0 });
    const n = runGates(race).length;
    const splits = (t: number) => Array.from({ length: n }, (_, i) => ((i + 1) * t) / n);
    const run = new RaceRun(race, { time: 30, splits: splits(30) });
    run.useBest({ time: 20, splits: splits(20) });
    assert.deepEqual(run.best, { time: 20, splits: splits(20) });
    run.useBest({ time: 25, splits: [1] });
    assert.deepEqual(run.best, { time: 25, splits: [] }, 'other gates: the time only');
    run.useBest(undefined);
    assert.equal(run.best, undefined);
  });

  it('keep results per class: a bike or treeless time never replaces the car record, old files count as car with trees', () => {
    const t = new Date('2026-01-01T00:00:00Z');
    const bikeT = { vehicle: 'bike', trees: true } as const;
    const car = addResult(undefined, 'r-1', STAMP, 60, [60], t);
    const bike = addResult(car.doc, 'r-1', STAMP, 50, [50], t, bikeT);
    assert.ok(bike.record, 'the first bike time is the bike record');
    assert.equal(bike.doc.best!.time, 60, 'the car record stays');
    assert.equal(bike.doc.recent.length, 1, 'the car runs stay');
    assert.equal(classResults(bike.doc, bikeT)!.best!.time, 50);
    const slower = addResult(bike.doc, 'r-1', STAMP, 70, [70], t, bikeT);
    assert.ok(!slower.record);
    assert.deepEqual(classResults(slower.doc, bikeT)!.recent.map((r) => r.time), [70, 50]);
    assert.equal(checkResult(structuredClone(slower.doc)).bike!.best!.time, 50, 'validates');
    // without trees: classes of their own
    const bare = addResult(slower.doc, 'r-1', STAMP, 40, [40], t, { vehicle: 'car', trees: false });
    assert.ok(bare.record, 'the first time without trees is that class record');
    assert.equal(bare.doc.best!.time, 60, 'the car record with trees stays');
    assert.equal(classResults(bare.doc, { vehicle: 'car', trees: false })!.best!.time, 40);
    assert.equal(classResults(bare.doc, { vehicle: 'bike', trees: false }), undefined);
    assert.equal(checkResult(structuredClone(bare.doc)).classes!['car-notrees']!.best!.time, 40, 'validates');
    assert.throws(() => checkResult({ ...bare.doc, classes: { car: { recent: [] } } }), /classes\.car/);
    assert.throws(() => checkResult({ ...bare.doc, classes: { 'car-notrees': 3 } }), /classes\.car-notrees/);
    // a file written before the motorbike and the classes: everything is the car's with trees
    const old = structuredClone(car.doc);
    assert.equal(classResults(checkResult(old), { vehicle: 'car', trees: true })!.best!.time, 60);
    assert.equal(classResults(old, bikeT), undefined);
    assert.equal(classResults(old, { vehicle: 'car', trees: false }), undefined);
    assert.throws(() => checkResult({ ...car.doc, bike: { recent: 'x' } }), /bike\.recent/);
    assert.throws(() => checkResult({ ...car.doc, bike: 3 }), /bike/);
  });


  it('format times', () => {
    assert.equal(formatRaceTime(83.456), '1:23.46');
    assert.equal(formatRaceTime(-1.5, true), '−1.50');
    assert.equal(formatRaceTime(0.25, true), '+0.25');
  });
});

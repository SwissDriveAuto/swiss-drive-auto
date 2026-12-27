import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkGhost, decodeGhost, encodeGhost, ghostId, ghostVehicle, GhostPlayer, GhostRecorder, GHOST_RATE, makeGhost, type GhostPose } from './ghost.ts';
import { isSlug } from './race-model.ts';

const STAMP = { format: 'yourmap-world', version: 2, data: 'invented' };

/** An invented drive: a circle of 200 m radius at 25 m/s. */
const poseAt = (t: number): GhostPose => {
  const a = (t * 25) / 200;
  return { x: 200 * Math.cos(a), y: 300 + Math.sin(t), z: 200 * Math.sin(a), yaw: -a, pitch: 0.05 * Math.sin(t), roll: -0.02 };
};

describe('ghost car', () => {
  it('keeps a ghost per vehicle: the car under the race id, the bike beside it', () => {
    const samples = [poseAt(0), poseAt(0.1)];
    const car = makeGhost('hill-climb-a1b2c', 12, samples, STAMP);
    const bike = makeGhost('hill-climb-a1b2c', 11, samples, STAMP, new Date(), { vehicle: 'bike', trees: true });
    assert.equal(car.id, 'hill-climb-a1b2c');
    assert.equal(car.vehicle, undefined, 'car ghosts are written as before');
    assert.equal(ghostVehicle(checkGhost(car)), 'car');
    assert.equal(bike.id, 'hill-climb-a1b2c-bike');
    assert.ok(isSlug(bike.id));
    assert.equal(ghostVehicle(checkGhost(bike)), 'bike');
    assert.equal(ghostId('x'.repeat(64), { vehicle: 'bike', trees: true }).length, 63, 'a long id still fits');
    const kart = makeGhost('hill-climb-a1b2c', 11, samples, STAMP, new Date(), { vehicle: 'kart', trees: false, realistic: true });
    assert.equal(kart.id, 'hill-climb-a1b2c-kart-notrees-obs');
    assert.equal(ghostVehicle(checkGhost(kart)), 'kart');
    assert.throws(() => checkGhost({ ...bike, vehicle: 'tractor' }), /vehicle/);
  });

  it('keeps a ghost per class: without trees beside the one with trees', () => {
    const samples = [poseAt(0), poseAt(0.1)];
    const car = makeGhost('hill-climb-a1b2c', 14, samples, STAMP, new Date(), { vehicle: 'car', trees: false });
    const bike = makeGhost('hill-climb-a1b2c', 13, samples, STAMP, new Date(), { vehicle: 'bike', trees: false });
    assert.equal(car.id, 'hill-climb-a1b2c-car-notrees');
    assert.equal(bike.id, 'hill-climb-a1b2c-bike-notrees');
    assert.ok(isSlug(car.id) && isSlug(bike.id));
    assert.equal(checkGhost(car).trees, false);
    assert.equal(checkGhost(bike).vehicle, 'bike');
    const ids = new Set([ghostId('r-a1b2c'), ghostId('r-a1b2c', { vehicle: 'bike', trees: true }), car.id, bike.id].map((id) => id.replace('hill-climb-a1b2c', 'r-a1b2c')));
    assert.equal(ids.size, 4, 'four classes, four ids');
    assert.equal(ghostId('x'.repeat(64), { vehicle: 'bike', trees: false }).length, 63, 'a long id still fits');
    assert.throws(() => checkGhost({ ...car, trees: true }), /trees/);
    const cut = ghostId(`${'a'.repeat(50)}-abcde`, { vehicle: 'car', trees: false });
    assert.ok(isSlug(cut), `a cut id is still a slug: ${cut}`);
  });

  it('keeps the ghosts of realistic races apart, and never cuts the id of a race made by the viewer', () => {
    const realistic = { vehicle: 'bike', trees: false, realistic: true } as const;
    const g = makeGhost('hill-climb-a1b2c', 13, [poseAt(0), poseAt(0.1)], STAMP, new Date(), realistic);
    assert.equal(g.id, 'hill-climb-a1b2c-bike-notrees-obs');
    assert.equal(checkGhost(g).realistic, true);
    assert.throws(() => checkGhost({ ...g, realistic: false }), /realistic/);
    const longest = `${'a'.repeat(40)}-abcde`;
    assert.equal(ghostId(longest, realistic), `${longest}-bike-notrees-obs`);
    assert.ok(isSlug(ghostId(longest, realistic)));
  });

  it('records at a fixed rate from the frames it is fed', () => {
    const rec = new GhostRecorder();
    for (let i = 0; i <= 600; i++) rec.push(i / 60, poseAt(i / 60));
    assert.equal(rec.samples.length, 10 * GHOST_RATE + 1);
    const s = rec.samples[55]!;
    assert.ok(Math.abs(s.x - poseAt(5.5).x) < 0.05, 'interpolated between frames');
  });

  it('encodes and decodes to the centimetre and a ten-thousandth of a radian', () => {
    const samples = Array.from({ length: 300 }, (_, i) => poseAt(i / GHOST_RATE));
    const out = decodeGhost(encodeGhost(samples), samples.length);
    samples.forEach((p, i) => {
      const q = out[i]!;
      for (const k of ['x', 'y', 'z'] as const) assert.ok(Math.abs(p[k] - q[k]) <= 0.005 + 1e-9, `${k} ${i}`);
      for (const k of ['yaw', 'pitch', 'roll'] as const) assert.ok(Math.abs(Math.atan2(Math.sin(p[k] - q[k]), Math.cos(p[k] - q[k]))) <= 0.00005 + 1e-9, `${k} ${i}`);
    });
  });

  it('keeps a ten-minute run under 200 kB', () => {
    const samples = Array.from({ length: 600 * GHOST_RATE }, (_, i) => poseAt(i / GHOST_RATE));
    const doc = makeGhost('invented-race', 600, samples, STAMP);
    const bytes = JSON.stringify(doc).length;
    assert.ok(bytes < 200_000, `${bytes} bytes`);
    assert.equal(checkGhost(JSON.parse(JSON.stringify(doc))).count, 6000);
    assert.throws(() => checkGhost({ ...doc, count: 5999 }), /length/);
  });

  it('replays by time, between samples', () => {
    const samples = Array.from({ length: 101 }, (_, i) => poseAt(i / GHOST_RATE));
    const p = new GhostPlayer(samples);
    assert.equal(p.duration, 10);
    assert.ok(Math.abs(p.at(2.05)!.x - poseAt(2.05).x) < 0.05);
    assert.deepEqual(p.at(99), samples[100], 'held at the end');
  });
});

/** What a run tells of its gates. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Driving } from './drive.ts';
import { RaceAttempt, type AttemptHost } from './race-attempt.ts';
import { newRace, RaceRun, type PackageStamp, type RaceDoc } from './race-model.ts';
import { RoadNetwork } from './roadnet.ts';

const STAMP: PackageStamp = { format: 'yourmap-world', version: 2, origin: { e0: 2600000, n0: 1200000 }, data: 'invented 2026' };

/** Drives `race` along `path` (x, z) from before gate `from`, and gives what the host was told. */
function drive(race: RaceDoc, path: [number, number][], from = 0): unknown[] {
  const told: unknown[] = [];
  const host: AttemptHost = {
    stamp: STAMP, now: () => 0, builds: () => [], trees: () => true, obstaclesStand: () => false, rumble: () => undefined, best: () => undefined,
    started: () => void told.push('start'), passed: (a, gate, time) => void told.push([gate, a.run.gates.length, time > 0]),
    gates: () => undefined, finished: () => void told.push('finish'), rules: () => undefined, classChanged: () => undefined,
  };
  const driving = new Driving({ roads: new RoadNetwork([]), obstacles: { pushOut: () => undefined }, terrainHeightAt: () => 0 });
  driving.vehicle.position.set(path[0]![0], 0, path[0]![1]);
  const run = new RaceRun(race);
  run.next = from;
  const a = new RaceAttempt(host, driving, { race, run, counts: true, opts: {}, fromGate: from || undefined, pose: { x: 0, z: 0, yaw: 0 }, driver: undefined, trees: true, realistic: false });
  for (const [x, z] of path.slice(1)) {
    driving.vehicle.position.set(x, 0, z);
    a.step(1 / 60);
  }
  return told;
}

const base = { ...newRace('sample', STAMP), start: { x: 0, z: 0, yaw: 0 } };
const sprint: RaceDoc = { ...base, checkpoints: [{ x: 0, z: -100, yaw: 0 }, { x: 0, z: -200, yaw: 0 }], finish: { x: 0, z: -300, yaw: 0 } };

test('each gate before the finish is told once, with how many there are; the last one is the finish', () => {
  assert.deepEqual(drive(sprint, [[0, 0], [0, -50], [0, -101], [0, -150], [0, -201], [0, -301]]), ['start', [0, 3, true], [1, 3, true], 'finish']);
});

test('a missed gate is not told, nor one after it, until the vehicle comes back to it', () => {
  assert.deepEqual(drive(sprint, [[0, 0], [500, -50], [500, -150], [0, -190], [0, -201]]), ['start']);
  assert.deepEqual(drive(sprint, [[0, 0], [500, -50], [500, -150], [0, -190], [0, -201], [500, -150], [0, -90], [0, -101]]), ['start', [0, 3, true]]);
});

test('the end of a lap is a gate, and a test drive goes on with the number of its gate', () => {
  const circuit: RaceDoc = { ...base, kind: 'circuit', laps: 2, checkpoints: [{ x: 0, z: -100, yaw: 0 }] };
  const lap: [number, number][] = [[0, -50], [0, -101], [500, -100], [500, 50], [0, 50], [0, -1]];
  assert.deepEqual(drive(circuit, [[0, 0], ...lap, ...lap]), ['start', [0, 4, true], [1, 4, true], [2, 4, true], 'finish']);
  assert.deepEqual(drive(sprint, [[0, -150], [0, -160], [0, -201]], 1), ['start', [1, 3, true]]);
});

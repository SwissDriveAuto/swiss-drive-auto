import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { newRace, type PackageStamp, type RaceDoc } from './race-model.ts';
import { CORRIDOR_MARGIN, raceCorridor } from './race-corridor.ts';

const stamp: PackageStamp = { format: 'yourmap-world', version: 2, origin: { e0: 2_700_000, n0: 1_100_000 }, data: 'test' };
const race = (patch: Partial<RaceDoc>): RaceDoc => ({ ...newRace('corridor', stamp), ...patch });
const pose = (x: number, z: number) => ({ x, z, yaw: 0 });

/** Distance from (e, n) to the nearest circle's centre minus its radius: ≤ 0 when covered. */
function slack(areas: ReturnType<typeof raceCorridor>, e: number, n: number): number {
  return Math.min(...areas.map((a) => Math.hypot(a.e - e, a.n - n) - a.radius));
}

/** Points on the segment a→b (scene coordinates) and `margin` m to the side of it, as LV95. */
function around(a: { x: number; z: number }, b: { x: number; z: number }, margin: number, steps = 200): [number, number][] {
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  const nx = -(b.z - a.z) / len;
  const nz = (b.x - a.x) / len;
  const out: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const x = a.x + ((b.x - a.x) * i) / steps;
    const z = a.z + ((b.z - a.z) * i) / steps;
    for (const side of [-1, 0, 1]) out.push([stamp.origin!.e0 + x + nx * margin * side, stamp.origin!.n0 - (z + nz * margin * side)]);
  }
  return out;
}

describe('raceCorridor', () => {
  it('has nothing for a race without a start or without an origin', () => {
    assert.deepEqual(raceCorridor(race({})), []);
    assert.deepEqual(raceCorridor(race({ start: pose(0, 0), package: { ...stamp, origin: undefined as never } })), []);
    assert.deepEqual(raceCorridor(race({ start: pose(0, 0) }), 0), []);
  });

  it('places scene coordinates on the map (x east, z south)', () => {
    const [a] = raceCorridor(race({ start: pose(100, -40) }));
    assert.equal(a!.e, 2_700_100);
    assert.equal(a!.n, 1_100_040);
  });

  it('covers a straight sprint, the margin on both sides', () => {
    const start = pose(0, 0);
    const finish = pose(1000, 0);
    const areas = raceCorridor(race({ start, kind: 'sprint', checkpoints: [], finish }));
    for (const [e, n] of around(start, finish, CORRIDOR_MARGIN)) assert.ok(slack(areas, e, n) <= 1e-6, `${e},${n} not covered`);
    // not wasteful: about one circle per margin along the leg
    assert.ok(areas.length <= 1000 / CORRIDOR_MARGIN + 2);
  });

  it('covers an L-shaped course through its corner gate', () => {
    const start = pose(0, 0);
    const corner = pose(800, 0);
    const finish = pose(800, 600);
    const areas = raceCorridor(race({ start, kind: 'sprint', checkpoints: [corner], finish }));
    for (const [a, b] of [[start, corner], [corner, finish]] as const) for (const [e, n] of around(a, b, CORRIDOR_MARGIN)) assert.ok(slack(areas, e, n) <= 1e-6, `${e},${n} not covered`);
    // the outside of the corner, a margin from the gate in every direction
    for (let k = 0; k < 360; k += 15) {
      const t = (k * Math.PI) / 180;
      assert.ok(slack(areas, stamp.origin!.e0 + 800 + Math.cos(t) * CORRIDOR_MARGIN, stamp.origin!.n0 - Math.sin(t) * CORRIDOR_MARGIN) <= 1e-6);
    }
  });

  it('covers a gate near a tile corner with a disc of its own, whatever the tiles are', () => {
    // a gate 3 m from the corner of four 500 m tiles: the margin around it reaches all four
    const e = 2_700_500 - 3;
    const n = 1_100_000 - 500 + 3;
    const gate = pose(e - stamp.origin!.e0, stamp.origin!.n0 - n);
    const areas = raceCorridor(race({ start: pose(gate.x - 40, gate.z), kind: 'sprint', checkpoints: [], finish: gate }));
    for (const [de, dn] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) assert.ok(slack(areas, e + de * CORRIDOR_MARGIN * 0.7, n + dn * CORRIDOR_MARGIN * 0.7) <= 1e-6);
  });

  it('brings a circuit back to its start, once whatever the laps', () => {
    const start = pose(0, 0);
    const areas = raceCorridor(race({ start, kind: 'circuit', laps: 5, checkpoints: [pose(600, 0), pose(600, 600)] }));
    // the last leg returns to the start
    assert.ok(slack(areas, stamp.origin!.e0 + 300, stamp.origin!.n0 - 300) <= 0, 'the diagonal back is covered');
    assert.equal(raceCorridor(race({ start, kind: 'circuit', laps: 1, checkpoints: [pose(600, 0), pose(600, 600)] })).length, areas.length);
  });

  it('a wider margin gives a wider corridor', () => {
    const r = race({ start: pose(0, 0), kind: 'sprint', checkpoints: [], finish: pose(1000, 0) });
    assert.ok(raceCorridor(r, 300)[0]!.radius > raceCorridor(r, 150)[0]!.radius);
  });
});

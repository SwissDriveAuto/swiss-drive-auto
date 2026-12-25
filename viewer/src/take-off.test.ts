/** Outside a race a bump lifts a vehicle on every slope, and an ordinary road does not (take-off.ts). Made-up roads. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Bike } from './bike.ts';
import { Driving } from './drive.ts';
import { RoadNetwork } from './roadnet.ts';
import { Vehicle, type VehicleEnv, type VehicleKind } from './vehicle.ts';

/** The height of a road at `s` m along it. */
type Road = (s: number) => number;

interface Jump {
  /** Where it began, m along the road, and how long and how high over the road it was, s and m. */
  at: number;
  time: number;
  height: number;
}

interface Options {
  race?: boolean;
  /** Raises the top speed, which cuts the steps of the physics into more parts. */
  scale?: number;
  /** After every step. */
  look?: (v: Vehicle | Bike) => void;
}

/** Drives `length` m of the road straight on, held at `kmh` on the ground; the jumps on the way. */
function drive(kind: VehicleKind, road: Road, kmh: number, length: number, { race = false, scale = 3, look }: Options = {}): { jumps: Jump[]; vehicle: Vehicle | Bike } {
  const env: VehicleEnv = { groundAt: (_x, z) => road(-z), surfaceAt: () => 'paved' };
  const v = kind === 'car' ? new Vehicle(env) : new Bike(env);
  v.raceRules = race;
  v.topSpeedScale = scale;
  v.place(0, 0, 0);
  v.vz = -kmh / 3.6;
  const jumps: Jump[] = [];
  let jump: Jump | undefined;
  v.onStep = (dt) => {
    const at = -v.position.z;
    if (v.grounded) {
      v.vz = -kmh / 3.6;
      jump = undefined;
    } else {
      if (!jump) jumps.push((jump = { at, time: 0, height: 0 }));
      jump.time += dt;
      jump.height = Math.max(jump.height, v.position.y - road(at));
    }
    look?.(v);
  };
  while (-v.position.z < length) {
    v.update(1 / 60, { throttle: 0.5, steer: 0, handbrake: false });
    assert.ok(!(v instanceof Bike && v.crash), 'no crash');
  }
  return { jumps, vehicle: v };
}

/** A road of a slope with one bump `height` m high and `length` m long after 60 m. */
const bump =
  (slope: number, height = 0.6, length = 14): Road =>
  (s) =>
    500 + slope * s + (s > 60 && s < 60 + length ? (height / 2) * (1 - Math.cos((2 * Math.PI * (s - 60)) / length)) : 0);

/** A road with random heights (`spread` m up and down) every `every` m, straight between them: rougher than the driving profile of a map. */
function uneven(slope: number, spread: number, every: number): Road {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const heights = Array.from({ length: 2000 }, () => (random() * 2 - 1) * spread);
  return (s) => {
    const i = Math.max(0, Math.floor(s / every));
    const f = Math.max(0, s / every - i);
    return 500 + slope * s + heights[i]! * (1 - f) + heights[i + 1]! * f;
  };
}

const KINDS = ['car', 'bike'] as const;
const SLOPES = [-0.1, 0, 0.05, 0.1];

describe('taking off outside a race', () => {
  for (const kind of KINDS)
    for (const kmh of [80, 120])
      it(`a bump lifts the ${kind} at ${kmh} km/h as well uphill as on the flat and downhill`, () => {
        const jumps = SLOPES.map((slope) => {
          const { jumps } = drive(kind, bump(slope), kmh, 300);
          assert.equal(jumps.length, 1, `one jump at ${slope * 100} % (${jumps.length})`);
          return jumps[0]!;
        });
        const flat = jumps[1]!;
        for (const [i, j] of jumps.entries()) {
          const what = `at ${SLOPES[i]! * 100} %: ${j.time.toFixed(2)} s, ${j.height.toFixed(2)} m; on the flat ${flat.time.toFixed(2)} s, ${flat.height.toFixed(2)} m`;
          assert.ok(j.time > 0.5 && Math.abs(j.time - flat.time) < 0.1 * flat.time, what);
          assert.ok(Math.abs(j.height - flat.height) < 0.15 * flat.height && j.height < 1.4, what);
        }
      });

  it('a higher speed lifts it more, a crawl not at all', () => {
    for (const kind of KINDS) {
      const heights = [80, 120, 200].map((kmh) => drive(kind, bump(0.05), kmh, 400).jumps[0]!.height);
      assert.ok(heights[0]! < heights[1]! && heights[1]! < heights[2]!, heights.join(' '));
      assert.equal(drive(kind, bump(0.05), 25, 100).jumps.length, 0);
    }
  });

  it('does not hop on a road with small random heights', () => {
    for (const kind of KINDS)
      for (const slope of [-0.1, 0, 0.1])
        for (const [spread, every] of [[0.01, 2], [0.03, 5], [0.05, 10]] as const)
          for (const kmh of [50, 120, 250]) assert.equal(drive(kind, uneven(slope, spread, every), kmh, 1500).jumps.length, 0, `${kind}, ${slope * 100} %, ±${spread} m every ${every} m, ${kmh} km/h`);
  });

  it('does not depend on the length of a step', () => {
    for (const kind of KINDS) {
      const [long, short] = [3, 12].map((scale) => drive(kind, bump(0.05), 100, 300, { scale }).jumps[0]!);
      assert.ok(Math.abs(long!.time - short!.time) < 0.03 && Math.abs(long!.height - short!.height) < 0.04, `${kind}: ${JSON.stringify([long, short])}`);
    }
  });

  it('falls off an edge, and is put onto a step without a jump', () => {
    for (const kind of KINDS)
      for (const kmh of [10, 50, 120]) {
        const { jumps } = drive(kind, (s) => (s > 40 ? 500 : 501), kmh, 100);
        assert.ok(jumps.length >= 1 && jumps[0]!.at > 38 && jumps[0]!.time > 0.2, `${kind} at ${kmh} km/h: ${JSON.stringify(jumps)}`);
        assert.equal(drive(kind, (s) => (s > 40 ? 500.15 : 500), kmh, 100).jumps.length, 0, `${kind} at ${kmh} km/h up a kerb`);
      }
  });

  it('stays on the ground where nothing is known ahead', () => {
    const v = new Vehicle({ groundAt: (_x, z) => (z < -68 ? undefined : bump(0)(-z)), surfaceAt: () => 'paved' });
    v.topSpeedScale = 3;
    v.place(0, 0, 0);
    v.vz = -120 / 3.6;
    for (let i = 0; i < 300; i++) {
      v.update(1 / 60, { throttle: 0, steer: 0, handbrake: false });
      assert.ok(v.grounded);
    }
    assert.ok(v.position.z > -68);
  });
});

describe('in a race', () => {
  it('the bump lifts nothing, as in every race before', () => {
    for (const kind of KINDS) for (const slope of [0, 0.05, 0.1]) assert.equal(drive(kind, bump(slope), 120, 200, { race: true }).jumps.length, 0);
  });

  it('the rule does not change during a flight, only from the landing on', () => {
    for (const kind of KINDS) {
      const road: Road = (s) => bump(0.05)(s) + bump(0)(s - 200) - 500;
      /** The heights of the first flight; the switch changes in its middle. */
      const flight = (change: boolean) => {
        const heights: number[] = [];
        const { jumps } = drive(kind, road, 120, 400, {
          look(v) {
            if (-v.position.z > 200) return;
            if (!v.grounded) heights.push(v.position.y, v.vy, v.pitch);
            if (change && v.airTime > 0.3) v.raceRules = true;
          },
        });
        return { heights, count: jumps.length };
      };
      const [same, changed] = [flight(false), flight(true)];
      assert.deepEqual(changed.heights, same.heights);
      assert.deepEqual([same.count, changed.count], [2, 1], 'the second bump lifts only without the race');
    }
  });

  it('the switch counts for both vehicles', () => {
    const d = new Driving({ roads: new RoadNetwork([]), terrainHeightAt: () => 0, obstacles: { pushOut: () => undefined } });
    assert.deepEqual([d.car.raceRules, d.bike.raceRules], [false, false], 'an open world is the default');
    d.raceRules = true;
    assert.deepEqual([d.car.raceRules, d.bike.raceRules], [true, true]);
  });
});

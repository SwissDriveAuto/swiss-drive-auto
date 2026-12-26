/** Outside races every vehicle stays fast on every ground, and very steep ground holds it back (car-specs.ts `openGround`); in a race only open ground is slow (`raceGround`). Made-up ground. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Bike, BIKE_SURFACES } from './bike.ts';
import { CAR, KART_SURFACES, onSlope, openGround, raceGround, STEEP, SURFACES, type Surface } from './car-specs.ts';
import { Vehicle, type VehicleInput } from './vehicle.ts';

type Kind = 'car' | 'bike' | 'kart';
const KINDS: readonly Kind[] = ['car', 'bike', 'kart'];
/** 130 km/h on a paved road for each. */
const SCALE = { car: 1.1, bike: 1.3, kart: 1 } as const;
const GAS: VehicleInput = { throttle: 1, steer: 0, handbrake: false };

interface Options {
  /** The height at `s` m along the way. */
  height?: (s: number) => number;
  surface?: Surface | ((s: number) => Surface);
  race?: boolean;
  scale?: number;
}

function make(kind: Kind, { height = () => 0, surface = 'off', race = false, scale = SCALE[kind] }: Options = {}): Vehicle | Bike {
  const env = { groundAt: (_x: number, z: number) => height(-z), surfaceAt: (_x: number, z: number) => (typeof surface === 'string' ? surface : surface(-z)) };
  const v = kind === 'bike' ? new Bike(env) : new Vehicle(env, kind);
  v.topSpeedScale = scale;
  v.raceRules = race;
  v.place(0, 0, 0);
  return v;
}

const kmh = (v: Vehicle | Bike) => Math.hypot(v.vx, v.vz) * 3.6;
function run(v: Vehicle | Bike, seconds: number, input: VehicleInput = GAS, each?: () => void): Vehicle | Bike {
  for (let i = 0; i < seconds * 60; i++) {
    v.update(1 / 60, input);
    each?.();
  }
  return v;
}

describe('free driving off the road', () => {
  it('is fast on a flat meadow, at any top speed setting, and faster on a path and a track', () => {
    for (const [kind, least] of [['car', 110], ['bike', 110], ['kart', 100]] as const) {
      const top = (surface: Surface, scale?: number) => kmh(run(make(kind, { surface, ...(scale ? { scale } : {}) }), 40));
      const [off, path, track, paved] = [top('off'), top('path'), top('track'), top('paved')];
      assert.ok(off > least && off < path && path < track && track < paved + 0.01, `${kind}: ${[off, path, track, paved].map(Math.round).join(', ')} km/h`);
    }
    for (const kind of ['car', 'bike'] as const)
      for (const scale of [0.5, 3]) {
        const [off, paved] = (['off', 'paved'] as const).map((surface) => kmh(run(make(kind, { surface, scale }), 60)));
        assert.ok(off! > 0.85 * paved!, `${kind}, ${scale}: ${off} of ${paved} km/h`);
      }
  });

  it('goes up a meadow of 15 % at speed, and jumps after a run-up of 200 m', () => {
    for (const kind of KINDS) {
      const up = kmh(run(make(kind, { height: (s) => 0.15 * s }), 30));
      assert.ok(up > 95, `${kind}: ${up} km/h uphill`);
      const v = make(kind, { height: (s) => (s > 200 && s < 212 ? (s - 200) * 0.25 : 0) });
      let air = 0;
      run(v, 14, GAS, () => void (air = Math.max(air, v.airTime)));
      assert.ok(air > 1.5 && !(v instanceof Bike && v.crash), `${kind}: ${air} s in the air`);
      assert.ok(kmh(v) > 90, `${kind}: ${kmh(v)} km/h after the landing`);
    }
  });

  it('does not brake a vehicle that leaves a road fast, but the tyres hold less than on it', () => {
    for (const kind of KINDS) {
      const v = make(kind, { surface: (s) => (s < 50 ? 'paved' : 'off') });
      v.vz = -125 / 3.6;
      run(v, 3);
      assert.ok(v.surface === 'off' && kmh(v) > 114, `${kind}: ${kmh(v)} km/h`);
      const b = make(kind);
      b.vz = -100 / 3.6;
      run(b, 3.5, { ...GAS, throttle: -1 }, () => void (b.speed <= 0.5 && (b.vx = b.vz = 0)));
      assert.ok(-b.position.z < 45, `${kind}: stops from 100 km/h in ${-b.position.z} m`);
      const turn = (surface: Surface) => {
        const b = make(kind, { surface });
        b.vz = -80 / 3.6;
        return Math.abs(run(b, 1.5, { throttle: 0.4, steer: 1, handbrake: false }).yaw);
      };
      assert.ok(turn('off') < 0.95 * turn('paved') && turn('off') > 0.7 * turn('paved'), `${kind}: turns ${turn('off')}, on a road ${turn('paved')} rad`);
    }
  });

  it('gets no higher up a cliff than in a race, and climbs no steeper slope', () => {
    const climb = (kind: Kind, race: boolean, slope: number, speed: number) => {
      // the vehicle comes from a road at the foot
      const v = make(kind, { race, height: (s) => Math.max(0, s - 20) * slope, surface: (s) => (s < 20 ? 'paved' : 'off') });
      v.vz = -speed / 3.6;
      let top = 0;
      run(v, 20, GAS, () => void (v.grounded && (top = Math.max(top, v.position.y))));
      return top;
    };
    for (const kind of KINDS)
      for (const slope of [0.9, 1.5, 2.5]) {
        const [free, race] = [climb(kind, false, slope, 120), climb(kind, true, slope, 120)];
        assert.ok(free < race + 4, `${kind}, ${slope * 100} %: ${free} m, in a race ${race} m`);
      }
  });

  it('keeps its speed when a race begins or ends', () => {
    for (const kind of KINDS)
      for (const race of [true, false]) {
        const v = make(kind, { race });
        v.vz = -110 / 3.6;
        run(v, 0.5);
        let last = kmh(v);
        v.raceRules = !race;
        v.onStep = () => {
          assert.ok(Math.abs(kmh(v) - last) < 0.5, `${kind}: from ${last} to ${kmh(v)} km/h in one step`);
          last = kmh(v);
        };
        run(v, 2);
      }
  });
});

describe('a race off the road', () => {
  it('is as fast on a track and a path as on a paved road, and slow on open ground', () => {
    for (const kind of KINDS)
      for (const scale of kind === 'kart' ? [1] : [1, 2.5]) {
        const top = (surface: Surface) => kmh(run(make(kind, { surface, race: true, scale }), 60));
        const [paved, track, path, off] = [top('paved'), top('track'), top('path'), top('off')];
        assert.ok(track > 0.99 * paved && path > 0.99 * paved && path <= track, `${kind}: ${[paved, track, path].join(', ')} km/h`);
        assert.ok(off < 0.72 * paved, `${kind}: ${off} km/h on open ground`);
      }
  });

  it('asks for the surface by the rules of races', () => {
    for (const kind of KINDS)
      for (const race of [true, false]) {
        const asked = new Set<boolean>();
        const env = { groundAt: () => 0, surfaceAt: (_x: number, _z: number, r: boolean): Surface => (asked.add(r), 'paved') };
        const v = kind === 'bike' ? new Bike(env) : new Vehicle(env, kind);
        v.raceRules = race;
        v.place(0, 0, 0);
        run(v, 0.1);
        assert.deepEqual([...asked], [race]);
      }
  });
});

describe('the values of the grounds', () => {
  it('in a race a paved road and open ground have the slow values, a track and a path those of free driving at full speed', () => {
    for (const slow of [SURFACES, BIKE_SURFACES, KART_SURFACES]) {
      const [race, open] = [raceGround(slow), openGround(slow)];
      assert.deepEqual([race.paved, race.off], [slow.paved, slow.off]);
      for (const s of ['track', 'path'] as const) assert.deepEqual(race[s], { ...open[s], topSpeed: slow.paved.topSpeed });
    }
  });

  it('a paved road is the same outside races, and very steep ground too', () => {
    const open = openGround(SURFACES);
    assert.equal(open.paved, SURFACES.paved);
    assert.equal(CAR.surfaces, SURFACES);
    for (const s of ['track', 'path', 'off'] as const) {
      assert.equal(onSlope(open[s], SURFACES[s], 0), open[s]);
      assert.equal(onSlope(open[s], SURFACES[s], STEEP.from), open[s]);
      assert.equal(onSlope(open[s], SURFACES[s], STEEP.all), SURFACES[s]);
      const half = onSlope(open[s], SURFACES[s], (STEEP.from + STEEP.all) / 2);
      assert.ok(half.topSpeed < open[s].topSpeed && half.topSpeed > SURFACES[s].topSpeed);
    }
  });
});

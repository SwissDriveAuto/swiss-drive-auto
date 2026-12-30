/** The jump from the little hill: the same from every side, high enough from a crawl and farther with every km/h. The table: `HILL_TABLE=1 node --test viewer/src/jump-hill.test.ts`. */
import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';
import { BIKE } from './bike.ts';
import { Driving } from './drive.ts';
import { boostedSpeed, domeRise, HILL_STRENGTHS, JUMP_HILL, jumpSpeed, steepest, type JumpHill } from './jump-hill.ts';
import { RoadNetwork } from './roadnet.ts';
import { CAR, KART, type VehicleInput, type VehicleKind } from './vehicle.ts';

type Ground = (x: number, z: number) => number;
const FLAT: Ground = () => 400;
/** Rises by `grade` along −z, so that eight directions go up it, down it and across. */
const slope = (grade: number): Ground => (_x, z) => 400 - grade * z;

const KINDS = ['car', 'bike', 'kart'] as const satisfies readonly VehicleKind[];
/** The wheels before and behind the middle, half of the track, and the air under the body between the wheels, m. */
const BODY = { car: { half: CAR.wheelbase / 2, side: CAR.track / 2, under: 0.17 }, bike: { half: BIKE.wheelbase / 2, side: 0, under: 0.25 }, kart: { half: KART.wheelbase / 2, side: KART.track / 2, under: 0.05 } };
const SPEEDS = [2, 10, 30, 50, 80, 120, 200];
const DIRECTIONS = [0, 45, 90, 135, 180, 225, 270, 315];

/** The strength of the hill; for the table `STRENGTH=1` to 5. */
let used = HILL_STRENGTHS[Number(process.env['STRENGTH'] ?? 5) - 1]!;

interface Jump {
  /** At the hill, before the boost, and at the take-off, km/h. */
  from: number;
  to: number;
  /** How steeply it leaves, and its nose then, degrees. */
  angle: number;
  tilt: number;
  jumps: number;
  height: number;
  length: number;
  time: number;
  /** The least air between the hill and the wheels or the underbody, m (0: they touch, under 0: they are in it). */
  wheels: number;
  body: number;
  /** The lean at the landing, rad, and how far the nose is over (or under) the ground there. */
  roll: number;
  nose: number;
  /** The speed just after the landing, km/h, and how far it is off the line of travel, m. */
  after: number;
  off: number;
  crash: boolean;
  end: Driving;
}

interface Options {
  ground?: Ground;
  /** The way of travel, degrees. */
  way?: number;
  /** How far beside the middle, m. */
  beside?: number;
  input?: Partial<VehicleInput>;
  /** Backwards, or turned against the way of travel by so much, degrees. */
  turned?: number;
  surface?: 'paved' | 'off';
}

/** Drives over a hill at (0, 0) at `kmh`, held until its foot, then with the throttle of `input` (default: a little). */
function over(kind: VehicleKind, kmh: number, { ground = FLAT, way = 0, beside = 0, input = {}, turned = 0, surface = 'paved' }: Options = {}): Jump {
  const roads = new RoadNetwork([]);
  roads.surfaceAt = () => surface;
  const d = new Driving({ roads, obstacles: { pushOut: () => undefined }, terrainHeightAt: ground });
  const hill: JumpHill = { x: 0, z: 0, y: ground(0, 0), strength: used };
  d.hills = [hill];
  d.kind = kind;
  const v = d.vehicle;
  v.topSpeedScale = Math.max(1, kmh / 60);
  const yaw = (way * Math.PI) / 180;
  const [fx, fz] = [-Math.sin(yaw), -Math.cos(yaw)];
  const far = JUMP_HILL.radius + 4;
  v.place(-fx * far + Math.cos(yaw) * beside, -fz * far - Math.sin(yaw) * beside, yaw + (turned * Math.PI) / 180, ground(-fx * far, -fz * far));
  d.active = d.placed = true;
  v.vx = (fx * kmh) / 3.6;
  v.vz = (fz * kmh) / 3.6;
  const out: Jump = { from: kmh, to: 0, angle: 0, tilt: 0, jumps: 0, height: 0, length: 0, time: 0, wheels: Infinity, body: Infinity, roll: 0, nose: 0, after: 0, off: 0, crash: false, end: d };
  const { half, side, under } = BODY[kind];
  let crashed = false;
  if (kind !== 'bike') d[kind].onCrash = () => (crashed = true);
  let start: { x: number; z: number } | undefined;
  let clear = false;
  let nose = 0;
  /** Since the landing, s. */
  let landed = 0;
  const step = v.onStep;
  v.onStep = (dt) => {
    const p = v.position;
    const r = Math.hypot(p.x, p.z);
    // the driver holds the speed until the front wheels are at the foot of the hill
    if (!clear && v.grounded && !v.boost && r > JUMP_HILL.radius + 0.7) {
      v.vx = (fx * kmh) / 3.6;
      v.vz = (fz * kmh) / 3.6;
    } else clear = true;
    if (!v.grounded) nose = v.pitch;
    step?.(dt);
    if (!v.grounded) {
      if (!start) {
        start = { x: p.x, z: p.z };
        if (!out.jumps++) Object.assign(out, { to: Math.hypot(v.vx, v.vz) * 3.6, angle: (Math.atan2(v.vy, Math.hypot(v.vx, v.vz)) * 180) / Math.PI, tilt: (v.pitch * 180) / Math.PI });
      }
      out.time += dt;
      out.height = Math.max(out.height, p.y - ground(p.x, p.z));
    } else if (start) {
      out.length = Math.max(out.length, Math.hypot(p.x - start.x, p.z - start.z));
      out.roll = Math.max(out.roll, Math.abs(v.roll));
      if (Math.abs(nose) > Math.abs(out.nose)) out.nose = nose;
      if (!out.after) out.after = v.speed * 3.6;
      out.off = Math.abs(p.x * fz - p.z * fx);
      start = undefined;
    }
    const [hx, hz] = [-Math.sin(v.yaw), -Math.cos(v.yaw)];
    for (let f = -half; f <= half + 1e-9; f += half / 4)
      for (const s of [-side, 0, side]) {
        const [x, z] = [p.x + hx * f - hz * s, p.z + hz * f + hx * s];
        const air = p.y + f * Math.tan(v.pitch) - ground(x, z) - domeRise(Math.hypot(x, z));
        if (Math.abs(Math.abs(f) - half) < 1e-6 && Math.abs(s) === side) out.wheels = Math.min(out.wheels, air);
        else out.body = Math.min(out.body, air + under);
      }
    assert.ok(p.y > ground(p.x, p.z) - 0.05, 'not through the ground');
  };
  for (let t = 0; t < 14 + (4 * 3.6) / kmh && !(landed > 2); t += 1 / 60) {
    d.update(1 / 60, { throttle: 0.3, steer: 0, handbrake: false, lean: 0, ...(clear ? input : {}) });
    if (out.jumps && v.grounded) landed += 1 / 60;
    out.crash ||= crashed || (kind === 'bike' && !!d.bike.crash);
  }
  return out;
}

const show = (j: Jump) => `${j.from} -> ${j.to.toFixed(0)} km/h at ${j.angle.toFixed(0)}° (nose ${j.tilt.toFixed(0)}°): ${j.height.toFixed(2)} m high, ${j.length.toFixed(1)} m long, ${j.time.toFixed(2)} s, wheels ${j.wheels.toFixed(2)}, body ${j.body.toFixed(2)}, nose ${((j.nose * 180) / Math.PI).toFixed(0)}°, after ${j.after.toFixed(0)}, off ${j.off.toFixed(1)}, jumps ${j.jumps}${j.crash ? ', CRASH' : ''}`;

// other numbers to try: HILL='{"height":0.6}'
if (process.env['HILL']) Object.assign(JUMP_HILL, JSON.parse(process.env['HILL']));
if (process.env['HILL_TABLE'])
  for (const [name, ground] of [['flat', FLAT], ['up 10 %', slope(0.1)], ['down 10 %', slope(-0.1)]] as const)
    for (const kind of KINDS) for (const kmh of (process.env['HILL_SPEEDS']?.split(',').map(Number) ?? [...SPEEDS, 400])) console.log(name, kind, show(over(kind, kmh, { ground })));

const about = (a: number, b: number, share: number) => Math.abs(a - b) <= share * b;

for (const [i, strength] of HILL_STRENGTHS.entries()) describe(`the jump from the little hill, strength ${i + 1}`, () => {
  before(() => void (used = strength));
  /** How high and far the jump of `j` goes at most over flat ground: it begins about 0.6 m up on the hill, and the motorbike falls more slowly. */
  const most = (j: Jump) => Math.max(j.from + strength.boost, j.to) / 3.6;
  const highest = (j: Jump) => jumpSpeed(most(j), BIKE.airGravity, strength) ** 2 / (2 * BIKE.airGravity) + 1;
  const farthest = (j: Jump) => (2 * most(j) * jumpSpeed(most(j), BIKE.airGravity, strength)) / BIKE.airGravity + 10;

  for (const kind of KINDS) {
    it(`throws the ${kind} high enough from a crawl, and farther the faster it comes`, () => {
      const jumps = SPEEDS.map((kmh) => over(kind, kmh));
      for (const j of jumps) {
        assert.ok(j.jumps === 1 && !j.crash && j.roll < 0.1, show(j));
        assert.ok(j.height > strength.jumpHeight && j.height < highest(j), show(j));
        // steeper from a crawl, as steep as it says at speed
        assert.ok(j.angle > (j.from <= JUMP_HILL.fast ? strength.angle : strength.angleFast) - 1, show(j));
        // it lands on the wheels, straight ahead, and about as fast as it left (the air takes some in a long flight: up to a sixth after 11 s)
        assert.ok(Math.abs(j.nose) < 0.15 && j.off < 0.1 && j.after > j.to * 0.82, show(j));
        assert.ok(j.length > 24 && j.length < farthest(j), show(j));
        // the wheels follow the ground a little late, as on every road: more of it at speed, for a frame or two
        assert.ok(j.wheels > (j.from <= 80 ? -0.18 : -0.35) && j.body > (j.from <= 80 ? -0.13 : -0.3), show(j));
      }
      for (let i = 1; i < jumps.length; i++) assert.ok(jumps[i]!.to > jumps[i - 1]!.to && jumps[i]!.length > jumps[i - 1]!.length, 'faster is farther');
      assert.ok(about(jumps[6]!.to, 200 + strength.boostAtSpeed, 0.02), 'the boost is felt at speed too');
    });

    it(`is the same for the ${kind} from eight directions`, () => {
      for (const kmh of [2, 50, 120]) {
        const all = DIRECTIONS.map((way) => over(kind, kmh, { way }));
        for (const j of all) assert.ok(about(j.height, all[0]!.height, 0.02) && about(j.length, all[0]!.length, 0.02), `${show(j)} / ${show(all[0]!)}`);
      }
    });

    it(`is nearly the same for the ${kind} on a slope, up it, down it and across`, () => {
      for (const kmh of [2, 50, 120, 200])
        for (const way of DIRECTIONS) {
          const [j, flat] = [over(kind, kmh, { way, ground: slope(0.15) }), over(kind, kmh)];
          assert.ok(j.jumps === 1 && !j.crash && about(j.height, flat.height, 0.1) && about(j.length, flat.length, 0.1), `${way}°: ${show(j)} / ${show(flat)}`);
        }
    });

    it(`does nothing strange to the ${kind} beside its middle, braking, backwards and sideways`, () => {
      for (const kmh of [5, 25, 90]) {
        for (const beside of [-2.5, -1.8, 1.8, 2.5, 3.5]) {
          const j = over(kind, kmh, { beside });
          assert.ok(!j.crash && j.height < highest(j) && j.length < farthest(j), `${beside}: ${show(j)}`);
        }
        assert.ok(!over(kind, kmh, { input: { throttle: -1 } }).crash);
      }
      for (const kmh of [5, 25]) {
        const back = over(kind, kmh, { turned: 180, input: { throttle: -1 } });
        assert.ok(!back.crash && back.height < 1.2, `backwards ${show(back)}`);
        assert.ok(Math.hypot(back.end.vehicle.position.x, back.end.vehicle.position.z) > JUMP_HILL.radius, 'not stuck');
      }
      for (const kmh of [30, 150]) {
        const j = over(kind, kmh, { turned: 60 });
        assert.ok(j.height < highest(j) && (kind === 'bike' || j.roll < 0.5), `sideways ${show(j)}`);
      }
    });
  }

  it('lets nobody crash who comes at full throttle, at any top speed that the settings know', () => {
    for (const kind of KINDS)
      for (const top of [50, 100, 160, 300, 400]) {
        const d = over(kind, 5).end;
        const v = d.vehicle;
        v.topSpeedScale = top / 3.6 / (v.topSpeed / v.topSpeedScale);
        let crash = false;
        if (kind !== 'bike') d[kind].onCrash = () => (crash = true);
        for (const share of [0.3, 0.7, 1, 1.1]) {
          v.place(0, 12, 0, 400);
          v.vz = (-top * share) / 3.6;
          for (let t = 0; t < 15; t += 1 / 60) {
            d.update(1 / 60, { throttle: 1, steer: 0, handbrake: false, lean: 0 });
            crash ||= kind === 'bike' && !!d.bike.crash;
          }
          assert.ok(!crash && v.speed > 5, `${kind}, top speed ${top}, at ${share}`);
        }
      }
  });

  it('gives nothing to who passes it, has fallen or had it taken away', () => {
    for (const kind of KINDS) {
      const by = over(kind, 60, { beside: 4.2 });
      assert.ok(!by.jumps && !by.end.vehicle.boost, `${kind} beside it: ${show(by)}`);
      const d = over(kind, 2).end;
      const v = d.vehicle;
      const comes = () => {
        d.hills = [{ x: 0, z: 0, y: 400, strength: HILL_STRENGTHS[4]! }];
        v.place(0, JUMP_HILL.radius + 3, 0, 400);
        v.vz = -5;
        for (let i = 0; i < 600 && !v.boost; i++) d.update(1 / 60, { throttle: 0.3, steer: 0, handbrake: false });
        assert.ok(v.boost, `${kind}: the boost begins`);
      };
      comes();
      d.hills = [];
      for (let i = 0; i < 60; i++) d.update(1 / 60, { throttle: 0, steer: 0, handbrake: false });
      assert.ok(!v.boost && v.speed * 3.6 < 30, `${kind}: ${(v.speed * 3.6).toFixed(0)} km/h without the hill`);
    }
  });

  it('is as steep as its description says', () => assert.ok(about(steepest(), 26, 0.02), `${steepest()}`));

  it('takes one from a stop on the hill down again', () => {
    for (const kind of KINDS) {
      const d = over(kind, 2, { input: { throttle: 0, handbrake: true } }).end;
      d.vehicle.place(0.3, 0.2, 1, 401);
      assert.ok(d.vehicle.position.y > 400.2, 'it stands on it');
      for (let t = 0; t < 12; t += 1 / 60) d.update(1 / 60, { throttle: 1, steer: 0, handbrake: false });
      assert.ok(d.vehicle.position.length() > 10 && d.vehicle.grounded);
    }
  });

  it('is not there for a vehicle in a race, and never speeds one up much over its own top speed', () => {
    for (const kind of KINDS) {
      const d = over(kind, 2).end;
      const v = d.vehicle;
      assert.ok(d.groundAt(0, 0, 400)! > 400.9);
      v.raceRules = true;
      assert.equal(d.groundAt(0, 0, 400), 400);
      v.place(0, 8, 0, 400);
      for (let t = 0; t < 4; t += 1 / 60) {
        d.update(1 / 60, { throttle: 0.5, steer: 0, handbrake: false });
        assert.ok(v.grounded && !v.boost);
      }
      v.raceRules = false;
      v.topSpeedScale = 50 / 3.6 / (v.topSpeed / v.topSpeedScale);
      v.place(0, 60, 0, 400);
      let most = 0;
      for (let t = 0; t < 14; t += 1 / 60) {
        d.update(1 / 60, { throttle: 1, steer: 0, handbrake: false });
        most = Math.max(most, v.speed * 3.6);
      }
      assert.ok(most < 50 * JUMP_HILL.overTop + 1 && v.speed > 5, `${kind}: ${most.toFixed(0)} km/h, no crash`);
    }
  });

  it('gives less to who comes faster, and a slow vehicle never leaves faster than a quick one', () => {
    let last = 0;
    for (let kmh = 0; kmh <= 200; kmh += 5) {
      const out = boostedSpeed(kmh / 3.6, strength) * 3.6;
      assert.ok(out > last && out >= kmh);
      last = out;
    }
    assert.ok(about(boostedSpeed(0, strength) * 3.6, strength.boost, 1e-9) && about(boostedSpeed(100, strength) - 100, strength.boostAtSpeed / 3.6, 1e-9));
  });
});

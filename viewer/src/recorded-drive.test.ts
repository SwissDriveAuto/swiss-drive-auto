/**
 * The physics of the car and the motorbike stays the same, so that race times, records and ghosts stay valid: a drive over
 * hills with bends, a jump, a boost, a wall and (the motorbike) crashes, with uneven frame times, against the places
 * recorded with the engine before the picture was drawn between the steps (step-motion.ts).
 *
 * `RECORD=1 node --test viewer/src/recorded-drive.test.ts` prints the places and a hash over every bit of every step. A
 * change of the physics on purpose needs new numbers here, and is a change of the race times for every player.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import { Bike } from './bike.ts';
import { Vehicle, type VehicleEnv, type VehicleInput } from './vehicle.ts';

/** Hills, a bump that throws the vehicle into the air, and a wall across the way. */
const env: VehicleEnv = {
  groundAt: (x, z) => 100 + 3 * Math.sin(z / 60) + 0.8 * Math.cos(x / 25) + (z < -300 && z > -320 ? (-300 - z) * 0.25 : 0),
  surfaceAt: (x) => (Math.abs(x) < 60 ? 'paved' : 'off'),
  obstacles: { pushOut: (bottom, _top, r) => (bottom.z < -1500 + r && bottom.z > -1520 ? { x: 0, z: -1500 + r - bottom.z } : undefined) },
};

/** What the driver does at `t` s. */
const input = (t: number): VehicleInput => ({
  throttle: t % 9 > 8 ? -1 : 1,
  steer: 0.25 * Math.sin(t * 1.3),
  handbrake: t % 13 > 12.6,
  lean: t % 7 > 5 ? 0.6 : 0,
});

function drive(make: (e: VehicleEnv) => Vehicle | Bike): { places: number[][]; hash: string } {
  const v = make(env);
  const hash = createHash('sha256');
  const places: number[][] = [];
  let steps = 0;
  v.topSpeedScale = 2.5;
  v.onStep = (dt) => {
    steps++;
    const p = v.position;
    hash.update(new Float64Array([dt, p.x, p.y, p.z, v.yaw, v.pitch, v.roll, v.vx, v.vy, v.vz, v.steer, v.wheelSpin, v.airTime, v.grounded ? 1 : 0]));
  };
  v.place(0, 0, 0.05);
  let seed = 11;
  for (let i = 0, t = 0; i < 60 * 40; i++) {
    if (i === 60 * 6) v.startBoost(110, 0.25);
    const dt = 1 / 60 + (((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1) * 0.004;
    v.update(dt, input(t));
    t += dt;
    // looking at what is drawn changes nothing
    void (v as { drawn?: unknown }).drawn;
    if (i % 240 === 239) places.push([steps, v.position.x, v.position.y, v.position.z, v.yaw]);
  }
  return { places, hash: hash.digest('hex') };
}

const RECORDED: Record<'car' | 'bike', number[][]> = {
  car: [
    [1449, 9.953255106101599, 98.43061773828254, -52.63611167807189, 0.11258399929752949],
    [3110, 5.174399145426881, 107.85500075717701, -318.34314078727647, -0.015576155005853853],
    [4555, -26.904798338368504, 118.15496168460727, -599.138699297365, -0.11730627018573007],
    [5989, -43.9440343000312, 97.31739838651676, -882.1001227690526, 0.012067734635499603],
    [7411, -58.682391419326194, 98.09887144184863, -1158.7798826354494, 0.1435838413423758],
    [8842, -78.66201351896639, 102.11502781194346, -1399.4229130399199, 0.20324728807575818],
    [10276, -92.82895030661122, 100.1213891787227, -1491.891121722194, -0.09914127277240753],
    [11722, -92.62200928768009, 99.82713524455659, -1497.8500031123353, 0.0022315328073369365],
    [13153, -92.60320675791347, 99.87693213753607, -1496.831496828016, 0.040043507991847756],
    [14596, -92.69550367700508, 99.82816883759054, -1497.8546593745193, 0.08636918002464683],
  ],
  bike: [
    [1449, 32.66938464973874, 97.65142784945847, -61.24589844276544, -0.22040397245260337],
    [3098, 88.93976996233197, 111.0260641026343, -338.2823851482428, -0.19224847817180143],
    [4541, 105.26675311595324, 133.93235453584276, -604.3703165406939, -0.2933821610612107],
    [5975, 119.5890307245802, 97.12561754380246, -835.3831296029948, 0.04667130088929784],
    [7397, 116.48971689516658, 96.99279127474281, -857.3774917102112, 0.23548767408058435],
    [8828, 89.79672472861678, 100.15757402667812, -960.2938965077531, 0.6229073802051049],
    [10262, 43.31253620198683, 101.7081927234257, -1091.4298820391666, 0.2946545462701754],
    [11708, 1.6140282508819843, 98.55809654034155, -1268.87453701698, 0.07025015422903753],
    [13139, -57.85997295417325, 100.33514093576665, -1490.1695466422636, 0.09923861137898554],
    [14576, -59.49689117816464, 99.86512603826242, -1499.0500866882019, 0.0186215688859112],
  ],
};

describe('a recorded drive', () => {
  for (const [kind, make] of [['car', (e: VehicleEnv) => new Vehicle(e)], ['bike', (e: VehicleEnv) => new Bike(e)]] as const)
    it(`is the same as before, step by step: ${kind}`, () => {
      const { places, hash } = drive(make);
      if (process.env.RECORD) return console.log(kind, hash, `[\n${places.map((p) => `    [${p.join(', ')}],`).join('\n')}\n  ]`);
      assert.equal(places.length, RECORDED[kind].length);
      places.forEach((p, i) => p.forEach((n, j) => assert.ok(Math.abs(n - RECORDED[kind][i]![j]!) < 1e-6, `after ${p[0]} steps: ${p.join(', ')}, recorded ${RECORDED[kind][i]!.join(', ')}`)));
    });
});

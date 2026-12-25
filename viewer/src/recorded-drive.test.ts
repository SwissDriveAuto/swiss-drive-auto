/**
 * The physics of the car and the motorbike stays the same, so that race times, records and ghosts stay valid: a drive over
 * hills with bends, a jump, a boost, a wall and (the motorbike) crashes, with uneven frame times, against the places
 * recorded with the engine before the picture was drawn between the steps (step-motion.ts); and a drive downhill over
 * bumps and off a ramp, recorded before the vehicles took off by their flight outside races (take-off.ts).
 *
 * `RECORD=1 node --test viewer/src/recorded-drive.test.ts` prints the places and a hash over every bit of every step. A
 * change of the physics on purpose needs new numbers here, and is a change of the race times for every player.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import { Bike } from './bike.ts';
import { LaunchTracker, rampGround, type Ramp } from './ramp.ts';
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

/** 8 % down with a bump every 90 m, 0.6 m high and 14 m long, some small unevenness, and a ramp. */
const bumps = (z: number) => 300 + 0.08 * z + (((-z % 90) + 90) % 90 < 14 ? 0.3 * (1 - Math.cos((2 * Math.PI * (-z % 90)) / 14)) : 0) + 0.01 * Math.sin(z * 1.7);
const ramp: Ramp = { x: 0, z: -260, yaw: 0, length: 10, width: 400, angle: 15, boost: { mode: 'off', value: 50 } };
const base = { foot: bumps(-260), top: bumps(-270) };
const downhill: VehicleEnv = {
  groundAt: (x, z, nearY) => Math.max(bumps(z), rampGround(ramp, base, x, z, nearY) ?? -Infinity),
  surfaceAt: () => 'paved',
};

function drive(make: (e: VehicleEnv) => Vehicle | Bike, course: VehicleEnv): { places: number[][]; hash: string } {
  const v = make(course);
  v.raceRules = true;
  const launches = new LaunchTracker();
  const hash = createHash('sha256');
  const places: number[][] = [];
  let steps = 0;
  let jumps = 0;
  v.topSpeedScale = 2.5;
  v.onStep = (dt) => {
    steps++;
    const p = v.position;
    const launch = course === downhill && launches.update([{ ramp, base }], { x: p.x, y: p.y, z: p.z, vx: v.vx, vz: v.vz, grounded: v.grounded });
    if (launch) {
      jumps++;
      [v.vx, v.vy, v.vz] = [launch.vx, launch.vy, launch.vz];
    }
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
  assert.equal(jumps, course === downhill ? 1 : 0);
  return { places, hash: hash.digest('hex') };
}

const RECORDED: Record<'car' | 'bike' | 'car downhill' | 'bike downhill', number[][]> = {
  'car downhill': [
    [1449, 9.752761057854885, 295.7566319109736, -53.09608419548475, 0.11379601771371153],
    [3108, 14.080351617119575, 289.5212648733551, -321.1178499433968, -0.038400121139945884],
    [4551, -11.158188909541394, 267.6021548455713, -599.8113078344968, -0.139533804029356],
    [5985, -21.279240111349917, 229.44262693100785, -881.9180538808165, -0.031692108600459436],
    [7407, -25.2338958184366, 207.68381222927565, -1154.0245712047476, 0.1096276931264708],
    [8838, -23.312940603484183, 184.7903924570264, -1442.1709861718168, 0.173590228491743],
    [10272, -27.206494036977574, 161.9058876191076, -1727.5840480017246, 0.05571098173735486],
    [11718, -41.181214120254296, 139.36385202452067, -2008.0225597169372, -0.05855218243464258],
    [13149, -62.83815399154807, 115.55062874372106, -2305.5470343714705, -0.08752576211543993],
    [14592, -77.06717341944625, 93.64622669840229, -2579.3724619954273, 0.016721689418620914],
  ],
  'bike downhill': [
    [1449, 32.80683874387597, 295.06393640721774, -61.74122435958485, -0.22168230857690477],
    [2895, 57.66174954707401, 282.5242767091161, -218.42246821748543, -0.21853955602177172],
    [4338, 84.49427646376259, 280.2380119992112, -247.11271684675876, -1.225434637954292],
    [5772, 215.79269214785606, 275.15931068076, -310.50108326440795, -1.286180402636292],
    [7194, 382.7037784570528, 269.9470718979396, -375.7404208444455, -0.94721703752269],
    [8622, 573.3436391463416, 260.281299444627, -496.4129522184403, -0.7581564079745841],
    [10056, 768.2236797644654, 249.92021032840177, -625.9198152178153, -0.9890189089656203],
    [11505, 975.6560207043113, 239.76602103417835, -753.0335591266025, -1.1508829816339752],
    [12936, 1191.9469201473505, 228.52532445265018, -893.5320489866907, -1.0179294762191007],
    [14373, 1264.294927067776, 223.90862406979767, -951.0514740764598, -1.036132786023258],
  ],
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
    for (const [name, course] of [[kind, env], [`${kind} downhill`, downhill]] as const)
      it(`in a race is the same as before, step by step: ${name}`, () => {
        const { places, hash } = drive(make, course);
        if (process.env.RECORD) return console.log(name, hash, `[\n${places.map((p) => `    [${p.join(', ')}],`).join('\n')}\n  ]`);
        assert.equal(places.length, RECORDED[name].length);
        places.forEach((p, i) => p.forEach((n, j) => assert.ok(Math.abs(n - RECORDED[name][i]![j]!) < 1e-6, `after ${p[0]} steps: ${p.join(', ')}, recorded ${RECORDED[name][i]!.join(', ')}`)));
      });
});

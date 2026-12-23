/**
 * Makes viewer/public/models/vehicles/lucertola/model.glb: the Lucertola, an invented light scrambler with a round lamp,
 * wire wheels, a brown bench and a high exhaust. Not a copy of a real motorbike, no brand, no logo.
 *
 *   node tools/object/vehicles/lucertola.mjs
 *
 * Metres, y up, the front looks to +z, the left side of the rider is +x. Look at it with
 * `npm run object -- show viewer/public/models/vehicles/lucertola`.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { BoxGeometry, CatmullRomCurve3, CylinderGeometry, LatheGeometry, Matrix4, Quaternion, SphereGeometry, TorusGeometry, TubeGeometry, Vector2, Vector3 } from 'three';
import { mergeVertices, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MakeNode, writeGlb } from '../write-glb.ts';
import { at, skin } from '../../../viewer/src/bike-parts.ts';

const materials = {
  paint: { colour: 0x2f7f72 },
  glass: { colour: 0x8fa3ad, rough: 0.05 },
  headlight: { colour: 0xfff6d8 },
  taillight: { colour: 0x7a1010 },
  black: { colour: 0x1c1d20 },
  tyre: { colour: 0x121212 },
  metal: { colour: 0xb9bdc3, rough: 0.3 },
  dark: { colour: 0x4a4d52, rough: 0.45 },
  leather: { colour: 0x6b3f22, rough: 0.55 },
  amber: { colour: 0xe07a10 },
};

const v3 = (x, y, z) => new Vector3(x, y, z);
const FRONT = { z: 0.725, r: 0.345 };
const REAR = { z: -0.715, r: 0.33 };
/** The head of the fork, on the line that leans back from the front axle. */
const RAKE = (26.5 * Math.PI) / 180;
const LENGTH = 0.66;
const along = (d, forward = 0) => v3(0, FRONT.r + Math.cos(RAKE) * d + Math.sin(RAKE) * forward, FRONT.z - Math.sin(RAKE) * d + Math.cos(RAKE) * forward);
const HEAD = along(LENGTH);
const PIVOT = v3(0, 0.44, -0.2);

const creased = (g, angle = 35) => mergeVertices(toCreasedNormals(g, (angle * Math.PI) / 180), 1e-5);
const both = (draw) => [1, -1].forEach(draw);
/** A round bar between two points. */
function bar(node, material, a, b, r, r2 = r, sides = 10) {
  const d = b.clone().sub(a);
  const turn = new Quaternion().setFromUnitVectors(v3(0, 1, 0), d.clone().normalize());
  node.add(material, new CylinderGeometry(r2, r, d.length(), sides), new Matrix4().compose(a.clone().add(b).multiplyScalar(0.5), turn, v3(1, 1, 1)));
}
/** A bent tube through points. */
const tube = (node, material, points, r, sides = 10, steps = points.length * 5) => node.add(material, new TubeGeometry(new CatmullRomCurve3(points, false, 'centripetal'), steps, r, sides));
/** A section across the bike: half width w, height h around (y, z), with corners as round as `n` says (2 an ellipse). */
const oval = (w, h, y, z, n = 2.6, sides = 20) => Array.from({ length: sides }, (_, i) => {
  const a = (i / sides) * Math.PI * 2;
  const p = (v) => Math.sign(v) * Math.abs(v) ** (2 / n);
  return v3(p(Math.cos(a)) * w, y + p(Math.sin(a)) * h, z);
});

// ---------------------------------------------------------------- the wheels

function wheel(name, { z, r }, tyre, drive) {
  const node = new MakeNode(name, v3(0, r, z));
  const put = (material, g, m = new Matrix4()) => node.add(material, g, m.clone().premultiply(at(0, r, z)));
  const turned = (pairs, segments) => creased(new LatheGeometry(pairs.map(([q, x]) => new Vector2(q, x)), segments).rotateZ(-Math.PI / 2));
  const w = tyre;
  put('tyre', turned([[r - 0.085, -w * 0.62], [r - 0.05, -w], [r - 0.024, -w * 0.94], [r - 0.01, -w * 0.5], [r - 0.008, 0], [r - 0.01, w * 0.5], [r - 0.024, w * 0.94], [r - 0.05, w], [r - 0.085, w * 0.62]], 36));
  // the blocks of the tread
  for (let i = 0; i < 32; i++) {
    const a = (i / 32) * Math.PI * 2;
    const block = (x, tilt, long) => put('tyre', new BoxGeometry(w * 0.62, 0.016, long), new Matrix4().makeRotationX(a).multiply(at(x, r - 0.0095 - Math.abs(x) * 0.13, 0, 0, 0, tilt)));
    if (i % 2) block(0, 0, 0.034);
    else both((s) => block(s * w * 0.62, -s * 0.4, 0.03));
  }
  put('metal', turned([[r - 0.088, -w * 0.6], [r - 0.08, -w * 0.62], [r - 0.095, -w * 0.4], [r - 0.1, 0], [r - 0.095, w * 0.4], [r - 0.08, w * 0.62], [r - 0.088, w * 0.6]], 36));
  put('dark', turned([[0.001, -0.075], [0.03, -0.073], [0.045, -0.055], [0.034, -0.04], [0.034, 0.04], [0.045, 0.055], [0.03, 0.073], [0.001, 0.075]], 18));
  for (let i = 0; i < 28; i++) {
    const s = i % 2 ? 1 : -1;
    const a = (i / 28) * Math.PI * 2;
    const b = a + (i % 4 < 2 ? 0.42 : -0.42);
    const [p, q] = [v3(s * 0.05, Math.cos(b) * 0.042, Math.sin(b) * 0.042), v3(s * 0.008, Math.cos(a) * (r - 0.097), Math.sin(a) * (r - 0.097))];
    const d = q.clone().sub(p);
    put('metal', new CylinderGeometry(0.0022, 0.0022, d.length(), 3, 1, true), new Matrix4().compose(p.clone().add(q).multiplyScalar(0.5), new Quaternion().setFromUnitVectors(v3(0, 1, 0), d.normalize()), v3(1, 1, 1)));
  }
  // the brake disc on the left; the sprocket of the rear wheel on the right
  const plate = (x, r1, r2, t) => turned([[r1, x - t], [r2, x - t], [r2, x + t], [r1, x + t], [r1, x - t]], 30);
  put('metal', plate(0.07, drive ? 0.07 : 0.095, drive ? 0.115 : 0.15, 0.0025));
  put('dark', plate(0.069, 0.03, drive ? 0.075 : 0.1, 0.0015));
  if (drive) put('dark', plate(-0.078, 0.03, 0.105, 0.004));
  return node;
}

// ---------------------------------------------------------------- the fork and the bars

const steering = new MakeNode('steering', HEAD);
const fork = new MakeNode('fork', along(LENGTH - 0.3));
const LEG = 0.098;
/** A point beside the line of the fork: x to the side, d up along it from the axle, `forward` in front of it. */
const beside = (x, d, forward = 0) => along(d, forward).setX(x);
both((s) => {
  bar(steering, 'metal', beside(s * LEG, 0.3), beside(s * LEG, LENGTH + 0.07), 0.0205, 0.0205, 14);
  // rubber boots over the tubes
  for (let i = 0; i < 7; i++) steering.add('black', new TorusGeometry(0.0255, 0.0075, 4, 12).rotateX(Math.PI / 2 - RAKE), at(...beside(s * LEG, 0.36 + i * 0.016).toArray()));
  bar(fork, 'dark', beside(s * LEG, -0.03, 0.012), beside(s * LEG, 0.33), 0.026, 0.0285, 14);
  bar(fork, 'dark', beside(s * (LEG + 0.02), 0, 0.008), beside(s * 0.06, 0, 0.008), 0.018, 0.018, 12);
});
bar(fork, 'dark', beside(LEG - 0.012, 0.1, -0.065), beside(LEG - 0.012, 0.17, -0.05), 0.02, 0.024);
// the plates that hold the tubes
for (const d of [LENGTH - 0.1, LENGTH + 0.05]) steering.add('dark', new BoxGeometry(0.255, 0.03, 0.07), at(...along(d).toArray(), -RAKE));
// the front mudguard, high over the wheel, on its stays
{
  const rows = Array.from({ length: 13 }, (_, i) => {
    const a = -0.62 + (i / 12) * 1.5;
    const w = 0.062 * Math.min(1, 0.55 + 4 * Math.min(i, 12 - i) / 12);
    const R = FRONT.r + 0.045;
    const ring = [[-w, -0.026], [-w * 0.75, 0], [0, 0.012], [w * 0.75, 0], [w, -0.026], [w * 0.72, -0.006], [0, 0.005], [-w * 0.72, -0.006]];
    return ring.map(([x, h]) => v3(x, FRONT.r + Math.cos(a) * (R + h), FRONT.z - Math.sin(a) * (R + h)));
  });
  fork.add('paint', creased(skin(rows), 50));
  both((s) => bar(fork, 'metal', beside(s * LEG, 0.28, 0.02), v3(s * 0.05, FRONT.r + FRONT.r + 0.03, FRONT.z - 0.02), 0.006));
}
// the lamp
{
  const c = along(LENGTH - 0.03, 0.135);
  const lamp = (g) => g.rotateX(Math.PI / 2);
  steering.add('black', lamp(new SphereGeometry(0.093, 22, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2)), at(c.x, c.y, c.z, 0, 0, 0, 1, 1, 0.95));
  steering.add('metal', new TorusGeometry(0.09, 0.009, 8, 30), at(c.x, c.y, c.z + 0.004));
  steering.add('headlight', lamp(new SphereGeometry(1, 22, 6, 0, Math.PI * 2, 0, Math.PI / 2)), at(c.x, c.y, c.z + 0.004, 0, 0, 0, 0.086, 0.086, 0.024));
  both((s) => {
    bar(steering, 'black', v3(s * 0.09, c.y, c.z - 0.02), beside(s * LEG, LENGTH - 0.05), 0.009);
    bar(steering, 'black', v3(s * 0.09, c.y - 0.03, c.z - 0.03), v3(s * 0.155, c.y - 0.03, c.z - 0.03), 0.007);
    steering.add('amber', new SphereGeometry(0.024, 9, 6), at(s * 0.17, c.y - 0.03, c.z - 0.03));
  });
  // one round clock
  steering.add('black', new CylinderGeometry(0.043, 0.036, 0.045, 20), at(0, c.y + 0.115, c.z - 0.055, 0.6));
  steering.add('metal', new TorusGeometry(0.0425, 0.004, 6, 22).rotateX(Math.PI / 2), at(0, c.y + 0.1335, c.z - 0.042, 0.6));
}
// the bars, wide and high, with grips, levers and mirrors
const GRIP = v3(0.375, 1.09, 0.335);
{
  const y = HEAD.y + 0.09;
  both((s) => {
    tube(steering, 'black', [v3(0, y, 0.4), v3(s * 0.07, y, 0.4), v3(s * 0.15, y + 0.055, 0.4), v3(s * 0.24, GRIP.y + 0.01, 0.38), v3(s * 0.43, GRIP.y - 0.003, 0.322)], 0.0115, 8, 16);
    bar(steering, 'tyre', v3(s * 0.31, GRIP.y + 0.006, 0.357), v3(s * 0.435, GRIP.y - 0.003, 0.32), 0.0175, 0.0175, 12);
    bar(steering, 'dark', v3(s * 0.28, GRIP.y + 0.008, 0.367), v3(s * 0.31, GRIP.y + 0.006, 0.358), 0.02);
    tube(steering, 'metal', [v3(s * 0.285, GRIP.y, 0.385), v3(s * 0.33, GRIP.y - 0.008, 0.415), v3(s * 0.43, GRIP.y - 0.012, 0.385)], 0.0055, 6, 6);
    tube(steering, 'black', [v3(s * 0.27, GRIP.y + 0.01, 0.37), v3(s * 0.285, GRIP.y + 0.08, 0.38), v3(s * 0.32, GRIP.y + 0.14, 0.375)], 0.005, 6, 8);
    steering.add('black', new SphereGeometry(0.052, 14, 7), at(s * 0.335, GRIP.y + 0.17, 0.375, 0, 0, 0, 1, 1, 0.4));
    steering.add('glass', new CylinderGeometry(0.045, 0.045, 0.004, 20).rotateX(Math.PI / 2), at(s * 0.335, GRIP.y + 0.17, 0.3545));
  });
  steering.add('dark', new BoxGeometry(0.09, 0.045, 0.04), at(0, y - 0.012, 0.4));
}

// ---------------------------------------------------------------- the swingarm

const swingarm = new MakeNode('swingarm', PIVOT);
both((s) => {
  bar(swingarm, 'dark', v3(s * 0.085, PIVOT.y, PIVOT.z), v3(s * 0.105, REAR.r, REAR.z - 0.03), 0.021, 0.017, 12);
  swingarm.add('metal', new CylinderGeometry(0.016, 0.016, 0.02, 6).rotateZ(Math.PI / 2), at(s * 0.125, REAR.r, REAR.z));
});
bar(swingarm, 'dark', v3(-0.1, PIVOT.y, PIVOT.z), v3(0.1, PIVOT.y, PIVOT.z), 0.026);
bar(swingarm, 'dark', v3(-0.09, 0.405, -0.33), v3(0.09, 0.405, -0.33), 0.014);
// the chain round the sprocket, and its guard
for (const y of [0.1, -0.1]) swingarm.add('dark', new BoxGeometry(0.012, 0.014, REAR.z * -1 + PIVOT.z + 0.02), at(-0.078, (REAR.r + PIVOT.y) / 2 + y * 0.73 , (REAR.z + PIVOT.z) / 2, y > 0 ? 0.14 : 0.29));

// ---------------------------------------------------------------- the frame, the engine and the body

const body = new MakeNode('body', v3(0, 0, 0));
bar(body, 'black', along(LENGTH - 0.11), along(LENGTH + 0.045), 0.032, 0.032, 14);
both((s) => {
  // one tube under the tank to the tail, one down in front of the engine and under it
  tube(body, 'black', [v3(s * 0.02, HEAD.y - 0.02, HEAD.z - 0.02), v3(s * 0.07, 0.85, 0.25), v3(s * 0.1, 0.74, -0.08), v3(s * 0.105, 0.735, -0.4), v3(s * 0.09, 0.76, -0.68)], 0.0145, 7, 22);
  tube(body, 'black', [v3(s * 0.02, HEAD.y - 0.08, HEAD.z - 0.01), v3(s * 0.075, 0.6, 0.4), v3(s * 0.1, 0.32, 0.3), v3(s * 0.11, 0.255, 0.15), v3(s * 0.115, 0.255, -0.1), v3(s * 0.115, 0.42, -0.2), v3(s * 0.105, 0.735, -0.24)], 0.0145, 7, 28);
  tube(body, 'black', [v3(s * 0.115, 0.42, -0.2), v3(s * 0.115, 0.58, -0.36), v3(s * 0.1, 0.735, -0.5)], 0.011, 8, 10);
  // the two shock absorbers with their springs
  const [top, low] = [v3(s * 0.135, 0.73, -0.47), v3(s * 0.135, 0.4, -0.62)];
  bar(body, 'metal', low, top, 0.008);
  bar(body, 'black', top, top.clone().lerp(low, 0.3), 0.02);
  const turn = new Quaternion().setFromUnitVectors(v3(0, 0, 1), top.clone().sub(low).normalize());
  for (let i = 0; i < 9; i++) body.add('paint', new TorusGeometry(0.0235, 0.0045, 4, 10), new Matrix4().compose(low.clone().lerp(top, 0.14 + i * 0.075), turn, v3(1, 1, 1)));
  // the pegs
  bar(body, 'dark', v3(s * 0.11, 0.35, -0.09), v3(s * 0.16, 0.345, -0.09), 0.012);
  bar(body, 'tyre', v3(s * 0.155, 0.345, -0.09), v3(s * 0.25, 0.345, -0.09), 0.0165, 0.0165, 12);
  // the side panels
  body.add('paint', creased(skin([oval(0.004, 0.06, 0.645, -0.13, 3, 14), oval(0.014, 0.092, 0.64, -0.17, 3, 14), oval(0.016, 0.088, 0.64, -0.28, 3, 14), oval(0.004, 0.04, 0.665, -0.4, 3, 14)]), 40), at(s * 0.125, 0, 0));
});
// the engine: one cylinder with cooling fins over the round cases
{
  body.add('dark', creased(skin([oval(0.07, 0.07, 0.38, 0.3, 3), oval(0.105, 0.105, 0.38, 0.25, 3), oval(0.112, 0.118, 0.385, 0.1, 3), oval(0.11, 0.1, 0.4, -0.08, 3), oval(0.08, 0.06, 0.42, -0.15, 3)]), 40));
  both((s) => {
    body.add('metal', new CylinderGeometry(0.1, 0.108, 0.035, 26).rotateZ(-s * Math.PI / 2), at(s * 0.125, 0.385, 0.13));
    body.add('dark', new CylinderGeometry(0.072, 0.075, 0.012, 22).rotateZ(-s * Math.PI / 2), at(s * 0.146, 0.385, 0.13));
    body.add('metal', new CylinderGeometry(0.06, 0.066, 0.03, 20).rotateZ(-s * Math.PI / 2), at(s * 0.12, 0.41, -0.04));
  });
  const lean = (d) => at(0, 0.49 + Math.cos(0.2) * d, 0.17 + Math.sin(0.2) * d, 0.2);
  body.add('dark', new CylinderGeometry(0.07, 0.07, 0.27, 20), lean(0.11));
  for (let i = 0; i < 9; i++) body.add(i > 6 ? 'metal' : 'dark', creased(skin([-0.004, 0.004].map((y) => oval(i > 6 ? 0.088 : 0.1, 0.092, 0, 0, 4, 20).map((p) => v3(p.x, y, p.y))))), lean(0.022 + i * 0.0235));
  body.add('metal', new BoxGeometry(0.13, 0.035, 0.13), lean(0.245));
  // the carburettor and the air filter
  bar(body, 'metal', v3(0, 0.63, 0.12), v3(0, 0.62, -0.02), 0.026);
  bar(body, 'black', v3(0, 0.62, -0.02), v3(0, 0.62, -0.13), 0.055, 0.06, 16);
}
// the exhaust: out in front, round the right side and up to the tail, with a shield for the leg
{
  tube(body, 'metal', [v3(-0.02, 0.63, 0.28), v3(-0.05, 0.61, 0.36), v3(-0.13, 0.56, 0.34), v3(-0.165, 0.535, 0.2), v3(-0.17, 0.54, -0.05), v3(-0.172, 0.575, -0.22)], 0.0205, 10, 24);
  const [a, b] = [v3(-0.172, 0.57, -0.2), v3(-0.178, 0.67, -0.68)];
  bar(body, 'dark', a, a.clone().lerp(b, 0.12), 0.022, 0.043, 18);
  bar(body, 'dark', a.clone().lerp(b, 0.12), b, 0.043, 0.043, 18);
  bar(body, 'black', b, b.clone().add(v3(0, 0.004, -0.02)), 0.026, 0.026, 14);
  for (let i = 0; i < 5; i++) body.add('metal', new BoxGeometry(0.004, 0.05, 0.035), at(-0.224, 0.603 + i * 0.0105, -0.31 - i * 0.05, 0.2));
}
// the tank: a drop with hollows for the knees
{
  const rows = [[0.33, 0.02, 0.02, 0.905], [0.32, 0.075, 0.05, 0.9], [0.27, 0.118, 0.078, 0.895], [0.18, 0.138, 0.09, 0.888], [0.08, 0.134, 0.085, 0.875], [-0.02, 0.108, 0.07, 0.858], [-0.09, 0.088, 0.05, 0.84], [-0.115, 0.05, 0.02, 0.835]];
  body.add('paint', creased(skin(rows.map(([z, w, h, y]) => oval(w, h, y, z, 2.5, 28))), 55));
  body.add('metal', new CylinderGeometry(0.03, 0.032, 0.018, 20), at(0, 0.985, 0.17, -0.06));
  both((s) => body.add('black', new SphereGeometry(1, 12, 7), at(s * 0.112, 0.868, 0.03, 0, s * 0.18, 0, 0.018, 0.045, 0.075)));
}
// the bench, ribbed across, and the tail
{
  const rows = [[-0.085, 0.075, 0.02, 0.82], [-0.1, 0.095, 0.034, 0.815], [-0.2, 0.118, 0.036, 0.797], [-0.36, 0.128, 0.038, 0.8], [-0.52, 0.122, 0.04, 0.815], [-0.63, 0.105, 0.034, 0.828], [-0.65, 0.08, 0.018, 0.828]];
  body.add('leather', creased(skin(rows.map(([z, w, h, y]) => oval(w, h, y, z, 3.4, 22))), 45));
  for (let i = 0; i < 8; i++) { const z = -0.17 - i * 0.055; const y = 0.834 + Math.max(0, -z - 0.3) * 0.075; body.add('leather', creased(skin([oval(0.05, 0.003, y, z + 0.019, 3, 12), oval(0.1, 0.008, y, z + 0.011, 3, 12), oval(0.1, 0.008, y, z - 0.011, 3, 12), oval(0.05, 0.003, y, z - 0.019, 3, 12)]), 60)); }
  body.add('black', skin([[-0.09, 0.09], [-0.63, 0.105]].map(([z, w]) => oval(w, 0.012, z < -0.3 ? 0.79 : 0.775, z, 4, 14))));
  // the rear mudguard, the lamp on it and a blank plate
  const guard = Array.from({ length: 12 }, (_, i) => {
    const a = 0.1 + (i / 11) * 1.05;
    const w = i > 9 ? 0.068 : 0.08;
    const R = REAR.r + 0.075;
    return [[-w, -0.035], [-w * 0.8, 0], [0, 0.012], [w * 0.8, 0], [w, -0.035], [w * 0.77, -0.006], [0, 0.005], [-w * 0.77, -0.006]].map(([x, h]) => v3(x, REAR.r + Math.cos(a) * (R + h) + 0.02, REAR.z - Math.sin(a) * (R + h) + 0.05));
  });
  body.add('paint', creased(skin(guard), 50));
  body.add('black', new BoxGeometry(0.07, 0.03, 0.09), at(0, 0.735, -0.865, 0.3));
  body.add('metal', new CylinderGeometry(0.046, 0.046, 0.03, 20).rotateX(Math.PI / 2), at(0, 0.735, -0.915));
  body.add('taillight', new SphereGeometry(1, 16, 5, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(-Math.PI / 2), at(0, 0.735, -0.928, 0, 0, 0, 0.042, 0.042, 0.018));
  body.add('black', new BoxGeometry(0.15, 0.1, 0.006), at(0, 0.62, -0.965, 0.35));
  both((s) => {
    bar(body, 'black', v3(s * 0.03, 0.735, -0.87), v3(s * 0.12, 0.735, -0.87), 0.006);
    body.add('amber', new SphereGeometry(0.023, 9, 6), at(s * 0.135, 0.735, -0.87));
  });
}
// the stand, folded up
bar(body, 'black', v3(0.12, 0.27, -0.02), v3(0.135, 0.24, -0.27), 0.01);

const nodes = [body, steering, fork, swingarm, wheel('wheel-front', FRONT, 0.05, false), wheel('wheel-rear', REAR, 0.062, true), new MakeNode('seat', v3(0, 0.825, -0.26)), new MakeNode('grip', GRIP), new MakeNode('peg', v3(0.2, 0.36, -0.09))];
writeFileSync(process.argv[2] ?? fileURLToPath(new URL('../../../viewer/public/models/vehicles/lucertola/model.glb', import.meta.url)), writeGlb(nodes, materials, 'lucertola.mjs'));

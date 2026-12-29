/** Which train somebody looks at, from where, and which way it would go. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vector3 } from 'three';
import { TrainAim, type AimHost } from './train-aim.ts';
import type { Train } from './trains.ts';

/** A train of four cars of 25 m to the east, its middle at (x, z). */
const train = (x = 0, z = 0, moving = false): Train =>
  ({ moving, model: { length: 100 }, cars: [37.5, 12.5, -12.5, -37.5].map((at) => ({ x: x + at, y: 0, z, dx: 1, dy: 0, dz: 0, half: 12.5, hidden: false })) }) as unknown as Train;

const towards = (from: Vector3, x: number, y: number, z: number) => new Vector3(x, y, z).sub(from).normalize();
function aims(host: Partial<AimHost> = {}) {
  let asked = 0;
  const aim = new TrainAim({ clear: () => (asked++, true), canGo: () => true, ...host });
  let now = 0;
  const look = (trains: Train[], eye: Vector3, at: readonly [number, number, number], { flies = false, vehicle }: { flies?: boolean; vehicle?: { x: number; y: number; z: number } } = {}) => {
    aim.update(trains, eye, towards(eye, ...at), flies, (now += 1 / 60), vehicle);
    return aim.train;
  };
  return { aim, look, get asked() { return asked; } };
}
const eye = (x: number, z: number, y = 1.6) => new Vector3(x, y, z);

test('a train is meant when one looks at any part of it from near, on foot and in the air', () => {
  const t = train();
  for (const x of [-49, -20, 0, 12, 49]) assert.equal(aims().look([t], eye(x, 6), [x, 2, 0]), t, `beside it at ${x} m`);
  assert.equal(aims().look([t], eye(60, 0), [0, 2, 0]), t, 'in front of it');
  assert.equal(aims().look([t], eye(0, 3), [40, 2, 3]), t, 'along it, from the platform');
  assert.equal(aims().look([t], eye(10, 20, 25), [10, 2, 0], { flies: true }), t, 'from above');
});

test('it is not meant from far away, with the back to it, past it or behind a wall', () => {
  const t = train();
  assert.equal(aims().look([t], eye(0, 60), [0, 2, 0]), undefined, 'far');
  const back = aims();
  assert.equal(back.look([t], eye(0, 6), [0, 2, 20]), undefined);
  assert.equal(back.aim.near, true, 'but it is near');
  assert.equal(aims().look([t], eye(0, 20), [0, 25, 0]), undefined, 'over it');
  const wall = aims({ clear: () => false });
  assert.equal(wall.look([t], eye(0, 6), [0, 2, 0]), undefined);
  assert.equal(wall.aim.near, false);
  const hidden = train();
  for (const c of hidden.cars) c.hidden = true;
  assert.equal(aims().look([hidden], eye(0, 6), [0, 2, 0]), undefined, 'in a tunnel');
});

test('the train goes the way in which one looks along it, and does not turn round at every move', () => {
  const t = train();
  const a = aims();
  a.look([t], eye(0, 6), [15, 2, 0]);
  assert.equal(a.aim.dir, 1);
  a.look([t], eye(0, 6), [-0.3, 2, 0]);
  assert.equal(a.aim.dir, 1, 'straight at it');
  a.look([t], eye(0, 6), [-15, 2, 0]);
  assert.equal(a.aim.dir, -1);
  a.look([t], eye(60, 0), [0, 2, 0]);
  assert.equal(a.aim.dir, -1, 'from its front end, to its back');
  a.look([t], eye(-10, 0, 40), [-8, 2, 0], { flies: true });
  assert.equal(a.aim.dir, 1, 'from right above');
  const end = aims({ canGo: (_, dir) => dir < 0 });
  end.look([t], eye(0, 6), [15, 2, 0]);
  assert.equal(end.aim.dir, -1, 'at the end of the line there is only the way back');
});

test('of two trains it is the one that one looks at, and the nearer one in a line', () => {
  const [one, two] = [train(0, 0), train(0, -8)];
  assert.equal(aims().look([one, two], eye(0, 6), [0, 2, 0]), one);
  assert.equal(aims().look([two, one], eye(0, 6), [0, 2, 0]), one);
  assert.equal(aims().look([one, two], eye(0, -4), [0, 2, -8]), two, 'between them');
  assert.equal(aims().look([one, two], eye(0, -4), [0, 2, 0]), one);
});

test('a vehicle that stands before the train is meant when one looks at it', () => {
  const t = train();
  const vehicle = { x: 0, y: 0, z: 6 };
  assert.equal(aims().look([t], eye(0, 10), [0, 0.7, 6], { vehicle }), undefined);
  assert.equal(aims().look([t], eye(0, 10), [12, 2, 0], { vehicle }), t, 'beside the vehicle');
  assert.equal(aims().look([t], eye(0, 4), [0, 2, 0], { vehicle }), t, 'the vehicle is behind them');
});

test('one that goes is easier to reach, and a player beside it at its speed keeps it', () => {
  const still = eye(0, 90, 20);
  assert.equal(aims().look([train()], still, [0, 2, 0], { flies: true }), undefined);
  const t = train(0, 0, true);
  assert.equal(aims().look([t], still, [0, 2, 0], { flies: true }), t);
  // 160 km/h, 45 m beside it, with a look that wanders by 12° and a flight that is 4 m/s too slow
  const a = aims();
  for (let i = 0; i < 10 * 60; i++) {
    const s = i / 60;
    const moved = train(44.4 * s, 0, true);
    Object.assign(t, { cars: moved.cars });
    const e = eye(40.4 * s, 45, 15);
    const sway = Math.sin(s * 3) * 10;
    assert.equal(a.look([t], e, [e.x + sway, 2 + sway / 2, 0], { flies: true }), t, `after ${s.toFixed(1)} s`);
  }
});

test('the walls are asked a few times a second, and never without a train', () => {
  const a = aims();
  for (let i = 0; i < 60; i++) a.look([train(900)], eye(0, 6), [0, 2, 0]);
  assert.equal(a.asked, 0);
  const t = train();
  for (let i = 0; i < 60; i++) a.look([t], eye(0, 6), [0, 2, 0]);
  assert.ok(a.asked >= 4 && a.asked <= 6, `${a.asked}`);
});

test('the walls are not asked every frame when the look goes between two trains', () => {
  const a = aims();
  const [one, two] = [train(0, 0), train(0, -40)];
  for (let i = 0; i < 60; i++) {
    const t = i % 2 ? one : two;
    a.look([one, two], eye(0, -20), [0, 2, i % 2 ? 0 : -40]);
    if (i > 10) assert.equal(a.aim.train, t);
  }
  assert.ok(a.asked <= 12, `${a.asked}`);
});
